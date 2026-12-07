/* 1102prep.com sound: the one place that plays audio, and the mute button in every page's header.
   Web Audio API, no libraries. Which file each sound plays, its volume and whether it loops: /audio/sounds.js.

   - A sound whose file is missing is skipped quietly, so the site works with no sound files at all. Cloudflare Pages
     answers a missing file with the home page, so a download that turns out to be a web page stops at its first bytes.
   - Nothing is downloaded until a page asks for a sound, and the audio engine starts only on a page that uses sound,
     once the visitor has clicked, tapped or pressed a key (browsers block sound before that).
   - Sound effects are decoded ahead of time so they play at once. Music is loaded only where a page asks for it.
   - One music track at a time: a new track starts only after the old one has faded out.
   - Mute sets the volume to zero on this device only, at once. Tracks keep running silently, so unmuting picks up in
     time with the game. The setting is kept in this browser (localStorage) and shared by all pages and tabs.

   window.Sound:
     load(name, ...)            download (and decode) sounds ahead of time
     play(name, {delay})        play a sound effect now, or `delay` seconds from now
     once(key, name, {delay})   play it only the first time `key` is seen in this browser, even after a reload
     music(name, {offset, id})  play this music track; asking again for the same track (and id) does nothing.
                                offset: seconds into the track, or a function returning them when it starts
                                (negative: start that many seconds from now). id: a new id restarts the track
     music(null, {fade})        fade the music out over `fade` seconds (default 0.4)
     duration(name)             length in seconds of a loaded sound, or 0
     muted(), setMuted(on)                                                                                              */
(() => {
'use strict';
const CFG = window.SOUNDS && typeof window.SOUNDS === 'object' ? window.SOUNDS : {};
const DIR = '/audio/';
const MUTE_KEY = 'sound-muted', ONCE_KEY = 'sound-once';
const FADE = 0.4;        /* seconds to fade music out on a screen change */
const STALE = 1.5;       /* a sound effect that couldn't start within this many seconds of its moment is dropped */
const AC = window.AudioContext || window.webkitAudioContext;

let ctx = null, master = null, inUse = false;
const bytes = new Map();   /* name -> Promise of the file's bytes, or null if it is missing or isn't audio */
const bufs = new Map();    /* name -> Promise of the decoded AudioBuffer, or null */
const ready = new Map();   /* name -> decoded AudioBuffer */
let want = null;           /* the music track asked for: { name, id, offset, ended } */
let cur = null;            /* the music track playing: { w (its request), src, g } */
let quietAt = 0;           /* audio-clock time when the last faded track is silent */
let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage blocked: start unmuted */ }

const vol = c => { const v = +c.volume; return v >= 0 ? Math.min(v, 1) : 1; };
const fileUrl = name => { const c = CFG[name]; return c && typeof c.file === 'string' && c.file ? DIR + c.file.replace(/^\/+/, '') : ''; };
/* the first bytes of a page (HTML, JSON, XML) rather than a sound file */
function notAudio(u8) {
  for (let i = 0; i < u8.length && i < 64; i++) {
    const b = u8[i];
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0xef || b === 0xbb || b === 0xbf) continue;
    return b === 0x3c || b === 0x7b; /* < or { */
  }
  return false;
}
/* Download a sound file once. Never rejects: resolves to null if the file is missing or isn't audio. */
function fetchBytes(name) {
  if (bytes.has(name)) return bytes.get(name);
  const url = fileUrl(name);
  const p = !url || !window.fetch ? Promise.resolve(null) : (async () => {
    const stop = window.AbortController ? new AbortController() : null;
    try {
      const r = await fetch(url, stop ? { signal: stop.signal } : {});
      const type = (r.headers.get('content-type') || '').toLowerCase();
      if (!r.ok || /^text\/|html|json|xml/.test(type)) { if (stop) stop.abort(); return null; }
      if (!r.body || !r.body.getReader) {
        const all = await r.arrayBuffer();
        return notAudio(new Uint8Array(all, 0, Math.min(64, all.byteLength))) ? null : all;
      }
      const rd = r.body.getReader(), parts = [];
      let n = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        if (!n && value.length && notAudio(value)) { if (stop) stop.abort(); else rd.cancel().catch(() => {}); return null; }
        parts.push(value); n += value.length;
      }
      if (!n) return null;
      const out = new Uint8Array(n);
      let o = 0;
      parts.forEach(x => { out.set(x, o); o += x.length; });
      return out.buffer;
    } catch (e) { return null; }
  })();
  bytes.set(name, p);
  return p;
}
function decodeBytes(b) {
  return new Promise(res => {
    try {
      const p = ctx.decodeAudioData(b, res, () => res(null));
      if (p && p.catch) p.catch(() => res(null));
    } catch (e) { res(null); }
  });
}
/* The decoded sound. Before the audio engine exists this only downloads it; start() decodes it later. */
function getBuffer(name) {
  fetchBytes(name);
  if (!ctx) return Promise.resolve(null);
  if (!bufs.has(name)) {
    bufs.set(name, fetchBytes(name).then(b => (b ? decodeBytes(b) : null)).then(ab => {
      if (ab) ready.set(name, ab);
      return ab;
    }));
  }
  return bufs.get(name);
}

/* ---------------- the audio engine ---------------- */
function start() {
  if (!AC || !inUse) return;
  if (!ctx) {
    try { ctx = new AC(); } catch (e) { ctx = null; return; }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    const onState = () => { if (ctx.state === 'running') syncMusic(); };
    if (ctx.addEventListener) ctx.addEventListener('statechange', onState); else ctx.onstatechange = onState;
    bytes.forEach((p, name) => { getBuffer(name).then(syncMusic); });
  }
  if (ctx.state !== 'running') {
    try { const r = ctx.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* not allowed yet: the next click tries again */ }
  }
  syncMusic();
}
/* Browsers allow sound after the visitor's first click, tap or key press (and some only inside one) */
let primed = false;
function onGesture() {
  if (!inUse || (ctx && ctx.state === 'running' && primed)) return;
  start();
  if (ctx && !primed) {
    primed = true;
    try { const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0); } catch (e) { /* older Safari only */ }
  }
}
['pointerdown', 'touchend', 'keydown', 'click'].forEach(t => addEventListener(t, onGesture, { capture: true, passive: true }));
/* the first call from a page that uses sound */
function use() {
  if (inUse) return;
  inUse = true;
  const ua = navigator.userActivation;
  if (ua && ua.hasBeenActive) start(); /* already clicked on this page: no need to wait for another click */
}

/* ---------------- sound effects ---------------- */
function play(name, opts) {
  const c = CFG[name];
  if (!c) return;
  use();
  const t0 = performance.now(), delay = Math.max(0, (opts && +opts.delay) || 0);
  const go = b => {
    if (!b || !ctx || ctx.state !== 'running') return;
    const late = (performance.now() - t0) / 1000;
    if (late > STALE) return;
    try {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = b;
      g.gain.value = vol(c);
      src.connect(g); g.connect(master);
      src.start(ctx.currentTime + Math.max(0, delay - late));
    } catch (e) { /* ignore */ }
  };
  const b = ready.get(name);
  if (b) go(b); else getBuffer(name).then(go);
}
/* events already sounded, kept in this browser so a reload or a second tab doesn't sound them again */
const fired = new Set();
try { (JSON.parse(localStorage.getItem(ONCE_KEY)) || []).forEach(k => fired.add(k)); } catch (e) { /* none yet */ }
function once(key, name, opts) {
  key = String(key);
  try { (JSON.parse(localStorage.getItem(ONCE_KEY)) || []).forEach(k => fired.add(k)); } catch (e) { /* this page's list */ }
  if (fired.has(key)) return false;
  fired.add(key);
  try { localStorage.setItem(ONCE_KEY, JSON.stringify([...fired].slice(-300))); } catch (e) { /* this page only */ }
  play(name, opts);
  return true;
}

/* ---------------- music ---------------- */
function music(name, opts) {
  if (name && !CFG[name]) name = null;
  if (!name) {
    want = null;
    stopMusic(opts && opts.fade >= 0 ? +opts.fade : FADE);
    return;
  }
  const id = opts && opts.id != null ? String(opts.id) : '';
  if (want && want.name === name && want.id === id) return;
  use();
  want = { name, id, offset: opts && opts.offset, ended: false };
  stopMusic(FADE);
  getBuffer(name).then(syncMusic);
  syncMusic();
}
function syncMusic() {
  if (!ctx || ctx.state !== 'running' || !want || want.ended || (cur && cur.w === want)) return;
  const b = ready.get(want.name), c = CFG[want.name];
  if (!b || !c) return; /* still loading (or missing): getBuffer's promise calls back here */
  let off = typeof want.offset === 'function' ? +want.offset() : +want.offset || 0;
  if (!isFinite(off)) off = 0;
  const wait = off < 0 ? -off : 0;
  off = Math.max(0, off);
  if (c.loop) off %= b.duration;
  else if (off >= b.duration) { want.ended = true; return; }
  try {
    const src = ctx.createBufferSource(), g = ctx.createGain(), w = want;
    src.buffer = b;
    src.loop = !!c.loop;
    g.gain.value = vol(c);
    src.connect(g); g.connect(master);
    src.start(Math.max(ctx.currentTime + wait, quietAt), off);
    cur = { w, src, g };
    src.onended = () => { if (cur && cur.src === src) { cur = null; if (want === w) w.ended = true; } };
  } catch (e) { cur = null; }
}
function stopMusic(fade) {
  if (!cur) return;
  const { src, g } = cur;
  cur = null;
  try {
    const t = ctx.currentTime, d = Math.max(0.02, fade);
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0, t + d);
    src.stop(t + d + 0.02);
    quietAt = Math.max(quietAt, t + d + 0.03);
  } catch (e) { try { src.stop(); } catch (e2) { /* already stopped */ } }
}
/* leaving the page stops the music at once */
addEventListener('pagehide', () => { want = null; stopMusic(0); });

/* ---------------- mute ---------------- */
function applyMute() {
  if (master) {
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(muted ? 0 : 1, t + 0.015);
  }
  document.querySelectorAll('.snd').forEach(b => b.setAttribute('aria-pressed', String(muted)));
}
function setMuted(on) {
  muted = !!on;
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* this page only */ }
  applyMute();
}
/* the speaker button in the header */
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('.snd');
  if (b) setMuted(!muted);
});
/* muting in one tab mutes the site's other open tabs too */
addEventListener('storage', e => {
  if (e.key === MUTE_KEY) { muted = e.newValue === '1'; applyMute(); }
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyMute); else applyMute();

window.Sound = Object.freeze({
  load: (...names) => { names.forEach(n => { if (CFG[n]) { use(); getBuffer(n); } }); },
  play, once, music,
  duration: name => { const b = ready.get(name); return b ? b.duration : 0; },
  muted: () => muted,
  setMuted
});
})();
