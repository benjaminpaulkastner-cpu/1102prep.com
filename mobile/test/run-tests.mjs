#!/usr/bin/env node
/* Tests the app's web copy (mobile/www) the way the iOS app runs it, in a phone-sized browser.

   What it covers: the pages load under the app's Content-Security-Policy with no violations; the study app
   (practice, exam, flashcards) works, including offline; "Live game" opens the live page; source links go
   to the native Browser plugin and leave the app where it was; the offline notice; and two live games played
   at the same time, each with a host and players, against a local Firebase stand-in (test/firebase-standin.mjs)
   served from the pages' own origin, so the live page's real Content-Security-Policy stays in force.

   The native side is stood in for: the test adds the same plugin bridge the iOS app injects (PluginHeaders
   and nativePromise/nativeCallback), with a fake Browser and Network plugin that record calls.
   It runs in Chrome. The real app uses Safari's engine (WKWebView), so the Mac checklist in
   mobile/README.md still applies.

   Usage (from mobile/): npm run test:web
   Chrome: uses the installed Google Chrome, or set CHROME_PATH to a Chrome/Chromium executable.
   Screenshots go to test/output/. */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAppServer } from './app-server.mjs';
import { createFirebaseStandin } from './firebase-standin.mjs';

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTDIR = join(MOBILE, 'test/output');
mkdirSync(OUTDIR, { recursive: true });

const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' };
const SMALL = { ...PHONE, viewport: { width: 360, height: 740 } };

/* the iOS app's plugin bridge, standing in for native code; also records CSP violations and page errors */
const NATIVE = () => {
  window.__t = { opened: [], csp: [], errors: [], netCb: null, connected: true };
  document.addEventListener('securitypolicyviolation', e => window.__t.csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  window.addEventListener('error', e => window.__t.errors.push(String(e.message)));
  window.CapacitorCustomPlatform = { name: 'ios' };
  window.Capacitor = {
    PluginHeaders: [
      { name: 'Browser', methods: [{ name: 'open', rtype: 'promise' }, { name: 'close', rtype: 'promise' }] },
      { name: 'Network', methods: [{ name: 'getStatus', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }] }
    ],
    nativePromise: (plugin, method, opts) => {
      if (plugin === 'Browser' && method === 'open') { window.__t.opened.push(opts.url); return Promise.resolve(); }
      if (plugin === 'Network' && method === 'getStatus') return Promise.resolve({ connected: window.__t.connected, connectionType: 'wifi' });
      return Promise.resolve();
    },
    nativeCallback: (plugin, method, opts, cb) => { if (plugin === 'Network' && method === 'addListener') window.__t.netCb = cb; return Promise.resolve('cb1'); }
  };
};

let passed = 0, failed = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const fb = createFirebaseStandin();
const app = await startAppServer(join(MOBILE, 'www'), fb.handle);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

async function phone(opts = PHONE) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(NATIVE);
  const page = await ctx.newPage();
  page.on('pageerror', e => page.__errs = (page.__errs || []).concat(String(e)));
  return { ctx, page };
}
const state = page => page.evaluate(() => window.__t);
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page, name) => page.screenshot({ path: join(OUTDIR, name + '.png') });

try {
  /* ---------------- study app ---------------- */
  {
    const { ctx, page } = await phone();
    const outside = new Set();
    page.on('request', r => { const u = new URL(r.url()); if (u.hostname !== 'localhost') outside.add(u.hostname); });
    await page.goto(app.url + '/');
    await page.waitForSelector('[data-act=setup]');
    await shot(page, 'study-home');
    let t = await state(page);
    check('study app: home screen renders under the app CSP', (await page.locator('[data-act=setup]').count()) > 0);
    check('study app: CSP meta tag present', (await page.locator('meta[http-equiv="Content-Security-Policy"]').count()) === 1);
    check('study app: html has the in-app class', await page.evaluate(() => document.documentElement.classList.contains('in-app')));
    check('study app: no horizontal scrolling at 393 px', await noHScroll(page));

    await page.locator('[data-act=setup]').first().click();
    await page.locator('[data-act=start-practice]').click();
    await page.locator('[data-act=ans]').first().click();
    await page.waitForSelector('.src a');
    await shot(page, 'study-practice-answered');
    const href = await page.locator('.src a').first().getAttribute('href');
    const before = page.url();
    await page.locator('.src a').first().click();
    await sleep(300);
    t = await state(page);
    check('practice: answering shows the explanation with source links', !!href, href);
    check('source link opens in the Browser plugin', t.opened.includes(href), t.opened.join(', '));
    check('source link leaves the app on the same screen', page.url() === before && (await page.locator('.src a').count()) > 0);
    check('study app: no horizontal scrolling on a question', await noHScroll(page));

    /* offline: the notice appears, and practice keeps working */
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await sleep(100);
    const offTxt = await page.locator('#app-offline').textContent();
    check('offline notice shows on the study app', await page.locator('#app-offline').isVisible(), offTxt);
    await page.locator('[data-act=home]').first().click();
    await page.locator('[data-act=setup]').first().click();
    await page.locator('[data-act=start-practice]').click();
    await page.locator('[data-act=ans]').first().click();
    await page.waitForSelector('.src a');
    check('practice still works while offline', true);
    await shot(page, 'study-offline');
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await sleep(100);
    check('offline notice hides when back online', !(await page.locator('#app-offline').isVisible()));

    /* the Network plugin reports a lost connection even when navigator.onLine doesn't */
    await page.evaluate(() => { window.__t.connected = false; window.__t.netCb && window.__t.netCb({ connected: false, connectionType: 'none' }); });
    await sleep(100);
    check('offline notice follows the Network plugin', await page.locator('#app-offline').isVisible());
    await page.evaluate(() => { window.__t.connected = true; window.__t.netCb && window.__t.netCb({ connected: true, connectionType: 'wifi' }); });
    await sleep(100);

    /* exam and flashcards */
    await page.locator('[data-act=home]').first().click();
    await page.locator('[data-act=xintro]').first().click();
    await page.locator('[data-act=exam-start]').click();
    await page.locator('[data-act=xans]').first().click();
    check('exam: starts and accepts an answer', (await page.locator('[data-act=xans].sel, [data-act=xans][aria-pressed=true]').count()) > 0);
    await shot(page, 'study-exam');
    await page.locator('[data-act=exam-discard], [data-act=home]').first().click().catch(() => {});
    const modalYes = page.locator('[data-act=modal-yes]');
    if (await modalYes.isVisible().catch(() => false)) await modalYes.click();
    await page.goto(app.url + '/');
    await page.locator('[data-act=fsetup]').first().click();
    await page.locator('[data-act=fc-start]').click();
    await page.locator('[data-act=fc-flip]').first().click();
    check('flashcards: start and flip', (await page.locator('[data-act=fc-grade]').count()) > 0);
    await shot(page, 'study-flashcards');

    t = await state(page);
    check('study app: no CSP violations', t.csp.length === 0, t.csp.join('; '));
    check('study app: no script errors', !t.errors.length && !(page.__errs || []).length, [...t.errors, ...(page.__errs || [])].join('; '));
    const extra = [...outside].filter(h => !/^fonts\.(googleapis|gstatic)\.com$/.test(h));
    check('study app: no network use beyond Google Fonts', extra.length === 0, [...outside].join(', ') || 'none');

    /* Live game link: the app serves /live as index.html, so the copy must link to /live.html */
    await page.goto(app.url + '/');
    await page.locator('a[href^="/live"]').first().click();
    await page.waitForSelector('#app h1');
    check('"Live game" link opens the live page', new URL(page.url()).pathname === '/live.html' && /Live game/.test(await page.locator('#app h1').textContent()), page.url());
    await ctx.close();
  }

  /* ---------------- small phone layout ---------------- */
  {
    const { ctx, page } = await phone(SMALL);
    await page.goto(app.url + '/');
    await page.waitForSelector('[data-act=setup]');
    check('study app: no horizontal scrolling at 360 px', await noHScroll(page));
    await page.goto(app.url + '/live.html');
    await page.waitForSelector('#jcode');
    check('live page: no horizontal scrolling at 360 px', await noHScroll(page));
    await shot(page, 'live-start-360');
    await ctx.close();
  }

  /* ---------------- two live games at the same time ---------------- */
  const LIVE = `${app.url}/live.html?fb=${encodeURIComponent(app.url)}`; /* stand-in on the same origin */

  async function host(label) {
    const p = await phone();
    await p.page.goto(LIVE);
    await p.page.locator('[data-act=host-setup]').click();
    await p.page.waitForSelector('[data-act=create]');
    await p.page.locator('[data-act=set][data-k=seconds][data-v="0"]').click(); /* no timer: the test ends each question */
    await p.page.locator('[data-act=create]').click();
    await p.page.waitForSelector('.joinbox .code');
    const code = (await p.page.locator('.joinbox .code span[aria-hidden]').textContent()).replace(/[^A-Z0-9]/g, '');
    p.code = code; p.label = label;
    return p;
  }
  async function player(code, name) {
    const p = await phone();
    await p.page.goto(LIVE);
    await p.page.fill('#jcode', code);
    await p.page.fill('#jname', name);
    await p.page.locator('#jgo').click();
    await p.page.waitForSelector('[data-act=pick-join]');
    /* Players joining at once can draw the same picture; the game then greys it out and disables Join
       for the later one, as it should. Do what a person would: tap Surprise me and join. */
    for (let i = 0; i < 10 && await p.page.locator('[data-act=pick-join]').count(); i++) {
      if (await p.page.locator('[data-act=pick-join]').isDisabled().catch(() => false)) await p.page.locator('[data-act=pick-random]').click().catch(() => {});
      await p.page.locator('[data-act=pick-join]').click({ timeout: 3000 }).catch(() => {});
      await sleep(300);
    }
    await p.page.waitForFunction(() => !document.querySelector('[data-act=pick-join]'));
    p.name = name;
    return p;
  }
  const text = (p, sel) => p.page.locator(sel).first().textContent();

  const [hA, hB] = await Promise.all([host('A'), host('B')]);
  check('two hosts each created a game with a 6-character code', /^[A-Z0-9]{6}$/.test(hA.code) && /^[A-Z0-9]{6}$/.test(hB.code) && hA.code !== hB.code, `${hA.code}, ${hB.code}`);
  check('host lobby shows a join address and a QR code', /\/live/.test(await text(hA, '.jhow')) && (await hA.page.locator('.qr svg').count()) === 1, await text(hA, '.jhow'));
  await shot(hA.page, 'live-host-lobby');

  const [a1, a2, b1] = await Promise.all([player(hA.code, 'Ann'), player(hA.code, 'Al'), player(hB.code, 'Bea')]);
  await hA.page.waitForFunction(() => /2 players/.test(document.querySelector('#pcount')?.textContent || ''));
  await hB.page.waitForFunction(() => /1 player\b/.test(document.querySelector('#pcount')?.textContent || ''));
  const listA = await text(hA, '#plist'), listB = await text(hB, '#plist');
  check('game A lobby lists only its players', /Ann/.test(listA) && /Al/.test(listA) && !/Bea/.test(listA), listA.trim());
  check('game B lobby lists only its player', /Bea/.test(listB) && !/Ann|Al\b/.test(listB), listB.trim());
  await shot(a1.page, 'live-player-lobby');

  /* both games start and play their first question at the same time */
  await Promise.all([hA.page.locator('#startbtn').click(), hB.page.locator('#startbtn').click()]);
  await Promise.all([a1, a2, b1].map(p => p.page.waitForSelector('[data-act=ans]')));
  const [qA, qB, qa1, qa2, qb1] = await Promise.all([text(hA, '#qtext'), text(hB, '#qtext'), text(a1, '#qtext'), text(a2, '#qtext'), text(b1, '#qtext')]);
  check('game A players see game A’s question', qa1 === qA && qa2 === qA, qA.slice(0, 60));
  check('game B player sees game B’s question', qb1 === qB, qB.slice(0, 60));
  await shot(a1.page, 'live-player-question');

  await Promise.all([a1.page.locator('[data-act=ans]').nth(0).click(), a2.page.locator('[data-act=ans]').nth(1).click(), b1.page.locator('[data-act=ans]').nth(2).click()]);
  await hA.page.waitForFunction(() => /2/.test(document.querySelector('#acount')?.textContent || ''));
  await Promise.all([hA.page.locator('[data-act=close-q]').click(), hB.page.locator('[data-act=close-q]').click()]);
  await Promise.all([a1, a2, b1].map(p => p.page.waitForSelector('.src a', { timeout: 15000 })));
  await shot(a1.page, 'live-player-reveal');
  check('players get the reveal with source links', (await a1.page.locator('.src a').count()) > 0 && (await b1.page.locator('.src a').count()) > 0);

  /* a source link mid-game opens in the Browser plugin and the player stays in the game */
  const srcHref = await a1.page.locator('.src a').first().getAttribute('href');
  await a1.page.locator('.src a').first().click();
  await sleep(300);
  check('live: source link opens in the Browser plugin', (await state(a1.page)).opened.includes(srcHref), srcHref);
  check('live: player stays in the game after opening a source', new URL(a1.page.url()).pathname === '/live.html' && (await a1.page.locator('.src a').count()) > 0);

  /* a player drops offline, sees the notice, and catches up when the connection returns */
  await a2.ctx.setOffline(true);
  await a2.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await sleep(200);
  check('live: offline notice shows for a disconnected player', await a2.page.locator('#app-offline').isVisible(), await a2.page.locator('#app-offline').textContent());
  await shot(a2.page, 'live-player-offline');

  await Promise.all([hA.page.locator('[data-act=show-board]').click(), hB.page.locator('[data-act=show-board]').click()]);
  await Promise.all([hA.page.locator('[data-act=next]').click(), hB.page.locator('[data-act=next]').click()]);
  await a2.ctx.setOffline(false);
  await a2.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await Promise.all([a1, a2, b1].map(p => p.page.waitForFunction(() => /Question 2\b/.test(document.body.textContent) && document.querySelector('[data-act=ans]'), null, { timeout: 30000 })));
  check('live: the disconnected player catches up to question 2 after reconnecting', true);
  check('live: offline notice hides after reconnecting', !(await a2.page.locator('#app-offline').isVisible()));
  const [q2A, q2B, q2a2, q2b1] = await Promise.all([text(hA, '#qtext'), text(hB, '#qtext'), text(a2, '#qtext'), text(b1, '#qtext')]);
  check('question 2 stays separate between the games', q2a2 === q2A && q2b1 === q2B);

  /* scores: each game's database entry holds only its own players */
  const data = fb.data();
  const playersOf = c => Object.values(data.games[c].pub.players || {}).map(p => p.name).sort().join(',');
  check('database: game A has Al and Ann; game B has Bea', playersOf(hA.code) === 'Al,Ann' && playersOf(hB.code) === 'Bea', `A=${playersOf(hA.code)} B=${playersOf(hB.code)}`);

  /* hosts end their games; players are told */
  for (const h of [hA, hB]) {
    await h.page.locator('[data-act=end-game]').first().click();
    await h.page.locator('[data-act=modal-yes]').click();
  }
  await Promise.all([a1, b1].map(p => p.page.waitForFunction(() => /ended/i.test(document.querySelector('#app').textContent), null, { timeout: 15000 })));
  check('players see that the game ended', true);
  check('database: both games deleted after ending', !fb.data() || !fb.data().games || (!fb.data().games[hA.code] && !fb.data().games[hB.code]));

  for (const p of [hA, hB, a1, a2, b1]) {
    const t = await state(p.page);
    if (t.csp.length || t.errors.length || (p.page.__errs || []).length) check(`live (${p.label || p.name}): no CSP violations or script errors`, false, [...t.csp, ...t.errors, ...(p.page.__errs || [])].join('; '));
  }
  check('live: no CSP violations or script errors on any screen', ![hA, hB, a1, a2, b1].some(p => (p.page.__errs || []).length), '');
  check('stand-in: two separate games streamed at once', fb.stats.streamsOpened >= 5, `${fb.stats.streamsOpened} streams, ${fb.stats.writes} writes, ${fb.stats.signUps} sign-ins`);
} catch (e) {
  check('test run finished without an exception', false, e.stack || String(e));
} finally {
  await browser.close();
  fb.close();
  await app.close();
}

console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${OUTDIR}`);
process.exit(failed ? 1 : 0);
