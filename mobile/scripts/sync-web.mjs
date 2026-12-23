#!/usr/bin/env node
/* Builds mobile/www, the web files bundled into the app, from the website in the repository root.

   The site stays the single source: never edit mobile/www by hand (it is git-ignored and rebuilt every sync).
   The app's copy differs from the site in four ways, all made here:
   1. The Content-Security-Policy from _headers is added as a <meta> tag, because the app has no web server
      to send headers. frame-ancestors is dropped (browsers ignore it in a <meta> tag), and script-src gets
      the hashes of this copy's inline scripts.
   2. Links to /live point at /live.html. The app serves every path without a file extension as index.html.
   3. Each page loads capacitor.js (Capacitor's runtime) and app-shell.js (mobile/web/app-shell.js).
   4. Only the files the pages need are copied; the script fails if a page refers to a local file it missed.

   Usage: node scripts/sync-web.mjs        (run from mobile/, or use `npm run sync-web`) */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(MOBILE, '..');
const OUT = join(MOBILE, 'www');

/* What the app bundles from the site. Add to these if the site starts loading another local file;
   the reference check at the end names any file that is missing. */
const PAGES = { 'index.html': '/*', 'live.html': '/live' }; /* page -> its rule in _headers */
const FILES = ['live.css', 'live.js', 'avatars.js'];
const DIRS = ['avatars'];
/* Pages the site serves without the .html; rewritten in links so the app opens the right file. */
const PRETTY = { '/live': '/live.html' };

const fail = msg => { console.error(`sync-web: ${msg}`); process.exit(1); };
const warn = msg => console.warn(`sync-web: warning: ${msg}`);

/* ---- read the Content-Security-Policy for each path from _headers ---- */
function readCsp() {
  const text = readFileSync(join(ROOT, '_headers'), 'utf8');
  const out = {};
  let paths = [], collecting = false; /* collecting: the previous non-blank line was a path line */
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) { /* a path line starts a new rule, or adds a path to the one just started */
      if (!collecting) paths = [];
      paths.push(raw.trim()); collecting = true; continue;
    }
    collecting = false;
    const m = raw.trim().match(/^Content-Security-Policy:\s*(.+)$/i);
    if (m) paths.forEach(p => { out[p] = m[1].trim(); });
  }
  return out;
}

const sha = s => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
/* inline scripts that run: no src, and not a data block such as type="application/json" */
function inlineScripts(html) {
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(attrs)) continue;
    const type = (attrs.match(/\stype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
    if (type && !/^(text\/javascript|module|application\/javascript)$/i.test(type)) continue;
    out.push(m[2]);
  }
  return out;
}

function appCsp(policy, html, page) {
  const hashes = inlineScripts(html).map(sha);
  const dirs = policy.split(';').map(d => d.trim()).filter(Boolean)
    .filter(d => !/^frame-ancestors\b/i.test(d)); /* not allowed in a <meta> policy */
  const siteHashes = [];
  const out = dirs.map(d => {
    if (!/^script-src\b/i.test(d)) return d;
    const parts = d.split(/\s+/);
    parts.filter(p => /^'sha(256|384|512)-/.test(p)).forEach(p => siteHashes.push(p));
    const keep = parts.filter(p => !/^'sha(256|384|512)-/.test(p));
    if (!keep.includes("'self'")) keep.splice(1, 0, "'self'");
    return keep.concat(hashes).join(' ');
  });
  /* The site's own hash should match the page; if not, the live website is blocking its own script. */
  const missing = inlineScripts(html).map(sha).filter(h => !siteHashes.includes(h));
  if (missing.length) warn(`${page}: _headers has no hash for ${missing.length} inline script(s) (${missing.join(', ')}). The app works, but the website would block that script: update _headers.`);
  return out.join('; ');
}

/* ---- build ---- */
const csp = readCsp();
const capJs = join(MOBILE, 'node_modules/@capacitor/core/dist/capacitor.js');
if (!existsSync(capJs)) fail('Capacitor is not installed. Run `npm install` in mobile/ first.');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const f of FILES) {
  if (!existsSync(join(ROOT, f))) fail(`missing ${f} in the repository root`);
  cpSync(join(ROOT, f), join(OUT, f));
}
for (const d of DIRS) {
  if (!existsSync(join(ROOT, d))) fail(`missing folder ${d}/ in the repository root`);
  cpSync(join(ROOT, d), join(OUT, d), { recursive: true });
}
cpSync(capJs, join(OUT, 'capacitor.js'));
if (existsSync(capJs + '.map')) cpSync(capJs + '.map', join(OUT, 'capacitor.js.map'));
cpSync(join(MOBILE, 'web/app-shell.js'), join(OUT, 'app-shell.js'));

let rewrites = 0;
for (const [page, rule] of Object.entries(PAGES)) {
  let html = readFileSync(join(ROOT, page), 'utf8');

  for (const [from, to] of Object.entries(PRETTY)) {
    const re = new RegExp(`(href=["'])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=["'?#])`, 'g');
    html = html.replace(re, (m, a) => { rewrites++; return a + to; });
  }

  const tags = '<script src="/capacitor.js"></script>\n<script src="/app-shell.js" defer></script>\n';
  if (!/<\/head>/i.test(html)) fail(`${page} has no </head>`);
  html = html.replace(/<\/head>/i, tags + '</head>');

  const policy = csp[rule];
  if (!policy) fail(`no Content-Security-Policy for ${rule} in _headers`);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${appCsp(policy, html, page).replace(/"/g, '&quot;')}">`;
  if (!/<meta charset[^>]*>/i.test(html)) fail(`${page} has no <meta charset>`);
  html = html.replace(/(<meta charset[^>]*>)/i, `$1\n${meta}`);

  writeFileSync(join(OUT, page), html);
}

/* ---- check that every local file the pages and scripts refer to is in www ---- */
const missing = new Set();
const walk = d => readdirSync(d).flatMap(n => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]);
for (const file of walk(OUT).filter(f => /\.(html|css|js)$/.test(f) && !f.endsWith('capacitor.js'))) {
  const text = readFileSync(file, 'utf8');
  /* root-relative references with a file extension, in attributes, url() and string literals */
  /* (quotes may be escaped, as in the SVG strings inside avatars.js) */
  const re = /(?:href|src)=\\?["'](\/[^"'?#\\]*\.[a-z0-9]{2,5})\\?["'?#]|url\(\s*["']?(\/[^"')?#]*\.[a-z0-9]{2,5})|["'`](\/[a-z0-9_\-/]*\.(?:html|css|js|json|png|jpe?g|svg|webp|gif|woff2?|ttf|ico))\\?["'`?#]/gi;
  let m;
  while ((m = re.exec(text))) {
    const ref = m[1] || m[2] || m[3];
    if (!existsSync(join(OUT, ref))) missing.add(`${ref} (in ${relative(OUT, file)})`);
  }
}
if (missing.size) fail(`the app copy refers to files that were not copied:\n  ${[...missing].join('\n  ')}\nAdd them to FILES or DIRS in scripts/sync-web.mjs.`);

/* ---- check that no extensionless internal link is left (the app would open index.html for it) ---- */
for (const page of Object.keys(PAGES)) {
  const html = readFileSync(join(OUT, page), 'utf8');
  const left = [...html.matchAll(/href=["'](\/[a-z][a-z0-9_-]*)["'?#]/gi)].map(m => m[1]);
  if (left.length) warn(`${page} links to ${[...new Set(left)].join(', ')}, which the app serves as index.html. Add it to PRETTY.`);
}

console.log(`sync-web: built ${relative(MOBILE, OUT)}/ from ${Object.keys(PAGES).length} pages, ${FILES.length} files and ${DIRS.length} folder(s); rewrote ${rewrites} link(s).`);
