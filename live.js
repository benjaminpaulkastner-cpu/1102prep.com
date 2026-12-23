/* 1102prep.com live game.
   Firebase Realtime Database and Firebase Auth are reached through their REST APIs (fetch and EventSource),
   so this page loads no libraries. Who may read or write what is enforced by firebase/database.rules.json.

   Data, under games/{CODE}:
     hostUid, createdAt
     host/      settings, questionIds                 only the host can read
     pub/       status, round, qIndex, qKey, total,   every signed-in player streams this one node
                current {text, topic, options[4], seconds, startedAt, endsAt},
                reveal {correct, counts[4], explanation},
                players/{uid} {name, score, last, joinedAt, av},
                avatars/{pictureId} uid               who holds each picture (the drawings are in /avatars.js)
     answers/{qKey}/{uid}  {pos, at}                  one write per player per question; host reads all
     seen/{uid}            heartbeat time             lets the host show who is away
     banned/{uid}          players the host removed */
(() => {
'use strict';

/* ---------------- config ---------------- */
const CFG = {
  key: 'AIzaSyAm4memIdJ7CIyez0zbd-YA0C9iC23ugPw', /* web API key: public by design; the database rules control access */
  db: 'https://prep-9357e-default-rtdb.firebaseio.com',
  auth: 'https://identitytoolkit.googleapis.com/v1',
  token: 'https://securetoken.googleapis.com/v1'
};
const params = new URLSearchParams(location.search);
/* local testing only: on localhost, ?fb=http://localhost:PORT points the page at a stand-in for Firebase */
let FB_PARAM = '';
{
  const fb = params.get('fb') || '';
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(fb)) {
    CFG.db = fb + '/db'; CFG.auth = fb + '/auth/v1'; CFG.token = fb + '/token/v1';
    FB_PARAM = fb;
  }
}
const SITE = 'https://1102prep.com';
const ORIGIN = (location.protocol === 'http:' || location.protocol === 'https:') ? location.origin : SITE;
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; /* no 0/O, 1/I/L */
const COUNTS = [10, 15, 20, 25];
const TIMES = [20, 30, 45, 60, 0];
const GRACE = 1500;  /* the rules still accept an answer this long after the clock runs out */
const LAG = 800;     /* added to each clock so the question reaches every screen before time starts */
const BEAT = 20000;  /* players check in this often while their screen is on */
const AWAY = 45000;  /* a player who has not checked in for this long is shown as away */
const SV = { '.sv': 'timestamp' };
const SHN = ['Red triangle', 'Blue diamond', 'Yellow circle', 'Green square'];
const SHAPES = [
  '<path d="M20 3 38 35H2z"/>',
  '<path d="M20 1 39 20 20 39 1 20z"/>',
  '<circle cx="20" cy="20" r="18"/>',
  '<rect x="3" y="3" width="34" height="34" rx="3"/>'
];
const XICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>';
/* Source links for the correct answer. The host copies them from the question bank into the reveal, and
   firebase/database.rules.json accepts only https links to these sites: keep the two lists the same. */
const SRC_SITES = [/^https:\/\/[a-z0-9.-]+\.gov\//, /^https:\/\/[a-z0-9.-]+\.mil\//, /^https:\/\/www\.law\.cornell\.edu\//, /^https:\/\/supreme\.justia\.com\//, /^https:\/\/law\.justia\.com\//];
const SRC_MAX = 8;
const SRCK = { video: 'video', gao: 'GAO decision', court: 'court decision', law: 'law or regulation', guide: 'guide' };
const srcOk = s => s && typeof s.t === 'string' && s.t.length >= 1 && s.t.length <= 160 && typeof s.u === 'string' && s.u.length <= 300 && !/[\s"<>]/.test(s.u) && SRC_SITES.some(re => re.test(s.u));

/* ---------------- helpers ---------------- */
const $ = s => document.querySelector(s);
const APP = $('#app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shape = (i, cls) => `<svg class="sh ${cls || ''}" viewBox="0 0 40 40" aria-hidden="true">${SHAPES[i]}</svg>`;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const plural = (n, w, ws) => `${n.toLocaleString()} ${n === 1 ? w : (ws || w + 's')}`;
const ordinal = n => { const v = n % 100, s = ['th', 'st', 'nd', 'rd']; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const fmtCode = c => c.slice(0, 3) + ' ' + c.slice(3);
const spell = c => c.split('').join(' ');
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const validCode = c => typeof c === 'string' && c.length === 6 && [...c].every(ch => CODE_ABC.includes(ch));
const cleanName = s => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
const joinUrl = () => `${ORIGIN}/live?code=${CODE}${FB_PARAM ? '&fb=' + encodeURIComponent(FB_PARAM) : ''}`;
const timeLabel = s => s ? `${s} seconds a question` : 'no timer';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const say = t => { const l = $('#live'); l.textContent = ''; setTimeout(() => { l.textContent = t; }, 40); };
function newCode() {
  const b = new Uint32Array(6); crypto.getRandomValues(b);
  return Array.from(b, x => CODE_ABC[x % CODE_ABC.length]).join('');
}
function store(kind) {
  return {
    get(k) { try { const v = (kind === 's' ? sessionStorage : localStorage).getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(k, v) { try { (kind === 's' ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: the game still works, it just cannot resume after a reload */ } },
    del(k) { try { (kind === 's' ? sessionStorage : localStorage).removeItem(k); } catch (e) { /* ignore */ } }
  };
}
const LS = store('l'), SS = store('s');

/* ---------------- player pictures ---------------- */
/* The 100 drawings ship in /avatars.js. The database holds only each player's picture id (pub/players/{uid}/av)
   and a claim per picture (pub/avatars/{id} = uid), so the rules can keep every picture to one player. */
const AVS = (Array.isArray(window.LIVE_AVATARS) ? window.LIVE_AVATARS : []).filter(a => a && typeof a.id === 'string' && typeof a.svg === 'string');
const AVM = new Map(AVS.map(a => [a.id, a]));
const AV_PLAIN = 'plain-profile'; /* shown for players without a picture (or with an id this page doesn't know) */
const PLAIN_SVG = '<rect width="64" height="64" fill="#d5dbe1"/><circle cx="32" cy="25" r="11.6" fill="#fff"/><path d="M9 64 C11 47 21 40.6 32 40.6 C43 40.6 53 47 55 64 Z" fill="#fff"/>';
const retiredAvatars = new Map((window.RETIRED_AVATARS || []).map(a => [a.id, a]));
const avInfo = id => AVM.get(id) || retiredAvatars.get(id) || AVM.get(AV_PLAIN) || { id: AV_PLAIN, name: 'Plain Profile', svg: PLAIN_SVG };
function avHtml(id, cls) {
  const a = avInfo(id);
  return `<span class="av ${cls || ''}" aria-hidden="true">${a.svg ? `<svg viewBox="0 0 64 64" focusable="false">${a.svg}</svg>` : ''}</span>`;
}
/* picture id -> uid, for claims held by players still in the game (a claim left by a removed player is free) */
function takenBy(pub) {
  const out = new Map(), cl = (pub && pub.avatars) || {}, pl = (pub && pub.players) || {};
  Object.keys(cl).forEach(id => { if (typeof cl[id] === 'string' && pl[cl[id]]) out.set(id, cl[id]); });
  return out;
}

/* ---------------- network ---------------- */
class LiveErr extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function call(url, init) {
  let r;
  try { r = await fetch(url, Object.assign({ cache: 'no-store' }, init)); }
  catch (e) { throw new LiveErr(0, 'network'); }
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
  if (!r.ok) {
    const m = body && body.error ? (body.error.message || body.error) : 'HTTP ' + r.status;
    throw new LiveErr(r.status, String(m));
  }
  return body;
}

/* An anonymous Firebase account. Hosting and playing use separate ones, kept in this browser,
   so a host can test their own game from a second tab, and a closed tab can rejoin. */
class Ident {
  constructor(uid, refresh, role) { this.uid = uid; this.refresh = refresh; this.role = role; this.tok = ''; this.exp = 0; this.pending = null; }
  static async create(role) {
    const r = await call(`${CFG.auth}/accounts:signUp?key=${CFG.key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    const id = new Ident(r.localId, r.refreshToken, role);
    id.tok = r.idToken; id.exp = Date.now() + (+r.expiresIn || 3600) * 1000;
    id.save();
    return id;
  }
  save() { LS.set('live-id-' + this.role, { uid: this.uid, refresh: this.refresh }); }
  token(force) {
    if (!force && this.tok && Date.now() < this.exp - 120000) return Promise.resolve(this.tok);
    if (!this.pending) {
      this.pending = call(`${CFG.token}/token?key=${CFG.key}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(this.refresh) })
        .then(r => {
          this.tok = r.id_token; this.exp = Date.now() + (+r.expires_in || 3600) * 1000;
          if (r.refresh_token && r.refresh_token !== this.refresh) { this.refresh = r.refresh_token; this.save(); }
          return this.tok;
        })
        .finally(() => { this.pending = null; });
    }
    return this.pending;
  }
}
async function identity(role) {
  if (ME && ME.role === role) return ME;
  const rec = LS.get('live-id-' + role);
  if (rec && rec.uid && rec.refresh) {
    const id = new Ident(rec.uid, rec.refresh, role);
    try { await id.token(); return id; } catch (e) { if (e.status === 0) throw e; /* account no longer valid: make a new one */ }
  }
  return Ident.create(role);
}

/* REST call to the database as the current player or host */
async function db(method, path, body, silent) {
  for (let n = 0; ; n++) {
    const tok = await ME.token(n > 0);
    const url = `${CFG.db}/${path}.json?auth=${encodeURIComponent(tok)}${silent ? '&print=silent' : ''}`;
    try { return await call(url, body === undefined ? { method } : { method, body: JSON.stringify(body) }); }
    catch (e) {
      if (n === 0 && e.status === 401 && /expired|invalid|token/i.test(e.message)) continue;
      throw e;
    }
  }
}

/* Live stream of one location: the server sends 'put' and 'patch' events that we apply to a local copy. */
function listen(path, onValue, onDrop) {
  const me = { es: null, stopped: false, tree: null, wait: 1000, t: 0 };
  const retry = () => {
    if (me.stopped) return;
    clearTimeout(me.t); me.t = setTimeout(open, me.wait); me.wait = Math.min(me.wait * 2, 15000);
  };
  async function open() {
    if (me.stopped) return;
    let tok;
    try { tok = await ME.token(); } catch (e) { netState(false); return retry(); }
    if (me.stopped) return;
    if (me.es) me.es.close();
    const es = me.es = new EventSource(`${CFG.db}/${path}.json?auth=${encodeURIComponent(tok)}`);
    const ok = () => { me.wait = 1000; netState(true); };
    es.addEventListener('put', e => { ok(); const m = JSON.parse(e.data); me.tree = putAt(me.tree, m.path, m.data); onValue(me.tree); });
    es.addEventListener('patch', e => {
      ok(); const m = JSON.parse(e.data);
      Object.keys(m.data || {}).forEach(k => { me.tree = putAt(me.tree, (m.path === '/' ? '' : m.path) + '/' + k, m.data[k]); });
      onValue(me.tree);
    });
    es.addEventListener('keep-alive', ok);
    es.addEventListener('auth_revoked', () => { es.close(); ME.tok = ''; open(); });
    es.addEventListener('cancel', () => { es.close(); me.stopped = true; if (onDrop) onDrop('cancel'); });
    es.onerror = () => { if (me.stopped) return; netState(false); if (es.readyState === 2) retry(); };
  }
  me.close = () => { me.stopped = true; clearTimeout(me.t); if (me.es) me.es.close(); };
  me.wake = () => { if (!me.stopped && (!me.es || me.es.readyState === 2)) { clearTimeout(me.t); open(); } };
  open();
  return me;
}
function putAt(tree, path, val) {
  const parts = path.split('/').filter(Boolean);
  if (!parts.length) return val == null ? null : val;
  if (!tree || typeof tree !== 'object') { if (val == null) return tree; tree = {}; }
  let o = tree;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!o[parts[i]] || typeof o[parts[i]] !== 'object') { if (val == null) return tree; o[parts[i]] = {}; }
    o = o[parts[i]];
  }
  const k = parts[parts.length - 1];
  if (val == null) delete o[k]; else o[k] = val;
  return tree;
}

/* Server clock. Timers and scoring use the database's time, not this device's. */
let OFF = 0, OFF_RTT = Infinity;
const sNow = () => Date.now() + OFF;
async function syncClock(path) {
  for (let i = 0; i < 3; i++) {
    try {
      const t0 = Date.now();
      let v = await db('PUT', path, SV);
      const t1 = Date.now();
      if (typeof v !== 'number') v = await db('GET', path);
      if (typeof v === 'number' && t1 - t0 < OFF_RTT) { OFF_RTT = t1 - t0; OFF = v - (t0 + t1) / 2; }
    } catch (e) { return; }
  }
}

/* "Reconnecting" notice, shown only if a drop lasts more than two seconds */
let netTimer = 0, netDown = false;
function netState(ok) {
  if (ok) {
    clearTimeout(netTimer); netTimer = 0;
    if (netDown) { netDown = false; toast('Reconnected.', 1500); }
  } else if (!netTimer && !netDown) {
    netTimer = setTimeout(() => { netTimer = 0; netDown = true; toast('Reconnecting…', 0); }, 2000);
  }
}
let toastT = 0;
function toast(msg, ms) {
  const t = $('#toast');
  clearTimeout(toastT);
  t.textContent = msg; t.hidden = false;
  if (ms !== 0) toastT = setTimeout(() => { t.hidden = true; }, ms || 4000);
}

/* ---------------- sound ---------------- */
/* The host's screen plays the soundtrack (the lobby music, each question's countdown, the music between questions) and
   the game's effects: a player joining, each new question and answer, time's up, the reveal, the leaderboard and the
   podium. Each player's own device plays only that player's own sounds. /sound.js does the playing; without it the game
   runs in silence. */
const snd = (what, ...args) => { try { window.SiteSound[what](...args); } catch (e) { /* no sound */ } };
let SK = ''; /* host: what the sound is following: 'lobby', 'theme' (between questions), or a question's clock */
function hostSound() {
  if (ROLE !== 'host' || !G || !G.pub) return;
  const p = G.pub, c = p.current || {}, clock = 'clock-' + p.qKey;
  const k = p.status === 'lobby' ? 'lobby' : p.status === 'question' && c.endsAt && sNow() < c.endsAt ? clock : 'theme';
  if (k === SK) return;
  const over = k === 'theme' && SK === clock; /* this question's clock was running and has just run out or been stopped */
  SK = k;
  if (k === 'lobby') { snd('music', 'lobby'); snd('ready', 'flip', 'theme', hostSettings().seconds); }
  else if (k === clock) snd('countdown', c.seconds, () => (c.endsAt - sNow()) / 1000);
  else { if (over) { snd('fx', 'timesup'); H.bellAt = Date.now(); } snd('music', 'theme', over ? 1.5 : 0); }
}

/* ---------------- question bank (host only) ---------------- */
/* The main page carries the question bank in a JSON block, so the host reads it from there:
   one copy of the questions, and index.html stays as it is. */
let BANK = null;
async function loadBank() {
  if (BANK) return BANK;
  let r;
  try { r = await fetch('/', { cache: 'no-cache' }); } catch (e) { throw new LiveErr(0, 'network'); }
  if (!r.ok) throw new LiveErr(r.status, 'bank');
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
  const el = doc.getElementById('qdata');
  if (!el) throw new LiveErr(500, 'bank');
  const d = JSON.parse(el.textContent);
  BANK = { topics: d.topics, qs: d.questions, by: {}, tn: {}, src: d.sources && typeof d.sources === 'object' ? d.sources : {} };
  d.questions.forEach(q => { BANK.by[q.id] = q; });
  d.topics.forEach(t => { BANK.tn[t.k] = t.n; });
  return BANK;
}
/* Up to SRC_MAX sources for a question, from its source keys, as on the main page; only allowed sites. */
function sourcesFor(q) {
  const raw = Array.isArray(q.r) ? q.r.flat() : [], seen = new Set(), out = [];
  raw.map(s => (typeof s === 'string' ? BANK.src[s] : s)).forEach(s => {
    if (out.length < SRC_MAX && srcOk(s) && !seen.has(s.u + s.t)) {
      seen.add(s.u + s.t);
      out.push(SRCK[s.k] ? { t: s.t, u: s.u, k: s.k } : { t: s.t, u: s.u });
    }
  });
  return out;
}
/* The sources in a reveal, checked again before they become links (the database rules check them too). */
const srcList = src => (Array.isArray(src) ? src : src && typeof src === 'object' ? Object.values(src) : []).filter(srcOk).slice(0, SRC_MAX);
function srcHtml(src) {
  const ok = srcList(src);
  if (!ok.length) return '';
  return `<p class="src"><b>Sources:</b> ${ok.map(s => `<a href="${esc(s.u)}" target="_blank" rel="noopener noreferrer">${esc(s.t)}${SRCK[s.k] ? ` <small>(${SRCK[s.k]})</small>` : ''}<span class="sr"> (opens in a new tab)</span></a>`).join('<span class="sep" aria-hidden="true"> · </span>')}</p>`;
}
/* Spread the picks as evenly as possible across the chosen topics, with no repeats.
   Questions in `avoid` (last round's) are used only if there are not enough others. */
function pickQuestions(topics, n, avoid) {
  const pools = shuffle(topics.slice()).map(k => {
    const all = shuffle(BANK.qs.filter(q => q.t === k).map(q => q.id));
    return all.filter(id => !avoid || !avoid.has(id)).concat(avoid ? all.filter(id => avoid.has(id)) : []).reverse();
  });
  const out = [];
  for (let i = 0; out.length < n && pools.some(p => p.length); i++) {
    const p = pools[i % pools.length];
    if (p.length) out.push(p.pop());
  }
  return shuffle(out);
}

/* ---------------- state ---------------- */
let ME = null;      /* Ident */
let ROLE = '';      /* 'host' | 'player' | '' */
let CODE = '';
let SUB = null;     /* live stream */
let G = null;       /* host: the whole game; player: games/{CODE}/pub */
let VK = '';        /* key of the screen now showing */
let tickT = 0, beatT = 0;
const H = { closing: false, busy: false, allAt: 0, ending: false, chips: new Set(), chipsHtml: '', answered: 0, bellAt: 0 };
const P = { ans: {}, sent: {}, checked: {}, picking: false, said: '', due: '', streak: 0, heard: '', rank: 0 };   /* player, per question key: my answer (0-3 or 'late'), and whether the database has confirmed it */
const PK = { mode: '', code: '', name: '', sel: '', note: '', pub: null, sub: null, busy: false }; /* picture picker: 'join' before joining, 'change' in the lobby */
let PREFILL = null; /* code and name to put back in the join form */
const HS = { topics: null, count: 10, seconds: 30 }; /* host setup choices */

function saveSession() { SS.set('live-session', { role: ROLE, code: CODE }); }
function stopAll() {
  if (SUB) { SUB.close(); SUB = null; }
  if (PK.sub) { PK.sub.close(); PK.sub = null; }
  PK.mode = ''; PK.busy = false; PK.pub = null; P.picking = false; P.said = '';
  H.chips = new Set(); H.chipsHtml = '';
  clearInterval(tickT); tickT = 0; clearInterval(beatT); beatT = 0;
  G = null; VK = ''; ROLE = ''; CODE = '';
  H.closing = H.busy = H.ending = false; H.allAt = 0;
  P.ans = {}; P.sent = {}; P.checked = {}; P.due = ''; P.streak = 0;
  SK = ''; P.heard = ''; P.rank = 0; H.bellAt = 0; snd('quiet');
  document.body.classList.remove('hosting');
}
function leave() { SS.del('live-session'); stopAll(); }

/* ---------------- screens ---------------- */
function render(key, html, noScroll) {
  VK = key;
  APP.innerHTML = html;
  const h = APP.querySelector('h1');
  if (h && !noScroll) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  if (!noScroll) window.scrollTo(0, 0);
}
function ringHtml(c) {
  return `<div class="ring ${c && c.endsAt ? '' : 'off'}" id="ring" aria-hidden="true"><svg viewBox="0 0 52 52"><circle class="bg" cx="26" cy="26" r="22"/><circle class="fg" id="ringfg" cx="26" cy="26" r="22" stroke-dasharray="138.2" stroke-dashoffset="0"/></svg><b id="ringn"></b></div>`;
}
/* returns seconds left, or -1 with no timer */
function drawRing(c) {
  if (!c || !c.endsAt) return -1;
  const secs = c.seconds || 1, rem = clamp((c.endsAt - sNow()) / 1000, 0, secs);
  const fg = $('#ringfg'), n = $('#ringn'), ring = $('#ring');
  if (fg) fg.setAttribute('stroke-dashoffset', String(138.2 * (1 - rem / secs)));
  if (n) n.textContent = Math.ceil(rem);
  if (ring) ring.classList.toggle('low', rem <= 5);
  return rem;
}
function startTick(fn) { clearInterval(tickT); fn(); tickT = setInterval(fn, 250); }
function stopTick() { clearInterval(tickT); tickT = 0; }

/* Everyone in the game, with ranks (ties share a rank) */
function playerList(pub, seen) {
  const pl = (pub && pub.players) || {}, t = sNow();
  return Object.keys(pl).map(uid => ({
    uid, name: pl[uid].name || 'Player', score: pl[uid].score || 0, last: pl[uid].last || 0, joinedAt: pl[uid].joinedAt || 0, av: pl[uid].av || '',
    away: !!(seen && seen[uid] && t - seen[uid] > AWAY)
  })).sort((a, b) => a.joinedAt - b.joinedAt);
}
function ranked(list) {
  const s = list.slice().sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  let rank = 0, prev = null;
  s.forEach((p, i) => { if (p.score !== prev) { rank = i + 1; prev = p.score; } p.rank = rank; });
  return s;
}
function lbList(rows, meUid, showGain) {
  return `<ol class="lb">${rows.map(p => p.gap ? '<li class="gap" aria-hidden="true">⋯</li>' : `<li class="${p.uid === meUid ? 'me' : ''}"><span class="rk"><span class="sr">Place </span>${p.rank}</span>${avHtml(p.av, 'sm')}<span class="nm">${esc(p.name)}${p.uid === meUid ? ' <span class="sr">(you)</span>' : ''}</span><span class="sc">${p.score.toLocaleString()}${showGain && p.last ? `<small>+${p.last.toLocaleString()}</small>` : ''}</span></li>`).join('')}</ol>`;
}
function podium(r, meUid) {
  const top = [r[1], r[0], r[2]], cls = ['p2', 'p1', 'p3'], tint = ['t1', 't2', 't0'];
  return `<div class="podium">${top.map((p, i) => p ? `<div class="pod ${cls[i]}${p.uid === meUid ? ' me' : ''}">${avHtml(p.av, i === 1 ? 'xl' : 'lg')}<div class="who">${esc(p.name)}${p.uid === meUid ? ' <span class="sr">(you)</span>' : ''}</div><div class="pts">${plural(p.score, 'point')}</div><div class="blk ${tint[i]}"><span class="sr">Place </span>${p.rank}</div></div>` : '<div class="pod"></div>').join('')}</div>`;
}

/* ---------------- start ---------------- */
const JOIN_LABEL = 'Next: pick a picture';
function showStart(msg) {
  leave();
  const pre = PREFILL; PREFILL = null;
  const code = pre ? pre.code : normCode(params.get('code'));
  const lastP = LS.get('live-last-player'), lastH = LS.get('live-last-host');
  const fresh = r => r && validCode(r.code) && Date.now() - (r.at || 0) < 12 * 3600 * 1000;
  render('start', `
  <h1>Live game</h1>
  <p class="lede">Play FAC-C questions together. One person hosts on a shared screen; everyone else joins on a phone or laptop with a code.</p>
  ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
  <div class="duo">
    <form class="card" id="joinf" novalidate>
      <h2>Join a game</h2>
      <label class="fl" for="jcode">Game code</label>
      <input class="txt code-in" id="jcode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" value="${validCode(code) ? esc(code) : ''}" placeholder="ABC123">
      <label class="fl" for="jname">Your name</label>
      <input class="txt" id="jname" autocomplete="nickname" maxlength="20" value="${esc(pre ? pre.name : (lastP && lastP.name) || '')}" placeholder="First name or nickname">
      <p class="err" id="jerr" role="alert" hidden></p>
      <button class="btn" type="submit" id="jgo">${AVS.length ? JOIN_LABEL : 'Join game'}</button>
      ${fresh(lastP) ? `<div class="again"><p class="note">Left a game by accident?</p><button class="btn ghost" type="button" data-act="rejoin" data-role="player">Rejoin ${fmtCode(lastP.code)} as ${esc(lastP.name)}</button></div>` : ''}
    </form>
    <div class="card">
      <h2>Host a game</h2>
      <p>Choose topics and how many questions, then show the join code on a shared screen. A laptop or projector works best for hosting.</p>
      <button class="btn ghost" data-act="host-setup">Host a game</button>
      ${fresh(lastH) ? `<div class="again"><p class="note">Closed your game's tab?</p><button class="btn ghost" data-act="rejoin" data-role="host">Return to hosting ${fmtCode(lastH.code)}</button></div>` : ''}
    </div>
  </div>`);
  if (validCode(code) && !pre) { const n = $('#jname'); if (n) n.focus(); }
}
function joinErr(m) { const e = $('#jerr'); if (e) { e.textContent = m; e.hidden = !m; } }
async function doJoin() {
  const code = normCode($('#jcode').value), name = cleanName($('#jname').value);
  if (!validCode(code)) return joinErr('Enter the 6-character game code from your host. It uses letters and the numbers 2 to 9.');
  if (!name) return joinErr('Enter a name so your host can see who joined.');
  joinErr('');
  const btn = $('#jgo'), label = btn.textContent; btn.disabled = true; btn.textContent = 'Checking the code…';
  try {
    ME = await identity('player');
    const pub = await db('GET', `games/${code}/pub`);
    if (pub == null) throw new LiveErr(404, 'No game uses that code. Check it with your host.');
    const players = pub.players || {};
    if (players[ME.uid]) return enterPlayer(code, players[ME.uid].name); /* this browser is already in the game */
    if (pub.status !== 'lobby') throw new LiveErr(409, STARTED);
    if (!AVS.length) return await joinWrite(code, name, pub, ''); /* the pictures didn't load: join without one */
    pickOpen('join', code, name, pub);
  } catch (e) {
    btn.disabled = false; btn.textContent = label;
    joinErr(e.status === 404 || e.status === 409 ? e.message
      : e.status === 401 ? 'You can’t join this game right now. It may have just started, or the host removed you.'
      : e.status === 0 ? 'Couldn’t connect. Check your internet connection and try again.'
      : 'Something went wrong. Try again in a moment.');
  }
}
const STARTED = 'That game has already started, so new players can’t join. Ask your host to start another round.';
/* Add this player, and their picture's claim, in one write: the rules accept both or neither. */
async function joinWrite(code, name, pub, av) {
  const taken = new Set(Object.values((pub && pub.players) || {}).map(p => String(p.name).toLowerCase()));
  let nm = name;
  for (let i = 2; taken.has(nm.toLowerCase()); i++) nm = `${name} ${i}`;
  const row = { name: nm, score: 0, joinedAt: SV }, up = {};
  if (av) { row.av = av; up[`avatars/${av}`] = ME.uid; }
  up[`players/${ME.uid}`] = row;
  await db('PATCH', `games/${code}/pub`, up, true);
  if (av) LS.set('live-last-av', av);
  if (nm !== name) toast(`Someone already has that name, so you’re ${nm}.`, 5000);
  enterPlayer(code, nm);
}

/* ---------------- picture picker ---------------- */
/* Character select: every picture in a grid, pictures other players hold greyed out and live-updated.
   mode 'join' runs before joining (with its own stream of the game's public node);
   mode 'change' runs in the lobby on the player's stream. */
function freePics(pub) {
  const tk = takenBy(pub), mine = ME && ME.uid;
  return AVS.filter(a => !tk.has(a.id) || tk.get(a.id) === mine);
}
function randomFree(pub, not) {
  const free = freePics(pub).filter(a => a.id !== not);
  return free.length ? free[Math.floor(Math.random() * free.length)].id : '';
}
function pickOpen(mode, code, name, pub) {
  PK.mode = mode; PK.code = code; PK.name = name; PK.pub = pub; PK.note = ''; PK.busy = false;
  const free = new Set(freePics(pub).map(a => a.id)), last = LS.get('live-last-av');
  const mine = mode === 'change' && myRow() ? myRow().av : '';
  PK.sel = mine && AVM.has(mine) ? mine : typeof last === 'string' && free.has(last) ? last : randomFree(pub);
  const join = mode === 'join', groups = [...new Set(AVS.map(a => a.group))];
  render(join ? 'pick' : 'p-pick', `
  <div class="topline"><h1 id="pickh">${join ? 'Pick your picture' : 'Change your picture'}</h1><button class="link" data-act="${join ? 'pick-back' : 'pick-cancel'}">${join ? 'Back' : 'Cancel'}</button></div>
  <p class="lede">${join ? `Joining <b>${fmtCode(code)}</b> as <b>${esc(name)}</b>. ` : ''}Everyone gets their own picture, so ones other players have are greyed out.</p>
  <div class="avpick" role="radiogroup" aria-labelledby="pickh">${groups.map(g => `
    <h2 class="avsec">${esc(g)}</h2>
    <div class="avgrid">${AVS.filter(a => a.group === g).map(a => `<button type="button" class="avopt" role="radio" aria-checked="false" tabindex="-1" data-act="pick" data-av="${esc(a.id)}" title="${esc(a.name)}">${avHtml(a.id)}<span class="sr">${esc(a.name)}</span></button>`).join('')}</div>`).join('')}
  </div>
  <div class="go sticky pickbar"><span class="pickme" id="pickav"></span><p id="picksum" aria-live="polite"></p><div class="pickbtns"><button class="btn ghost" data-act="pick-random">Surprise me</button><button class="btn" data-act="${join ? 'pick-join' : 'pick-save'}" id="pickgo">${join ? 'Join game' : 'Use this picture'}</button></div></div>`);
  pickPaint();
  if (join) {
    if (PK.sub) PK.sub.close();
    PK.sub = listen(`games/${code}/pub`, pickFeed, () => pickFail('That game has ended.'));
  }
}
/* the join-mode stream */
function pickFeed(pub) {
  if (PK.mode !== 'join') return;
  PK.pub = pub;
  if (!pub) return pickFail('That game has ended.');
  if (pub.players && pub.players[ME.uid]) { if (PK.busy) return; return enterPlayer(PK.code, pub.players[ME.uid].name); } /* joined from another tab */
  if (pub.status !== 'lobby') return pickFail(STARTED);
  pickPaint();
}
function pickFail(msg) {
  PREFILL = { code: PK.code, name: PK.name };
  showStart(msg);
}
/* Update taken pictures, the selection and the bar, in place (no re-render, so focus and scroll stay put). */
function pickPaint() {
  const box = APP.querySelector('.avpick');
  if (!box) return;
  const tk = takenBy(PK.pub), mine = ME && ME.uid;
  if (PK.sel && tk.has(PK.sel) && tk.get(PK.sel) !== mine) {
    PK.note = `Someone just took ${avInfo(PK.sel).name}. Pick another picture.`;
    PK.sel = '';
  }
  let first = null, cur = null;
  box.querySelectorAll('.avopt').forEach(b => {
    const id = b.dataset.av, own = tk.get(id), taken = !!own && own !== mine, on = id === PK.sel;
    b.classList.toggle('taken', taken);
    b.setAttribute('aria-disabled', String(taken));
    b.setAttribute('aria-checked', String(on));
    const label = avInfo(id).name + (taken ? ' (taken)' : '');
    if (b.lastChild.textContent !== label) b.lastChild.textContent = label;
    b.tabIndex = -1;
    if (on) cur = b;
    if (!taken && !first) first = b;
  });
  const firstAv = cur || first || box.querySelector('.avopt');
  if (firstAv) firstAv.tabIndex = 0;
  const none = !freePics(PK.pub).length;
  $('#pickav').innerHTML = PK.sel ? avHtml(PK.sel, 'md') : '';
  $('#picksum').innerHTML = PK.sel ? `<b>${esc(avInfo(PK.sel).name)}</b><small>${PK.mode === 'join' ? 'Your picture' : 'Your new picture'}</small>`
    : none && PK.mode === 'join' ? 'All the pictures are taken, so you’ll join with a plain profile.'
    : esc(PK.note || 'Pick a picture, or tap Surprise me.');
  const go = $('#pickgo');
  if (go) go.disabled = PK.busy || (!PK.sel && !(none && PK.mode === 'join'));
  const rnd = APP.querySelector('[data-act=pick-random]');
  if (rnd) rnd.disabled = none;
}
function pickSelect(id) {
  if (!AVM.has(id)) return;
  const tk = takenBy(PK.pub);
  if (tk.has(id) && tk.get(id) !== ME.uid) return;
  PK.sel = id; PK.note = '';
  pickPaint();
}
function pickRandom() {
  const id = randomFree(PK.pub, PK.sel);
  if (!id) return;
  pickSelect(id);
  const b = APP.querySelector(`.avopt[data-av="${CSS.escape(id)}"]`);
  if (b) { b.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }); b.focus({ preventScroll: true }); }
}
/* Arrow keys move through the pictures that are free: left and right in reading order, up and down by row. */
function pickMove(from, key) {
  const open = [...APP.querySelectorAll('.avopt:not(.taken)')];
  if (!open.length) return;
  let to = null;
  if (key === 'Home') to = open[0];
  else if (key === 'End') to = open[open.length - 1];
  else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const all = [...APP.querySelectorAll('.avopt')], d = key === 'ArrowRight' ? 1 : -1;
    for (let j = all.indexOf(from) + d; j >= 0 && j < all.length; j += d) if (!all[j].classList.contains('taken')) { to = all[j]; break; }
  } else {
    const r = from.getBoundingClientRect(), cx = r.left + r.width / 2, down = key === 'ArrowDown';
    const cand = open.map(b => [b, b.getBoundingClientRect()]).filter(([, q]) => (down ? q.top > r.top + 4 : q.top < r.top - 4));
    if (cand.length) {
      const top = down ? Math.min(...cand.map(([, q]) => q.top)) : Math.max(...cand.map(([, q]) => q.top));
      to = cand.filter(([, q]) => Math.abs(q.top - top) < 4)
        .sort((a, b) => Math.abs(a[1].left + a[1].width / 2 - cx) - Math.abs(b[1].left + b[1].width / 2 - cx))[0][0];
    }
  }
  if (to) { pickSelect(to.dataset.av); to.focus(); }
}
async function pickJoin() {
  if (PK.busy || PK.mode !== 'join') return;
  const av = PK.sel, none = !freePics(PK.pub).length;
  if (!av && !none) { PK.note = 'Pick a picture first, or tap Surprise me.'; return pickPaint(); }
  PK.busy = true; pickPaint();
  const go = $('#pickgo'); if (go) go.textContent = 'Joining…';
  try {
    await joinWrite(PK.code, PK.name, PK.pub, av);
  } catch (e) {
    if (e.status === 401) {
      let pub = null;
      try { pub = await db('GET', `games/${PK.code}/pub`); } catch (e2) { /* fall through */ }
      if (!pub) return pickFail('That game has ended.');
      if (pub.players && pub.players[ME.uid]) return enterPlayer(PK.code, pub.players[ME.uid].name);
      if (pub.status !== 'lobby') return pickFail(STARTED);
      const own = takenBy(pub).get(av);
      if (av && own && own !== ME.uid) {
        PK.busy = false;
        if (go) go.textContent = 'Join game';
        PK.pub = pub;
        return pickPaint();
      } /* someone took it first: pickPaint says so */
      /* database rules from before pictures existed: join without one rather than not at all */
      if (av) {
        try {
          await joinWrite(PK.code, PK.name, pub, '');
          toast('Picture couldn’t be saved (database rules update needed); joined with a plain profile.', 6000);
          return;
        } catch (e3) { /* removed by the host, or the game closed */ }
      }
      return pickFail('You can’t join this game right now. The host may have removed you.');
    }
    PK.busy = false;
    if (go) go.textContent = 'Join game';
    pickPaint();
    toast(e.status === 0 ? 'Couldn’t connect. Check your internet connection and try again.' : 'Something went wrong. Try again in a moment.', 6000);
  }
}
/* lobby: swap pictures by releasing the old claim and taking the new one in one write */
function pickChange() {
  if (!G || G.status !== 'lobby' || !myRow() || !AVS.length) return;
  P.picking = true;
  pickOpen('change', CODE, myRow().name, G);
}
async function pickSave() {
  const me = myRow();
  if (PK.busy || PK.mode !== 'change' || !me) return;
  const av = PK.sel;
  if (!av || av === me.av) return pickClose();
  const up = { [`avatars/${av}`]: ME.uid, [`players/${ME.uid}/av`]: av };
  if (me.av && G.avatars && G.avatars[me.av] === ME.uid) up[`avatars/${me.av}`] = null;
  PK.busy = true; pickPaint();
  const go = $('#pickgo'); if (go) go.textContent = 'Saving…';
  try {
    await db('PATCH', `games/${CODE}/pub`, up, true);
    LS.set('live-last-av', av);
    PK.busy = false;
    pickClose();
  } catch (e) {
    PK.busy = false;
    if (!P.picking) return; /* the game moved on meanwhile */
    if (go && document.contains(go)) go.textContent = 'Use this picture';
    if (e.status === 401) {
      let pub = null;
      try { pub = await db('GET', `games/${CODE}/pub`); } catch (e2) { /* the stream will catch up */ }
      if (pub && pub.status === 'lobby') { PK.pub = pub; pickPaint(); if (PK.sel) toast('Couldn’t change your picture. Try again.', 5000); }
      else pickPaint();
      return;
    }
    pickPaint();
    toast(e.status === 0 ? 'Couldn’t connect. Check your internet connection and try again.' : 'Couldn’t change your picture. Try again.', 6000);
  }
}
function pickClose() {
  P.picking = false; PK.mode = ''; VK = '';
  if (G) onPub(G);
}
async function rejoin(role) {
  const last = LS.get(role === 'host' ? 'live-last-host' : 'live-last-player');
  if (!last || !validCode(last.code)) return showStart();
  render('rejoin', `<div class="center"><h1>Reconnecting to ${fmtCode(last.code)}…</h1></div>`);
  await resume(role, last.code);
}
/* Reconnect after a reload or a closed tab. */
async function resume(role, code) {
  try {
    ME = await identity(role);
    if (role === 'host') {
      const pub = await db('GET', `games/${code}/pub`);
      if (!pub) { LS.del('live-last-host'); return showStart('That game has ended.'); }
      let host = null;
      try { host = await db('GET', `games/${code}/hostUid`); } catch (e) { if (e.status !== 401) throw e; }
      if (host !== ME.uid) { LS.del('live-last-host'); return showStart('That game has ended.'); }
      await loadBank();
      return enterHost(code);
    }
    const me = await db('GET', `games/${code}/pub/players/${ME.uid}`);
    if (!me) { LS.del('live-last-player'); return showStart('That game has ended, or you are no longer in it.'); }
    enterPlayer(code, me.name);
  } catch (e) {
    showStart(e.status === 0 ? 'Couldn’t reconnect. Check your internet connection, then reload the page.' : 'Couldn’t reconnect to that game.');
  }
}

/* ---------------- host: setup ---------------- */
async function hostSetup() {
  leave();
  snd('ready', 'lobby');
  render('setup-load', '<h1>Host a game</h1><p class="lede">Loading the questions…</p>');
  try { await loadBank(); }
  catch (e) { return render('setup-err', '<h1>Host a game</h1><p class="err" role="alert">Couldn’t load the questions. Check your connection and try again.</p><div class="acts"><button class="btn" data-act="host-setup">Try again</button></div>'); }
  const keys = BANK.topics.map(t => t.k), s = LS.get('live-setup');
  HS.topics = s && Array.isArray(s.topics) ? s.topics.filter(k => keys.includes(k)) : keys.slice();
  if (s && COUNTS.includes(s.count)) HS.count = s.count;
  if (s && TIMES.includes(s.seconds)) HS.seconds = s.seconds;
  rSetup();
}
function rSetup(focusSel) {
  const pool = BANK.qs.filter(q => HS.topics.includes(q.t)).length, n = Math.min(HS.count, pool);
  const seg = (k, vals, labels, name) => `<div class="seg seg-grid" role="group" aria-label="${name}">${vals.map((v, i) => `<button data-act="set" data-k="${k}" data-v="${v}" aria-pressed="${HS[k] === v}">${labels[i]}</button>`).join('')}</div>`;
  const tn = HS.topics.length === BANK.topics.length ? 'all topics' : plural(HS.topics.length, 'topic');
  render('setup', `
  <div class="topline"><h1>Host a game</h1><button class="link" data-act="start">Back</button></div>
  <div class="field"><h3>Topics</h3>
    <div class="chips">${BANK.topics.map(t => `<button class="chip" data-act="topic" data-k="${t.k}" aria-pressed="${HS.topics.includes(t.k)}">${esc(t.n)} <small>${t.count}</small></button>`).join('')}</div>
    <div class="mini"><button class="link" data-act="topics-all">Select all</button><button class="link" data-act="topics-none">Clear</button></div></div>
  <div class="field"><h3>How many questions</h3>${seg('count', COUNTS, COUNTS.map(String), 'How many questions')}</div>
  <div class="field"><h3>Time per question</h3>${seg('seconds', TIMES, ['20 seconds', '30 seconds', '45 seconds', '60 seconds', 'No timer'], 'Time per question')}
    <p class="note">A correct answer earns 500 points plus up to 500 more for speed. With no timer, every correct answer earns 1,000.</p></div>
  <div class="go sticky"><p>${n ? `${plural(n, 'question')} from ${tn}, ${timeLabel(HS.seconds)}.${n < HS.count ? ` These topics have only ${pool}.` : ''}` : 'Pick at least one topic.'}</p><button class="btn" data-act="create" ${n ? '' : 'disabled'}>Create game</button></div>`, !!focusSel);
  if (focusSel) { const f = APP.querySelector(focusSel); if (f) f.focus({ preventScroll: true }); }
}
function saveSetup() { LS.set('live-setup', { topics: HS.topics, count: HS.count, seconds: HS.seconds }); }

async function createGame() {
  const btn = APP.querySelector('[data-act=create]');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }
  try {
    ME = await identity('host');
    await dropOldGames();
    const ids = pickQuestions(HS.topics, HS.count);
    const game = c => ({ hostUid: ME.uid, createdAt: SV, host: { settings: { topics: HS.topics.slice(), count: ids.length, seconds: HS.seconds }, questionIds: ids }, pub: { status: 'lobby', round: 1, qIndex: 0, total: ids.length } });
    let code = '';
    for (let t = 0; t < 6 && !code; t++) {
      const c = newCode();
      try { await db('PUT', `games/${c}`, game(c), true); code = c; }
      catch (e) { if (e.status !== 401) throw e; /* that code is taken: try another */ }
    }
    if (!code) throw new LiveErr(409, 'code');
    const mine = (LS.get('live-host-games') || []).filter(g => validCode(g.code));
    mine.push({ code, at: Date.now() });
    LS.set('live-host-games', mine.slice(-10));
    enterHost(code);
  } catch (e) {
    rSetup();
    toast(e.status === 0 ? 'Couldn’t connect. Check your internet connection and try again.' : 'Couldn’t create the game. Try again in a moment.', 6000);
  }
}
/* Delete this browser's own games that are more than 3 hours old. */
async function dropOldGames() {
  const list = LS.get('live-host-games') || [], keep = [];
  for (const g of list) {
    if (!validCode(g.code)) continue;
    if (Date.now() - (g.at || 0) < 3 * 3600 * 1000) { keep.push(g); continue; }
    try { await db('DELETE', `games/${g.code}`, undefined, true); } catch (e) { /* already gone or not ours */ }
  }
  LS.set('live-host-games', keep);
}

/* ---------------- host: running the game ---------------- */
function enterHost(code) {
  stopAll();
  ROLE = 'host'; CODE = code;
  saveSession(); LS.set('live-last-host', { code, at: Date.now() });
  document.body.classList.add('hosting');
  render('h-connect', `<div class="center"><h1>Game ${fmtCode(code)}</h1><p class="lede">Connecting…</p></div>`);
  SUB = listen(`games/${code}`, onHost, () => gameGone());
  syncClock(`games/${code}/seen/${ME.uid}`);
}
const hostSettings = () => (G && G.host && G.host.settings) || {};
const hostIds = () => (G && G.host && G.host.questionIds) || [];
const hostPlayers = () => playerList(G && G.pub, G && G.seen);
function onHost(t) {
  G = t;
  if (ROLE !== 'host') return;
  if (!t || !t.pub) return gameGone();
  hostSound();
  switch (t.pub.status) {
    case 'lobby': return hLobby();
    case 'question': return hQuestion();
    case 'reveal': return hReveal();
    case 'board': return hBoard();
    case 'final': return hFinal();
  }
}
function hLobby() {
  const key = 'h-lobby-' + (G.pub.round || 1);
  if (VK !== key) {
    stopTick();
    render(key, `
    <div class="topline"><h1>Join this game</h1><button class="link" data-act="end-game">End game</button></div>
    <div class="joinbox">
      <div>
        <p class="jhow">Go to <b>${esc(location.host || '1102prep.com')}/live</b> and enter</p>
        <p class="code"><span aria-hidden="true">${fmtCode(CODE)}</span><span class="sr">Game code ${spell(CODE)}</span></p>
        <div class="mini"><button class="btn ghost" data-act="copy-link">Copy join link</button></div>
      </div>
      <div class="qr" role="img" aria-label="QR code that opens the join page for this game">${QR.svg(joinUrl())}</div>
    </div>
    <div class="sec-h"><h2>Players</h2><span class="note" id="pcount" aria-live="polite"></span></div>
    <div class="plist" id="plist"></div>
    <div class="go sticky"><p id="gosum"></p><button class="btn" data-act="start-game" data-primary id="startbtn">Start game <kbd class="hk" aria-hidden="true">N</kbd></button></div>`);
    say(`Game created. The code is ${spell(CODE)}.`);
    H.chipsHtml = '';
  }
  const ps = hostPlayers(), list = $('#plist'), had = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.u : '';
  const html = ps.length ? ps.map(p => `<span class="pchip ${p.away ? 'away' : ''} ${H.chips.has(p.uid) ? '' : 'new'}">${avHtml(p.av, 'sm')}<span class="pn">${esc(p.name)}</span>${p.away ? '<small>away</small>' : ''}<button class="x" data-act="kick" data-u="${esc(p.uid)}" aria-label="Remove ${esc(p.name)}">${XICON}</button></span>`).join('') : '<p class="note">Waiting for players to join…</p>';
  if (H.chipsHtml && ps.some(p => !H.chips.has(p.uid))) snd('fx', 'join');
  if (html !== H.chipsHtml) {
    list.innerHTML = H.chipsHtml = html;
    if (had) { const b = list.querySelector(`[data-u="${CSS.escape(had)}"]`); if (b) b.focus(); }
  }
  ps.forEach(p => H.chips.add(p.uid));
  $('#pcount').textContent = ps.length ? plural(ps.length, 'player') : '';
  $('#gosum').textContent = `${plural(G.pub.total || 0, 'question')}, ${timeLabel(hostSettings().seconds)}.${ps.length ? '' : ' Start once someone has joined.'}`;
  $('#startbtn').disabled = H.busy || !ps.length;
}
function hQuestion() {
  const p = G.pub, c = p.current || {}, key = 'h-q-' + p.qKey;
  if (VK !== key) {
    H.allAt = 0; H.answered = 0;
    snd('fx', p.qIndex ? 'next' : 'start');
    render(key, `
    <div class="status"><span class="pill">Question ${p.qIndex + 1} of ${p.total}</span>${c.topic ? `<span class="pill">${esc(c.topic)}</span>` : ''}<span class="score"><span class="pill" id="acount"></span></span></div>
    <h1 class="sr">Question ${p.qIndex + 1}</h1>
    <div class="qcard big"><p id="qtext">${esc(c.text)}</p>${ringHtml(c)}</div>
    <ol class="tiles static" aria-label="Answer choices">${(c.options || []).map((o, i) => `<li class="tile t${i}">${shape(i)}<span class="tx"><span class="sr">${SHN[i]}: </span>${esc(o)}</span></li>`).join('')}</ol>
    <div class="acts"><button class="btn ghost" data-act="end-game">End game</button><button class="btn" data-act="close-q" data-primary>End question <kbd class="hk" aria-hidden="true">N</kbd></button></div>`);
    say(`Question ${p.qIndex + 1} of ${p.total}. ${c.text}`);
  }
  startTick(hostTick);
}
function hostTick() {
  if (ROLE !== 'host' || !G || !G.pub || G.pub.status !== 'question') return stopTick();
  const p = G.pub, c = p.current || {}, ans = (G.answers && G.answers[p.qKey]) || {}, ps = hostPlayers();
  const n = ps.filter(x => ans[x.uid]).length, waiting = ps.filter(x => !ans[x.uid] && !x.away).length;
  drawRing(c);
  hostSound();
  if (n > H.answered) snd('fx', 'lock');
  H.answered = n;
  const a = $('#acount'); if (a) a.textContent = `${n} of ${ps.length} answered`;
  if (H.closing || H.busy) return;
  if (c.endsAt && sNow() > c.endsAt + GRACE) return closeQuestion();
  if (n > 0 && waiting === 0) {
    if (!H.allAt) H.allAt = Date.now();
    else if (Date.now() - H.allAt > 900) closeQuestion();
  } else H.allAt = 0;
}
async function startQuestion(i) {
  if (H.busy || !G || !G.pub) return;
  H.busy = true;
  const btn = APP.querySelector('[data-act=start-game], [data-act=next]'), old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = i === 0 ? 'Starting…' : 'Loading…'; }
  try {
    const q = BANK.by[hostIds()[i]];
    if (!q) throw new LiveErr(404, 'question');
    const order = shuffle([0, 1, 2, 3]), secs = hostSettings().seconds || 0;
    const cur = { text: q.q, topic: BANK.tn[q.t] || '', options: order.map(o => q.o[o]), seconds: secs, startedAt: SV };
    if (secs) cur.endsAt = Math.round(sNow() + LAG + secs * 1000);
    await db('PATCH', `games/${CODE}/pub`, { status: 'question', qIndex: i, qKey: `r${G.pub.round || 1}q${i}`, current: cur, reveal: null }, true);
  } catch (e) {
    if (btn && document.contains(btn)) { btn.disabled = i === 0 ? !hostPlayers().length : false; btn.innerHTML = old; }
    toast(e.status === 404 ? 'That question is missing from the bank. Start a new game.' : 'Couldn’t start the question. Check your connection and try again.', 6000);
  } finally { H.busy = false; }
}
/* Close answers first, then score from what the database holds. */
async function closeQuestion() {
  if (H.closing || !G || !G.pub || G.pub.status !== 'question') return;
  H.closing = true;
  const btn = APP.querySelector('[data-act=close-q]'), old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Closing…'; }
  try {
    await db('PATCH', `games/${CODE}/pub`, { status: 'reveal' }, true);
    await finishReveal(G.pub.qKey);
  } catch (e) {
    if (btn && document.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
    toast('Couldn’t reach the game. Check your connection.', 6000);
  }
  finally { H.closing = false; }
}
async function finishReveal(qKey) {
  const pub = G.pub, c = pub.current || {};
  if (await db('GET', `games/${CODE}/pub/reveal/correct`) != null) return; /* already scored, e.g. in another tab */
  const ans = (await db('GET', `games/${CODE}/answers/${qKey}`)) || {};
  const q = BANK.by[hostIds()[pub.qIndex]];
  if (!q) throw new LiveErr(404, 'question');
  const correct = (c.options || []).indexOf(q.o[q.a]);
  const counts = [0, 0, 0, 0], up = {};
  const span = c.endsAt ? Math.max(1, c.endsAt - c.startedAt) : 0;
  Object.keys(pub.players || {}).forEach(uid => {
    const a = ans[uid], pl = pub.players[uid];
    let pts = 0;
    if (a && a.pos >= 0 && a.pos <= 3) {
      counts[a.pos]++;
      if (a.pos === correct) pts = span ? 500 + Math.round(500 * clamp((c.endsAt - a.at) / span, 0, 1)) : 1000;
    }
    up[`pub/players/${uid}/score`] = (pl.score || 0) + pts;
    up[`pub/players/${uid}/last`] = pts;
  });
  up['pub/reveal'] = { correct, counts, explanation: q.x || '', src: sourcesFor(q) };
  await db('PATCH', `games/${CODE}`, up, true);
}
function hReveal() {
  stopTick();
  const p = G.pub, c = p.current || {}, r = p.reveal;
  if (!r) {
    const key = 'h-rv-wait-' + p.qKey;
    if (VK !== key) render(key, '<div class="center"><h1>Time’s up</h1><p class="lede">Counting answers…</p></div>');
    if (!H.closing) { H.closing = true; finishReveal(p.qKey).catch(() => toast('Couldn’t reach the game. Check your connection.', 6000)).finally(() => { H.closing = false; }); }
    return;
  }
  const key = 'h-rv-' + p.qKey;
  if (VK === key) return;
  const counts = [0, 1, 2, 3].map(i => (r.counts && r.counts[i]) || 0), total = counts.reduce((a, b) => a + b, 0), max = Math.max(1, ...counts);
  const right = counts[r.correct] || 0;
  render(key, `
  <div class="status"><span class="pill">Question ${p.qIndex + 1} of ${p.total}</span><span class="pill">${right.toLocaleString()} of ${plural(total, 'answer')} correct</span></div>
  <h1 class="sr">Answer for question ${p.qIndex + 1}</h1>
  <div class="qcard"><p>${esc(c.text)}</p></div>
  <div class="chart" role="img" aria-label="Answers: ${counts.map((n, i) => `${SHN[i]} ${n}`).join(', ')}">
    <div class="cbars">${counts.map((n, i) => `<div class="cbar ${i === r.correct ? 'ok' : 'no'}" title="${SHN[i]}: ${plural(n, 'answer')}"><b>${n}</b><span class="cbar-track"><i class="t${i}" style="height:${Math.round(n / max * 100)}%"></i></span></div>`).join('')}</div>
    <div class="ckeys" aria-hidden="true">${counts.map((n, i) => `<span class="${i === r.correct ? 'ok' : ''}">${shape(i, 'c' + i)}${i === r.correct ? 'Correct' : ''}</span>`).join('')}</div>
  </div>
  <ol class="tiles static" aria-label="Answer choices with how many picked each">${(c.options || []).map((o, i) => `<li class="tile t${i} ${i === r.correct ? 'right' : 'out'}">${shape(i, i === r.correct ? '' : 'c' + i)}<span class="tx"><span class="sr">${i === r.correct ? 'Correct answer. ' : ''}${SHN[i]}: </span>${esc(o)}</span><span class="cnt"><span class="sr">picked by </span>${counts[i]}</span></li>`).join('')}</ol>
  ${r.explanation || srcList(r.src).length ? `<div class="fb"><div class="why r"><b>Why</b>${r.explanation ? `<p>${esc(r.explanation)}</p>` : ''}${srcHtml(r.src)}</div></div>` : ''}
  <div class="acts sticky"><button class="btn ghost" data-act="end-game">End game</button><button class="btn" data-act="show-board" data-primary>Leaderboard <kbd class="hk" aria-hidden="true">N</kbd></button></div>`);
  snd('fx', 'reveal', { delay: Math.max(0, 0.9 - Math.abs(Date.now() - H.bellAt) / 1000) }); /* lets the time's-up bells finish */
  say(`The answer is ${c.options[r.correct]}. ${plural(right, 'player')} got it right.`);
}
function hBoard() {
  stopTick();
  const p = G.pub, key = 'h-board-' + p.qKey;
  if (VK === key) return;
  const r = ranked(hostPlayers()), last = p.qIndex + 1 >= p.total;
  render(key, `
  <div class="topline"><h1>Leaderboard</h1><span class="note">After question ${p.qIndex + 1} of ${p.total}</span></div>
  ${r.length ? lbList(r.slice(0, 5), '', true) : '<p class="lede">No players.</p>'}
  ${r.length > 5 ? `<p class="note">${plural(r.length - 5, 'more player')} not shown.</p>` : ''}
  <div class="acts sticky"><button class="btn ghost" data-act="end-game">End game</button><button class="btn" data-act="${last ? 'final' : 'next'}" data-primary>${last ? 'Final results' : 'Next question'} <kbd class="hk" aria-hidden="true">N</kbd></button></div>`);
  snd('fx', 'board');
  if (r[0]) say(`${r[0].name} leads with ${plural(r[0].score, 'point')}.`);
}
function hFinal() {
  stopTick();
  const key = 'h-final-' + (G.pub.round || 1);
  if (VK === key) return;
  const r = ranked(hostPlayers());
  render(key, `
  <div class="topline"><h1>Final results</h1><span class="note">${plural(G.pub.total || 0, 'question')}</span></div>
  ${r.length ? podium(r) : '<p class="lede">No players.</p>'}
  ${r.length > 3 ? `<h2>Everyone</h2>${lbList(r)}` : ''}
  <div class="acts sticky"><button class="btn ghost" data-act="end-game">End game</button><button class="btn" data-act="again" data-primary>Play again with the same players</button></div>`);
  if (r[0]) { say(`Final results. ${r[0].name} wins with ${plural(r[0].score, 'point')}.`); snd('fx', 'podium'); setTimeout(() => burst($('.podium .p1 .blk')), 1080); }
}
async function setStatus(s) {
  if (H.busy) return;
  H.busy = true;
  const btn = APP.querySelector(`[data-act=${s === 'board' ? 'show-board' : 'final'}]`), old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try { await db('PATCH', `games/${CODE}/pub`, { status: s }, true); }
  catch (e) {
    if (btn && document.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
    toast('Couldn’t reach the game. Check your connection.', 6000);
  }
  finally { H.busy = false; }
}
async function playAgain() {
  if (H.busy) return;
  H.busy = true;
  const btn = APP.querySelector('[data-act=again]'), old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Starting new round…'; }
  try {
    const s = hostSettings(), n = Math.max(1, s.count || HS.count);
    const ids = pickQuestions(Array.isArray(s.topics) && s.topics.length ? s.topics : BANK.topics.map(t => t.k), n, new Set(hostIds()));
    const up = { 'pub/status': 'lobby', 'pub/round': (G.pub.round || 1) + 1, 'pub/qIndex': 0, 'pub/total': ids.length, 'pub/qKey': null, 'pub/current': null, 'pub/reveal': null, 'host/questionIds': ids, 'host/settings/count': ids.length, answers: null };
    Object.keys(G.pub.players || {}).forEach(uid => { up[`pub/players/${uid}/score`] = 0; up[`pub/players/${uid}/last`] = null; });
    await db('PATCH', `games/${CODE}`, up, true);
  } catch (e) {
    if (btn && document.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
    toast('Couldn’t start a new round. Check your connection.', 6000);
  }
  finally {
    H.busy = false;
    if (ROLE === 'host' && G && G.pub && G.pub.status === 'lobby') hLobby();
  }
}
async function endGame() {
  if (!await ask('End this game?', '<p>Everyone goes back to the start screen and the game is deleted. This can’t be undone.</p>', 'End game', 'Keep playing', true)) return;
  H.ending = true;
  try { await db('DELETE', `games/${CODE}`, undefined, true); }
  catch (e) { H.ending = false; return toast('Couldn’t end the game. Check your connection and try again.', 6000); }
  LS.del('live-last-host');
  showStart();
  toast('The game has ended.');
}
async function kick(uid) {
  const p = hostPlayers().find(x => x.uid === uid);
  if (!p) return;
  if (!await ask(`Remove ${esc(p.name)}?`, '<p>They leave this game and can’t rejoin it from the same device.</p>', 'Remove', 'Cancel', true)) return;
  const up = { [`pub/players/${uid}`]: null, [`banned/${uid}`]: true, [`seen/${uid}`]: null }, cl = (G && G.pub && G.pub.avatars) || {};
  Object.keys(cl).forEach(id => { if (cl[id] === uid) up[`pub/avatars/${id}`] = null; }); /* free their picture */
  try { await db('PATCH', `games/${CODE}`, up, true); }
  catch (e) { toast('Couldn’t remove that player. Check your connection.', 6000); }
}
async function copyLink() {
  try { await navigator.clipboard.writeText(joinUrl()); toast('Join link copied.'); }
  catch (e) { toast(joinUrl(), 8000); }
}
function gameGone() {
  if (H.ending) return;
  const wasHost = ROLE === 'host';
  LS.del(wasHost ? 'live-last-host' : 'live-last-player');
  leave();
  render('gone', `<div class="center"><div class="marks4" aria-hidden="true">${[0, 1, 2, 3].map(i => shape(i, 'c' + i)).join('')}</div><h1>${wasHost ? 'This game has ended' : 'The host ended the game'}</h1><p class="lede">Thanks for playing.</p>
  <div class="acts"><a class="btn ghost" href="/">Practice questions</a><button class="btn" data-act="start">${wasHost ? 'Host another game' : 'Join another game'}</button></div></div>`);
}

/* ---------------- player ---------------- */
function enterPlayer(code, name) {
  stopAll();
  ROLE = 'player'; CODE = code;
  saveSession(); LS.set('live-last-player', { code, name, at: Date.now() });
  snd('ready', 'correct', 'incorrect', 'flip');
  render('p-connect', `<div class="center"><h1>Joining ${fmtCode(code)}…</h1></div>`);
  SUB = listen(`games/${code}/pub`, onPub, () => gameGone());
  beat(); beatT = setInterval(beat, BEAT);
  syncClock(`games/${code}/seen/${ME.uid}`);
}
function beat() {
  if (ROLE !== 'player' || document.visibilityState !== 'visible') return;
  db('PUT', `games/${CODE}/seen/${ME.uid}`, SV, true).catch(() => { /* next beat will try again */ });
}
const myRow = () => (G && G.players && G.players[ME.uid]) || null;
function onPub(pub) {
  G = pub;
  if (ROLE !== 'player') return;
  if (!pub) return gameGone();
  if (!myRow()) return removed();
  if (P.picking && pub.status !== 'lobby') { P.picking = false; PK.mode = ''; }
  const k = pub.qKey;
  /* first sight of a question in this tab (for example after a reload): did I already answer it? */
  if (k && P.ans[k] === undefined && !P.checked[k] && pub.status !== 'lobby') {
    P.checked[k] = 'pending';
    db('GET', `games/${CODE}/answers/${k}/${ME.uid}`).then(a => {
      P.checked[k] = 'done';
      if (a && typeof a.pos === 'number' && P.ans[k] === undefined) { P.ans[k] = a.pos; P.sent[k] = true; }
      if (ROLE === 'player' && G && G.qKey === k && (G.status === 'reveal' || (a && typeof a.pos === 'number'))) { VK = ''; onPub(G); }
    }).catch(() => {
      P.checked[k] = 'done';
      if (ROLE === 'player' && G && G.qKey === k && G.status === 'reveal') { VK = ''; onPub(G); }
    });
  }
  if (OFF_RTT === Infinity && pub.current && pub.current.startedAt && pub.status === 'question') OFF = pub.current.startedAt + 150 - Date.now();
  switch (pub.status) {
    case 'lobby': return pLobby();
    case 'question': return pQuestion();
    case 'reveal': return pReveal();
    case 'board': return pBoard();
    case 'final': return pFinal();
  }
}
function pLobby() {
  stopTick();
  if (P.picking) { PK.pub = G; return pickPaint(); }
  const key = 'p-lobby-' + (G.round || 1), first = VK !== key, me = myRow();
  if (first) {
    P.ans = {}; P.sent = {}; P.checked = {}; P.streak = 0; P.rank = 0;
    render(key, `<div class="center"><div class="meav" id="meav"></div>
    <h1>You’re in, ${esc(me.name)}!</h1><p class="lede">Watch the host’s screen. The first question appears here when the game starts.</p>
    ${AVS.length ? '<div class="acts"><button class="btn ghost" data-act="change-av">Change picture</button></div>' : ''}<p class="note" id="pn"></p></div>`);
    if (P.said !== key) { P.said = key; snd('fx', 'join'); say(`You joined game ${spell(CODE)}. Waiting for the host to start.`); }
  }
  const m = $('#meav');
  if (m && m.dataset.av !== (me.av || '-')) {
    m.dataset.av = me.av || '-';
    m.innerHTML = `${avHtml(me.av, 'xl')}<span class="avname">${esc(avInfo(me.av).name)}</span>`;
  }
  $('#pn').textContent = `${plural(Object.keys(G.players || {}).length, 'player')} in game ${fmtCode(CODE)}`;
}
function pQuestion() {
  const p = G, c = p.current || {}, k = p.qKey, mine = P.ans[k], me = myRow();
  P.due = k; /* this question's correct or incorrect sound is still to come */
  const late = c.endsAt && sNow() > c.endsAt + GRACE;
  const state = mine !== undefined ? (P.sent[k] || mine === 'late' ? 'locked' : 'sending') : late ? 'over' : 'ask';
  const key = `p-q-${k}-${state}`;
  if (VK !== key) {
    const meBadge = me ? `<span class="mepill">${avHtml(me.av, 'sm')}<span>${esc(me.name)}</span></span>` : '';
    const head = `<div class="status"><span class="pill">Question ${p.qIndex + 1} of ${p.total}</span>${c.topic ? `<span class="pill">${esc(c.topic)}</span>` : ''}${meBadge}</div>`;
    if (state === 'ask') {
      if (P.heard !== k) { P.heard = k; snd('fx', p.qIndex ? 'next' : 'start'); }
      render(key, `${head}
      <h1 class="sr">Question ${p.qIndex + 1}</h1>
      <div class="qcard"><p id="qtext">${esc(c.text)}</p>${ringHtml(c)}</div>
      <div class="tiles" role="group" aria-labelledby="qtext" data-snd="off">${(c.options || []).map((o, i) => `<button class="tile t${i}" data-act="ans" data-p="${i}">${shape(i)}<span class="sr">${SHN[i]}, key ${i + 1}: </span><span class="tx">${esc(o)}</span><kbd aria-hidden="true">${i + 1}</kbd></button>`).join('')}</div>`);
      say(`Question ${p.qIndex + 1} of ${p.total}. ${c.text}`);
    } else {
      const pick = typeof mine === 'number' ? mine : -1;
      render(key, `${head}
      <div class="center"><h1>${pick >= 0 ? (state === 'sending' ? 'Sending your answer…' : 'Answer locked in') : mine === 'late' ? 'Too late for that one' : 'Time’s up'}</h1>
      ${pick >= 0 ? `<div class="locked t${pick}">${shape(pick)}<span>${esc((c.options || [])[pick])}</span></div><p class="lede">${state === 'sending' ? 'Keep this page open for a moment.' : 'Waiting for the others…'}</p>` : `<p class="lede">${mine === 'late' ? 'The question closed before your answer arrived.' : 'No answer this time.'} The answer appears when the host reveals it.</p>`}
      ${c.endsAt ? `<div class="stand">${ringHtml(c)}</div>` : ''}</div>`);
      if (pick >= 0 && state === 'locked') say('Answer locked in.');
    }
  }
  startTick(playerTick);
}
function playerTick() {
  if (ROLE !== 'player' || !G || G.status !== 'question') return stopTick();
  const c = G.current || {};
  drawRing(c);
  if (P.ans[G.qKey] === undefined && c.endsAt && sNow() > c.endsAt + GRACE && !VK.endsWith('-over')) pQuestion();
}
async function answer(pos) {
  if (ROLE !== 'player' || !G || G.status !== 'question' || !(pos >= 0 && pos <= 3)) return;
  const k = G.qKey, c = G.current || {};
  if (P.ans[k] !== undefined || (c.endsAt && sNow() > c.endsAt + GRACE)) return;
  P.ans[k] = pos; P.sent[k] = false;
  snd('fx', 'select');
  pQuestion();
  try {
    await db('PUT', `games/${CODE}/answers/${k}/${ME.uid}`, { pos, at: SV }, true);
    P.sent[k] = true; snd('fx', 'lock');
    if (G && G.qKey === k && G.status === 'question') { VK = ''; pQuestion(); }
  }
  catch (e) {
    if (e.status === 401) {
      /* either the question closed first, or an answer was already saved (for example from another tab) */
      let saved = null;
      try { saved = await db('GET', `games/${CODE}/answers/${k}/${ME.uid}`); } catch (e2) { /* ignore */ }
      P.ans[k] = saved && typeof saved.pos === 'number' ? saved.pos : 'late';
      P.sent[k] = true;
    } else {
      delete P.ans[k];
      toast('Your answer didn’t send. Check your connection and tap again.', 6000);
    }
    if (G && G.qKey === k && G.status === 'question') { VK = ''; pQuestion(); }
  }
}
function pReveal() {
  stopTick();
  const r = G.reveal, k = G.qKey, c = G.current || {}, me = myRow();
  if (!r || (P.ans[k] === undefined && P.checked[k] === 'pending')) {
    const key = 'p-rv-wait-' + k;
    if (VK !== key) render(key, `<div class="center">${me ? `<div class="meav">${avHtml(me.av, 'md')}<span class="avname">${esc(me.name)}</span></div>` : ''}<h1>Time’s up</h1><p class="lede">Checking answers…</p></div>`);
    return;
  }
  const mine = P.ans[k], gained = me.last || 0, ok = gained > 0;
  const key = `p-rv-${k}-${typeof mine === 'number' ? 'a' : mine || 'u'}`;
  if (VK === key) return;
  const rk = ranked(playerList(G)), meR = rk.find(x => x.uid === ME.uid) || { rank: rk.length };
  const head = ok ? 'Correct' : typeof mine === 'number' ? 'Not quite' : mine === 'late' ? 'Too late' : 'No answer';
  const meBadge = `<span class="mepill">${avHtml(me.av, 'sm')}<span>${esc(me.name)}</span></span>`;
  render(key, `
  <div class="res ${ok ? 'good' : 'bad'}"><h1>${head}</h1><div class="pts">${ok ? '+' + plural(gained, 'point') : 'No points this question'}</div></div>
  <div class="stand">${meBadge}<span class="pill">${ordinal(meR.rank)} of ${rk.length}</span><span class="pill">Score ${me.score.toLocaleString()}</span></div>
  <div class="fb"><div class="why r"><b>The answer</b><div class="opt">${shape(r.correct, 'c' + r.correct)}<span>${esc((c.options || [])[r.correct])}</span></div>${r.explanation ? `<p>${esc(r.explanation)}</p>` : ''}${srcHtml(r.src)}</div>
  ${typeof mine === 'number' && mine !== r.correct ? `<div class="why w"><b>Your answer</b><div class="opt">${shape(mine, 'c' + mine)}<span>${esc((c.options || [])[mine])}</span></div></div>` : ''}</div>`);
  say(`${head}. ${ok ? plural(gained, 'point') + '. ' : ''}You are ${ordinal(meR.rank)} of ${rk.length}. The answer is ${(c.options || [])[r.correct]}.`);
  if (ok) burst($('.res'));
  if (P.due === k) { P.due = ''; P.streak = ok ? P.streak + 1 : 0; snd('fx', ok ? 'correct' : 'incorrect'); if (P.streak === 3 || (P.streak && P.streak % 5 === 0)) snd('fx', 'streak', { delay: 0.16 }); } /* once, and not again if this screen is reloaded */
}
function pBoard() {
  stopTick();
  const key = 'p-board-' + G.qKey;
  if (VK === key) return;
  const rk = ranked(playerList(G)), meR = rk.find(x => x.uid === ME.uid) || { rank: rk.length };
  let rows = rk.slice(0, 5);
  if (!rows.some(x => x.uid === ME.uid) && meR.uid) rows = rows.concat([{ gap: true }, meR]);
  render(key, `
  <div class="topline"><h1>Leaderboard</h1><span class="note">After question ${G.qIndex + 1} of ${G.total}</span></div>
  <div class="stand"><span class="pill">You’re ${ordinal(meR.rank)} of ${rk.length}</span></div>
  ${lbList(rows, ME.uid, true)}
  <p class="note">Watch the host’s screen for the next question.</p>`);
  snd('fx', P.rank && meR.rank < P.rank ? 'board' : 'nav'); P.rank = meR.rank; /* a rising run when you moved up */
  say(`You are ${ordinal(meR.rank)} of ${rk.length}.`);
}
function pFinal() {
  stopTick();
  const key = 'p-final-' + (G.round || 1);
  if (VK === key) return;
  const rk = ranked(playerList(G)), meR = rk.find(x => x.uid === ME.uid) || { rank: rk.length, score: 0 };
  render(key, `
  <div class="center">${!rk.slice(0, 3).some(p => p.uid === ME.uid) ? `<div class="meav">${avHtml(meR.av, 'lg')}</div>` : ''}<h1>You finished ${ordinal(meR.rank)} of ${rk.length}</h1><p class="lede">${plural(meR.score, 'point')}</p></div>
  ${podium(rk, ME.uid)}
  <div class="center"><p class="lede">Keep studying the topics you missed in practice mode.</p>
  <div class="acts"><a class="btn ghost" href="/">Practice questions</a></div>
  <p class="note">Stay on this page if your host is starting another round.</p></div>`);
  say(`Final results. You finished ${ordinal(meR.rank)} of ${rk.length} with ${plural(meR.score, 'point')}.`);
  if (meR.rank === 1) burst($('.podium .p1 .blk'));
  snd('fx', meR.rank <= 3 ? 'results' : 'done');
}
function removed() {
  LS.del('live-last-player');
  leave();
  render('removed', `<div class="center"><h1>You’ve left this game</h1><p class="lede">The host removed you from the game.</p>
  <div class="acts"><a class="btn ghost" href="/">Practice questions</a><button class="btn" data-act="start">Join another game</button></div></div>`);
}

/* ---------------- modal and confetti (as on the main page) ---------------- */
let modalDone = null, lastFocus = null;
/* While a dialog is open, the page behind it is inert, and Tab and Shift+Tab go round the dialog's own controls. */
function behind(on) { document.querySelectorAll('body > header, body > main, body > footer').forEach(el => { el.inert = on; }); }
function trapTab(e) {
  const box = $('#mbox'), f = [...box.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(x => x.getClientRects().length);
  if (!f.length) { e.preventDefault(); return; }
  const a = document.activeElement, first = f[0], last = f[f.length - 1];
  if (e.shiftKey ? (a === first || !box.contains(a)) : (a === last || !box.contains(a))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}
function openModal(html) {
  lastFocus = document.activeElement; snd('fx', 'open');
  $('#mbox').innerHTML = html; $('#modal').classList.add('on');
  behind(true); /* the page behind the dialog can't be reached while it is open */
}
function closeModal(v) {
  if (!v) snd('fx', 'close');
  $('#modal').classList.remove('on'); behind(false); $('#mbox').innerHTML = '';
  const d = modalDone; modalDone = null; if (d) d(v);
  if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
}
function ask(title, body, okTxt, noTxt, danger) {
  return new Promise(res => {
    if (modalDone) { const d = modalDone; modalDone = null; d(false); }
    openModal(`<h2 id="mt">${title}</h2>${body}<div class="acts"><button class="btn ghost" data-act="modal-no">${noTxt}</button><button class="btn ${danger ? 'danger' : ''}" data-act="modal-yes">${okTxt}</button></div>`);
    modalDone = res;
    const n = $('#mbox [data-act=modal-no]'); if (n) n.focus();
  });
}
function burst(el) {
  if (!el || reduced()) return;
  const r = el.getBoundingClientRect(), fx = $('#fx');
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  let h = '';
  for (let i = 0; i < 30; i++) {
    const a = Math.random() * Math.PI * 2, d = 80 + Math.random() * 160;
    h += `<i class="pc p${i % 4}" style="left:${x}px;top:${y}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d - 40}px;--r:${Math.random() * 540 - 270}deg"></i>`;
  }
  fx.innerHTML = h;
  setTimeout(() => { fx.innerHTML = ''; }, 1000);
}

/* ---------------- QR code: byte mode, error correction level M, versions 1-10 ---------------- */
/* QR-START */
const QR = (() => {
  const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; /* error correction codewords per block, level M */
  const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];        /* blocks, level M */
  const rawModules = v => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
  const dataCodewords = v => Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v];
  const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; };
  const bit = (x, i) => ((x >>> i) & 1) !== 0;
  function divisor(deg) {
    const r = new Array(deg).fill(0); r[deg - 1] = 1;
    let root = 1;
    for (let i = 0; i < deg; i++) {
      for (let j = 0; j < deg; j++) { r[j] = mul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; }
      root = mul(root, 2);
    }
    return r;
  }
  function remainder(data, div) {
    const r = new Array(div.length).fill(0);
    for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, f); }); }
    return r;
  }
  function codewords(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let v = 1;
    while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(v) * 8) v++;
    if (v > 10) throw new Error('QR text too long');
    const bits = [], put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    const cap = dataCodewords(v) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
    const nb = BLOCKS[v], el = ECC[v], raw = Math.floor(rawModules(v) / 8);
    const nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = divisor(el), blocks = [];
    for (let i = 0, k = 0; i < nb; i++) {
      const dat = data.slice(k, k + shortLen - el + (i < nShort ? 0 : 1));
      k += dat.length;
      const ecc = remainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const out = [];
    for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - el || j >= nShort) out.push(b[i]); });
    return { v, out };
  }
  function matrix(text) {
    const { v, out } = codewords(text), n = v * 4 + 17;
    const m = [], fn = [];
    for (let y = 0; y < n; y++) { m.push(new Array(n).fill(false)); fn.push(new Array(n).fill(false)); }
    const set = (x, y, d) => { m[y][x] = d; fn[y][x] = true; };
    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
        if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
      }
    };
    finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
    const al = [];
    if (v > 1) {
      const na = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2;
      al.push(6);
      for (let pos = n - 7; al.length < na; pos -= step) al.splice(1, 0, pos);
    }
    al.forEach((a, i) => al.forEach((b, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const format = mask => {
      const data = (0 << 3) | mask; /* level M = 0 */
      let rem = data;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const b = ((data << 10) | rem) ^ 0x5412;
      for (let i = 0; i <= 5; i++) set(8, i, bit(b, i));
      set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
      for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(b, i));
      for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(b, i));
      set(8, n - 8, true);
    };
    format(0);
    if (v >= 7) {
      let rem = v;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      const b = (v << 12) | rem;
      for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, c = Math.floor(i / 3); set(a, c, bit(b, i)); set(c, a, bit(b, i)); }
    }
    let k = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
        if (!fn[y][x] && k < out.length * 8) { m[y][x] = bit(out[k >>> 3], 7 - (k & 7)); k++; }
      }
    }
    const masks = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
      (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
    ];
    const apply = mk => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fn[y][x] && masks[mk](x, y)) m[y][x] = !m[y][x]; };
    const penalty = () => {
      let p = 0, dark = 0;
      const lines = [];
      for (let y = 0; y < n; y++) { lines.push(m[y]); lines.push(m.map(r => r[y])); }
      lines.forEach(line => {
        let run = 1;
        for (let i = 1; i <= n; i++) {
          if (i < n && line[i] === line[i - 1]) run++;
          else { if (run >= 5) p += run - 2; run = 1; }
        }
        const s = '0000' + line.map(d => (d ? 1 : 0)).join('') + '0000';
        for (let i = s.indexOf('1011101'); i >= 0; i = s.indexOf('1011101', i + 1)) {
          if (s.slice(i - 4, i) === '0000' || s.slice(i + 7, i + 11) === '0000') p += 40;
        }
      });
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (m[y][x]) dark++;
        if (x < n - 1 && y < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
      }
      return p + (Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1) * 10;
    };
    let best = 0, bestP = Infinity;
    for (let mk = 0; mk < 8; mk++) { apply(mk); format(mk); const pen = penalty(); if (pen < bestP) { bestP = pen; best = mk; } apply(mk); }
    apply(best); format(best);
    return m;
  }
  function svg(text) {
    const m = matrix(text), n = m.length, q = 4;
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
    return `<svg viewBox="0 0 ${n + q * 2} ${n + q * 2}" shape-rendering="crispEdges" aria-hidden="true"><rect width="${n + q * 2}" height="${n + q * 2}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  return { matrix, svg };
})();
/* QR-END */

/* ---------------- events ---------------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  switch (act) {
    case 'start': return showStart();
    case 'host-setup': return hostSetup();
    case 'rejoin': return rejoin(b.dataset.role);
    case 'topic': {
      const k = b.dataset.k;
      HS.topics = HS.topics.includes(k) ? HS.topics.filter(x => x !== k) : HS.topics.concat(k);
      saveSetup(); return rSetup(`[data-act=topic][data-k="${k}"]`);
    }
    case 'topics-all': HS.topics = BANK.topics.map(t => t.k); saveSetup(); return rSetup('[data-act=topics-all]');
    case 'topics-none': HS.topics = []; saveSetup(); return rSetup('[data-act=topics-none]');
    case 'set': HS[b.dataset.k] = +b.dataset.v; saveSetup(); return rSetup(`[data-act=set][data-k="${b.dataset.k}"][data-v="${b.dataset.v}"]`);
    case 'create': return createGame();
    case 'start-game': return startQuestion(0);
    case 'close-q': return closeQuestion();
    case 'show-board': return setStatus('board');
    case 'next': return startQuestion(((G && G.pub && G.pub.qIndex) || 0) + 1);
    case 'final': return setStatus('final');
    case 'again': return playAgain();
    case 'end-game': return endGame();
    case 'kick': return kick(b.dataset.u);
    case 'copy-link': return copyLink();
    case 'ans': return answer(+b.dataset.p);
    case 'pick': if (b.getAttribute('aria-disabled') !== 'true') { pickSelect(b.dataset.av); b.focus(); } return;
    case 'pick-random': return pickRandom();
    case 'pick-join': return pickJoin();
    case 'pick-back': return pickFail('');
    case 'pick-save': return pickSave();
    case 'pick-cancel': return pickClose();
    case 'change-av': return pickChange();
    case 'modal-yes': return closeModal(true);
    case 'modal-no': return closeModal(false);
  }
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(false); });
document.addEventListener('submit', e => { if (e.target.id === 'joinf') { e.preventDefault(); doJoin(); } });
document.addEventListener('input', e => {
  if (e.target.id === 'jcode') {
    const v = normCode(e.target.value).slice(0, 6);
    if (v !== e.target.value) e.target.value = v;
  }
});
document.addEventListener('keydown', e => {
  const opt = e.target && e.target.closest && e.target.closest('.avopt');
  if (opt && !e.metaKey && !e.ctrlKey && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) { e.preventDefault(); return pickMove(opt, e.key); }
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if ($('#modal').classList.contains('on')) { if (e.key === 'Escape') closeModal(false); else if (e.key === 'Tab') trapTab(e); return; }
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const k = e.key.toLowerCase();
  if (ROLE === 'player' && G && G.status === 'question' && '1234'.includes(k) && k.length === 1) { e.preventDefault(); answer(+k - 1); }
  else if (ROLE === 'host' && k === 'n') {
    const btn = APP.querySelector('[data-primary]');
    if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (SUB) SUB.wake();
  if (PK.sub) PK.sub.wake();
  beat();
});
window.addEventListener('online', () => { if (SUB) SUB.wake(); if (PK.sub) PK.sub.wake(); });

/* ---------------- error reports ---------------- */
/* /report.js drafts the email; this adds the question on screen (its answer too, once the host has revealed it) */
window.reportAbout = () => {
  const p = ROLE === 'host' ? G && G.pub : ROLE === 'player' ? G : null;
  if (!p || !p.current || !['question', 'reveal', 'board'].includes(p.status)) return null;
  const c = p.current, o = Object.values(c.options || {}), id = ROLE === 'host' ? hostIds()[p.qIndex] : '', mine = ROLE === 'player' ? P.ans[p.qKey] : null;
  const lines = [...(id ? ['Question ID: ' + id] : []), 'Topic: ' + (c.topic || ''), '', 'Question: ' + c.text, '', ...o.map((t, i) => `${i + 1}. ${t}`)];
  if (p.status !== 'question' && p.reveal) lines.push('', 'Marked correct: ' + o[p.reveal.correct]);
  if (typeof mine === 'number') lines.push('My answer: ' + o[mine]);
  return { what: id ? 'question ' + id : 'live game question', lines };
};

/* ---------------- boot ---------------- */
$('#marks').innerHTML = [0, 1, 2, 3].map(i => shape(i, 'c' + i)).join('');
snd('ready'); /* the first click or tap on this page turns sound on */
const sess = SS.get('live-session');
if (sess && (sess.role === 'host' || sess.role === 'player') && validCode(sess.code)) {
  render('resume', `<div class="center"><h1>Reconnecting to ${fmtCode(sess.code)}…</h1></div>`);
  resume(sess.role, sess.code);
} else showStart();
})();
