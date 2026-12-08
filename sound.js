/* 1102prep.com sound: the music and sound effects, and the mute button and volume slider in the header.
   Both pages (index.html and live.html) load this file. A page says what should be heard through window.SiteSound;
   this file does the rest, and stays silent when sound is muted, a file is missing, or the browser isn't allowing
   sound yet (browsers play nothing until the visitor has clicked, tapped or typed on the page).

   The files are in /audio. They are downloaded and played with the Web Audio API instead of <audio> tags because:
   - the security policy in _headers already allows it (connect-src 'self')
   - the volume slider then works on iPhones and iPads, which ignore the volume of an <audio> tag
   - a countdown can start partway through, so it lines up with the question's clock */
(() => {
'use strict';

/* Each sound's file in /audio, and how loud it plays next to the others (0 to 1).
   To change a sound, replace its file and keep the name. A file that isn't there is skipped. */
const SOUNDS = {
  correct: ['correct.mp3', 0.9],
  incorrect: ['incorrect.mp3', 0.9],
  timesup: ['times-up.mp3', 0.9],
  flip: ['flip.mp3', 0.8],
  count20: ['countdown-20.mp3', 0.75],
  count30: ['countdown-30.mp3', 0.75],
  count60: ['countdown-60.mp3', 0.75],
  lobby: ['lobby.mp3', 0.7],
  theme: ['in-game-lobby.mp3', 0.6]
};
const LEN = { count20: 20, count30: 30, count60: 60 }; /* seconds into each countdown when time runs out */
const countFor = secs => (secs <= 20 ? 'count20' : secs <= 30 ? 'count30' : 'count60'); /* 45 seconds uses the last 45 of the 60-second countdown */
const KEY = 'site-sound'; /* the volume and mute settings, saved in this browser for the whole site */

const AC = window.AudioContext || window.webkitAudioContext;
const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
let ctx = null, out = null;   /* the audio system, and the volume control that every sound goes through */
let armed = false;            /* this page uses sound, so the next click, tap or key press may start the audio system */
let want = null, now = null;  /* the music that should be playing, and the music that is */
const files = {};             /* downloaded sounds */
const spot = {};              /* where each piece of background music left off */

/* ---------------- settings ---------------- */
const pref = { v: 70, m: false }; /* volume (1 to 100) and muted */
function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {};
    if (Number.isFinite(s.v) && s.v >= 1 && s.v <= 100) pref.v = s.v;
    pref.m = s.m === true;
  } catch (e) { /* storage blocked, or nothing saved: keep the defaults */ }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* storage blocked: the setting lasts until the page closes */ } }
const level = () => (pref.m ? 0 : Math.pow(pref.v / 100, 2)); /* squared, so loudness follows the slider evenly */
const audible = () => !!ctx && ctx.state === 'running' && level() > 0;

/* ---------------- audio system ---------------- */
/* Start it, or restart it after a phone call or a locked screen. Does nothing while sound is muted. */
function unlock() {
  const ua = navigator.userActivation;
  if (!armed || !AC || !Decoder || !level() || (ctx && ctx.state === 'running') || (!ctx && ua && !ua.hasBeenActive)) return;
  if (!ctx) {
    try { ctx = new AC(); } catch (e) { return; }
    out = ctx.createGain();
    out.gain.value = level();
    out.connect(ctx.destination);
    ctx.onstatechange = () => {
      if (ctx.state !== 'running') return;
      if (now && now.w.left) { stop(now); now = null; } /* an interrupted countdown picks up where the clock is now */
      sync();
    };
  }
  ctx.resume().then(sync, () => { /* not allowed yet: the next click or key press tries again */ });
}
function arm() { armed = true; unlock(); }
['click', 'keydown', 'pointerup', 'touchend'].forEach(t => window.addEventListener(t, unlock, { capture: true, passive: true }));

/* Download a sound once. Gives null if it can't be played, for example when the file isn't there. */
function get(name) {
  if (!files[name]) {
    files[name] = fetch('/audio/' + SOUNDS[name][0]).then(r => {
      /* some hosts answer a missing file with a web page */
      if (!r.ok || !/^audio\//.test(r.headers.get('Content-Type') || '')) { if (r.body) r.body.cancel(); throw new Error('missing'); }
      return r.arrayBuffer();
    }).then(a => new Decoder(1, 1, 44100).decodeAudioData(a)).catch(e => {
      if (e instanceof TypeError) delete files[name]; /* no connection: try again next time */
      return null;
    });
  }
  return files[name];
}

/* ---------------- music ---------------- */
/* Make what is playing match what should be. Safe to call at any time. */
function sync() {
  if (now && now.w !== want) { stop(now); now = null; }
  const w = want, idle = () => w !== want || now || !audible() || (w.front && document.hidden);
  if (!w || idle()) return;
  get(w.name).then(buf => {
    if (idle()) return;
    if (buf) now = play(w, buf);
    else if (w.or) { want = w.or; sync(); }
  });
}
function play(w, buf) {
  const t = ctx.currentTime + 0.02, src = ctx.createBufferSource(), fadeIn = ctx.createGain(), fadeOut = ctx.createGain(), loud = SOUNDS[w.name][1];
  src.buffer = buf;
  src.connect(fadeIn); fadeIn.connect(fadeOut); fadeOut.connect(out);
  if (w.left) { /* a countdown: placed so it reaches its end as the clock does */
    const pos = LEN[w.name] - w.left();
    if (pos >= buf.duration) return { w };
    fadeIn.gain.value = loud;
    src.start(pos < 0 ? t - pos : t, Math.max(0, pos));
    return { w, src, fadeOut };
  }
  /* background music: loops, and carries on from where it left off last time */
  const at = t + Math.max(0, (w.from - performance.now()) / 1000), from = (spot[w.name] || 0) % buf.duration;
  fadeIn.gain.setValueAtTime(0, at);
  fadeIn.gain.linearRampToValueAtTime(loud, at + 1.5);
  src.loop = true;
  src.start(at, from);
  return { w, src, fadeOut, zero: at - from, len: buf.duration };
}
function stop(n) {
  if (!n.src) return;
  const t = ctx.currentTime;
  if (n.len) spot[n.w.name] = Math.max(0, t - n.zero) % n.len;
  if (n.w.name === 'lobby') delete files.lobby; /* minutes of music: don't keep it in memory through the game */
  n.fadeOut.gain.setValueAtTime(1, t);
  n.fadeOut.gain.linearRampToValueAtTime(0, t + 0.3);
  n.src.stop(t + 0.32);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (now && now.w.front) { stop(now); now = null; } return; }
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => { /* the next click or key press tries again */ });
  sync();
});

/* ---------------- what pages can ask for ---------------- */
window.SiteSound = {
  /* This screen uses sound: get these files ready. A number stands for the countdown for that many seconds. */
  ready(...names) { arm(); if (level()) names.forEach(n => { if (n) get(typeof n === 'number' ? countFor(n) : n); }); },
  /* Play a sound effect once. Skipped if it can't start within a second and a half. */
  fx(name) {
    arm();
    if (!audible()) return;
    const asked = performance.now();
    get(name).then(buf => {
      if (!buf || !audible() || performance.now() - asked > 1500) return;
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buf; g.gain.value = SOUNDS[name][1];
      src.connect(g); g.connect(out);
      src.start();
    });
  },
  /* Loop background music, starting after `wait` seconds. Does nothing if it is already on. */
  music(name, wait) {
    arm();
    if (want && want.name === name && !want.left) return;
    want = { name, from: performance.now() + (wait || 0) * 1000 };
    sync();
  },
  /* Play a question's countdown. `secsLeft` is a function that gives the seconds left on the clock.
     With `front`, it is heard only while the page is in view. */
  countdown(secs, secsLeft, front) {
    arm();
    const w = name => ({ name, left: secsLeft, front: !!front });
    want = w(countFor(secs));
    if (secs > 30) want.or = w('count30'); /* no 60-second file: the 30-second one, for the last 30 seconds */
    sync();
  },
  /* Stop the music or countdown. */
  quiet() { want = null; sync(); }
};

/* ---------------- mute button and volume slider ---------------- */
read();
const box = document.getElementById('snd');
if (box) {
  const mute = box.querySelector('button'), vol = box.querySelector('input');
  let held = pref.v, shut = 0;
  const paint = () => {
    const v = pref.m ? 0 : pref.v, label = pref.m ? 'Unmute sound' : 'Mute sound';
    box.classList.toggle('muted', pref.m);
    mute.setAttribute('aria-label', label); mute.title = label;
    if (+vol.value !== v) vol.value = v;
    vol.style.setProperty('--v', v + '%');
    vol.setAttribute('aria-valuetext', pref.m ? 'Muted' : v + '%');
  };
  const changed = () => {
    paint();
    unlock();
    if (out) out.gain.setTargetAtTime(level(), ctx.currentTime, 0.02);
    sync();
  };
  /* on narrow screens the slider drops down from the button for a few seconds */
  const peek = () => { box.classList.add('open'); clearTimeout(shut); shut = setTimeout(() => box.classList.remove('open'), 4000); };

  mute.addEventListener('click', e => {
    pref.m = !pref.m;
    save(); changed(); peek();
    if (e.detail) mute.blur(); /* after a click or tap, keys go back to the page (for example, Space to flip a flashcard) */
  });
  let drag = false;
  const hold = () => { held = pref.v; };
  vol.addEventListener('focus', hold);
  vol.addEventListener('pointerdown', () => { hold(); drag = true; });
  ['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, () => { if (drag) { drag = false; vol.blur(); } }));
  vol.addEventListener('input', () => {
    const v = +vol.value;
    pref.m = v === 0;
    pref.v = v || held; /* slid down to zero: unmuting goes back to the earlier volume */
    changed(); peek();
  });
  vol.addEventListener('change', save);
  document.addEventListener('pointerdown', e => { if (!box.contains(e.target)) box.classList.remove('open'); });
  window.addEventListener('storage', e => { if (e.key === KEY) { read(); changed(); } }); /* changed in another tab */
  paint();
}
})();
