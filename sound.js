/* 1102prep.com sound: the site's recorded soundtrack, a few small generated effects, and the volume control in the
   header. Both pages (index.html and live.html) load this file. A page says what should be heard through
   window.SiteSound; this file does the rest, and stays silent when sound is muted, a file is missing, or the browser
   isn't allowing sound yet (no sound plays until the visitor's first click, tap or key press).

   The recordings are in /audio (see SOUNDS below) and are downloaded only when a screen needs them. They are played
   with the Web Audio API, so the volume control also works on iPhones and iPads (they ignore the volume of an <audio>
   tag), and a countdown can start partway through, so it lines up with the question's clock.

   Effects (SiteSound.fx(name)):
     recorded:  correct, incorrect, flip; next and back play the flip recording slower or faster, as the whoosh
                between questions and cards
     generated: everything in the FX table below. They use notes that fit the music (C minor), and the streak uses
                notes that fit correct.mp3.
   Buttons and links make a sound by themselves: see ACTS below. The exam plays the same sound for every answer, so a
   sound never tells anyone they were right before the exam is scored. */
(() => {
'use strict';

/* ---------------- the recordings ---------------- */
/* Each one's file in /audio, and how loud it plays next to the others (0 to 1).
   To change a sound, replace its file and keep the name. A file that isn't there is skipped. */
const SOUNDS = {
  correct: ['correct.mp3', 0.9],
  incorrect: ['incorrect.mp3', 0.9],
  flip: ['flip.mp3', 0.8],
  count20: ['countdown-20.mp3', 0.75],
  count30: ['countdown-30.mp3', 0.75],
  count60: ['countdown-60.mp3', 0.75],
  lobby: ['lobby.mp3', 0.7],
  theme: ['in-game-lobby.mp3', 0.6],
  study: ['in-game-lobby.mp3', 0.34] /* the same track, soft enough to read over: practice, flashcards and results */
};
const LEN = { count20: 20, count30: 30, count60: 60 }; /* seconds into each countdown when time runs out */
const countFor = secs => (secs <= 20 ? 'count20' : secs <= 30 ? 'count30' : 'count60'); /* 45 seconds uses the last 45 of the 60-second countdown */

/* ---------------- settings ---------------- */
const KEY = 'site-sound'; /* saved in this browser for the whole site: { v: volume 1-100, m: muted, bg: background music while studying } */
const pref = { v: 70, m: false, bg: null }; /* bg stays null until the visitor chooses: then it is on, unless the browser is set to save data */
const bgOn = () => (pref.bg === null ? !(navigator.connection && navigator.connection.saveData) : pref.bg);
function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {};
    if (Number.isFinite(s.v) && s.v >= 1 && s.v <= 100) pref.v = Math.round(s.v);
    pref.m = s.m === true;
    pref.bg = typeof s.bg === 'boolean' ? s.bg : null;
  } catch (e) { /* storage blocked, or nothing saved: keep the defaults */ }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(pref.bg === null ? { v: pref.v, m: pref.m } : pref)); } catch (e) { /* storage blocked: the setting lasts until the page closes */ } }
const level = () => (pref.m ? 0 : Math.pow(pref.v / 100, 2)); /* squared, so loudness follows the slider evenly */
read();

/* ---------------- audio system ---------------- */
const AC = window.AudioContext || window.webkitAudioContext;
const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
let ctx = null;     /* created on the first click, tap or key press, never before */
let out = null;     /* the volume for the generated effects */
let recOut = null;  /* the volume for the recordings: straight to the speakers, so they sound exactly as they were made */
let fxBus = null, room = null, noiseBuf = null;
let wakeAt = 0;     /* when we last asked a suspended context to start; sounds scheduled meanwhile still play */
let voices = 0;     /* effect voices sounding right now, so bursts of sound never pile up */
const MAX_VOICES = 14;

function build() {
  ctx = new AC({ latencyHint: 'interactive' });
  out = ctx.createGain();
  out.gain.value = level();
  recOut = ctx.createGain();
  recOut.gain.value = level();
  recOut.connect(ctx.destination);
  /* a gentle limiter, so stacked sounds never clip on small speakers */
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -12; lim.knee.value = 8; lim.ratio.value = 6; lim.attack.value = 0.003; lim.release.value = 0.15;
  out.connect(lim); lim.connect(ctx.destination);
  fxBus = ctx.createGain(); fxBus.connect(out);
  /* one small, quiet room shared by every effect: it is what makes them sound like one set */
  const len = Math.floor(ctx.sampleRate * 0.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4); }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  room = ctx.createGain(); room.gain.value = 0.14;
  room.connect(conv); conv.connect(out);
  noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  ctx.onstatechange = () => {
    if (ctx.state !== 'running') return;
    if (now && now.w.left) { stopMusic(now); now = null; } /* an interrupted countdown picks up where the clock is now */
    sync();
  };
  /* older iPhones need one sound started inside the tap itself */
  const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); s.connect(ctx.destination); s.start(0);
}
/* Start the audio system, or restart it after a phone call or a locked screen. Only from a click, tap or key press,
   and not while sound is muted. */
function unlock() {
  if (!AC || !level()) return;
  if (!ctx) {
    const ua = navigator.userActivation;
    if (ua && !ua.hasBeenActive) return;
    try { build(); } catch (e) { ctx = null; return; }
  }
  if (ctx.state !== 'running' && ctx.state !== 'closed') { wakeAt = performance.now(); ctx.resume().then(sync, () => { /* the next press tries again */ }); }
}
['pointerdown', 'keydown', 'touchend', 'click'].forEach(t => window.addEventListener(t, unlock, { capture: true, passive: true }));
/* sound can play now: running, or just asked to start from a press (sounds scheduled now play the moment it does) */
const live = () => !!ctx && level() > 0 && !document.hidden && (ctx.state === 'running' || performance.now() - wakeAt < 800);

/* ---------------- the voices ---------------- */
const st = n => Math.pow(2, n / 12);
const N = { C3: 130.81, G3: 196, C4: 261.63, EB4: 311.13, F4: 349.23, G4: 392, BB4: 466.16, C5: 523.25, EB5: 622.25, F5: 698.46, G5: 783.99, A5: 880, BB5: 932.33, C6: 1046.5, CS6: 1108.73, EB6: 1244.51, E6: 1318.51, G6: 1567.98, A6: 1760 };
function done(nodes, end) {
  voices++;
  const last = nodes[0];
  last.onended = () => { voices--; nodes.forEach(n => { try { n.disconnect(); } catch (e) { /* already gone */ } }); };
  nodes.forEach(n => { if (n.stop) n.stop(end); });
}
/* A soft, rounded tone: a sine with a quiet octave above it, a quick attack and a smooth exponential fade.
   o: h octave level, lp tone (low-pass Hz), bend pitch glide ratio, a attack seconds, wet room level */
function tone(t, f, dur, gain, o = {}) {
  const a = o.a || 0.005, end = t + a + dur + 0.05;
  const osc = ctx.createOscillator(), oct = ctx.createOscillator(), og = ctx.createGain(), env = ctx.createGain(), lp = ctx.createBiquadFilter();
  osc.type = o.type || 'sine'; oct.type = 'sine';
  osc.frequency.setValueAtTime(f, t); oct.frequency.setValueAtTime(f * 2, t);
  if (o.bend) { osc.frequency.exponentialRampToValueAtTime(f * o.bend, t + a + dur * 0.7); oct.frequency.exponentialRampToValueAtTime(f * 2 * o.bend, t + a + dur * 0.7); }
  og.gain.value = o.h == null ? 0.16 : o.h;
  lp.type = 'lowpass'; lp.frequency.value = o.lp || 4000; lp.Q.value = 0.3;
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(gain, t + a);
  env.gain.exponentialRampToValueAtTime(0.0001, t + a + dur);
  osc.connect(env); oct.connect(og); og.connect(env); env.connect(lp); lp.connect(fxBus);
  const send = o.wet == null ? 1 : o.wet;
  let sg = null;
  if (send > 0) { sg = ctx.createGain(); sg.gain.value = send; lp.connect(sg); sg.connect(room); }
  osc.start(t); oct.start(t);
  done([osc, oct, og, env, lp].concat(sg ? [sg] : []), end);
}
/* filtered noise with a moving band: a soft whoosh or shimmer */
function air(t, dur, gain, f0, f1, q) {
  const s = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), env = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true;
  bp.type = 'bandpass'; bp.Q.value = q || 0.8;
  bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(gain, t + dur * 0.35);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(bp); bp.connect(env); env.connect(fxBus);
  s.start(t, Math.random() * 0.1);
  done([s, bp, env], t + dur + 0.05);
}
const arp = (t, notes, gap, dur, gain, o) => notes.forEach((f, i) => tone(t + i * gap, f, dur, gain, o));

/* each effect: [minimum gap in ms before it may play again, how it sounds] */
const FX = {
  tap: [45, t => tone(t, 820, 0.035, 0.07, { h: 0, lp: 2400, bend: 0.82, a: 0.002, wet: 0 })],
  select: [60, t => tone(t, N.G5, 0.11, 0.13, { h: 0.1, lp: 3000, wet: 0.5 })],
  toggle: [45, t => tone(t, N.C6, 0.05, 0.075, { h: 0, lp: 2800, a: 0.002, wet: 0.2 })],
  nav: [90, t => { air(t, 0.16, 0.06, 700, 2200, 0.8); tone(t + 0.02, N.G5, 0.08, 0.06, { h: 0.05, lp: 2600, wet: 0.5 }); }],
  navback: [90, t => { air(t, 0.16, 0.06, 2000, 650, 0.8); tone(t + 0.02, N.C5, 0.09, 0.07, { h: 0.05, lp: 2200, wet: 0.5 }); }],
  open: [120, t => { tone(t, N.G5, 0.07, 0.07, { h: 0.06, wet: 0.6 }); tone(t + 0.055, N.C6, 0.12, 0.07, { h: 0.06, wet: 0.6 }); }],
  close: [120, t => { tone(t, N.C6, 0.07, 0.06, { h: 0.06, wet: 0.6 }); tone(t + 0.055, N.G5, 0.12, 0.06, { h: 0.06, wet: 0.6 }); }],
  start: [600, t => { air(t, 0.38, 0.1, 450, 3400, 0.8); arp(t + 0.05, [N.C5, N.EB5, N.G5, N.C6], 0.07, 0.3, 0.085, { h: 0.12 }); }],
  got: [90, t => { tone(t, N.G5, 0.07, 0.08, { h: 0.08 }); tone(t + 0.06, N.C6, 0.16, 0.08, { h: 0.08 }); }],
  learn: [90, t => { tone(t, N.EB5, 0.08, 0.08, { h: 0.06, lp: 2000 }); tone(t + 0.07, N.C5, 0.16, 0.08, { h: 0.06, lp: 1800 }); }],
  flagon: [90, t => { tone(t, N.BB5, 0.05, 0.08, { h: 0.1, a: 0.002 }); tone(t + 0.05, N.EB6, 0.12, 0.07, { h: 0.1, a: 0.002 }); }],
  flagoff: [90, t => { tone(t, N.EB6, 0.05, 0.06, { h: 0.1, a: 0.002 }); tone(t + 0.05, N.BB5, 0.1, 0.06, { h: 0.1, a: 0.002 }); }],
  pause: [150, t => { tone(t, N.G5, 0.12, 0.09); tone(t + 0.1, N.C5, 0.26, 0.09); }],
  resume: [150, t => { tone(t, N.C5, 0.12, 0.09); tone(t + 0.1, N.G5, 0.26, 0.09); }],
  streak: [400, t => {
    arp(t, [N.A5, N.CS6, N.E6, N.A6], 0.065, 0.32, 0.085, { h: 0.12 });
    air(t + 0.05, 0.42, 0.018, 5000, 9000, 1.2);
  }],
  warn: [1500, t => { tone(t, N.G5, 0.22, 0.11); tone(t + 0.2, N.G5, 0.34, 0.1); }],
  /* time's up: three rounded bells stepping down to a low, settled C, with a soft downward whoosh under them */
  timesup: [800, t => {
    air(t, 0.45, 0.07, 2600, 380, 0.8);
    tone(t, N.G5, 0.26, 0.17, { h: 0.2, a: 0.003 });
    tone(t + 0.15, N.EB5, 0.3, 0.17, { h: 0.2, a: 0.003 });
    tone(t + 0.3, N.C5, 0.95, 0.18, { h: 0.16, a: 0.003 });
    tone(t + 0.3, N.G4, 0.95, 0.09, { h: 0.1, a: 0.004 });
    tone(t + 0.3, N.C3, 0.7, 0.13, { h: 0.35, lp: 900, a: 0.006, wet: 0.3 });
  }],
  roll: [500, t => { for (let i = 0; i < 9; i++) tone(t + 0.6 * Math.pow(i / 9, 0.8), N.C5 * st([0, 3, 7, 10, 12, 15, 19, 22, 24][i]), 0.05, 0.04 + i * 0.003, { h: 0, lp: 3400, a: 0.002, wet: 0.3 }); }],
  done: [800, t => arp(t, [N.C5, N.EB5, N.G5, N.C6], 0.09, 0.9, 0.09, { h: 0.14 })],
  results: [1500, t => {
    arp(t, [N.EB5, N.G5, N.BB5, N.EB6, N.G6], 0.08, 0.5, 0.075, { h: 0.12 });
    [N.EB5, N.G5, N.BB5].forEach(f => tone(t + 0.42, f, 1.3, 0.05, { a: 0.08, h: 0.08 }));
    air(t + 0.3, 0.6, 0.014, 5000, 9000, 1.2);
  }],
  /* Live game */
  join: [150, t => { tone(t, N.G5, 0.1, 0.1); tone(t + 0.07, N.EB6, 0.2, 0.09); }],
  lock: [70, t => { tone(t, N.C5, 0.05, 0.1, { h: 0.1, a: 0.002, bend: 1.25, wet: 0.4 }); tone(t + 0.05, N.G5, 0.1, 0.08, { h: 0.08, a: 0.002, wet: 0.4 }); }],
  reveal: [500, t => { air(t, 0.26, 0.07, 600, 3000, 0.8); arp(t + 0.08, [N.C5, N.G5, N.C6], 0.06, 0.36, 0.1, { h: 0.12 }); }],
  board: [500, t => { arp(t, [N.C5, N.EB5, N.F5, N.G5, N.BB5], 0.07, 0.16, 0.08, { h: 0.1 }); tone(t + 0.36, N.C6, 0.4, 0.09, { h: 0.12 }); }],
  podium: [2000, t => {
    /* a short roll that rises, then the winner's chord */
    for (let i = 0; i < 9; i++) tone(t + i * 0.075, N.G3, 0.07, 0.06 + i * 0.008, { h: 0.3, lp: 700 + i * 90, a: 0.003, wet: 0.3 });
    [N.EB5, N.G5, N.BB5].forEach((f, i) => tone(t + 0.72 + i * 0.11, f, 0.22, 0.12, { h: 0.18 }));
    [N.EB4, N.BB4, N.EB5, N.G5, N.EB6].forEach(f => tone(t + 1.08, f, 1.5, 0.05, { h: 0.16, a: 0.006 }));
    air(t + 1.05, 0.7, 0.022, 5000, 9000, 1.2);
  }],
  preview: [120, t => { tone(t, N.G5, 0.14, 0.13); tone(t + 0.07, N.C6, 0.26, 0.11); }]
};
/* What pressing a button sounds like, by its data-act; any other button or link is a soft tap.
   'off': the page plays the right sound itself, so that a key press or a swipe sounds the same as the button. */
const ACTS = {};
[['off', 'start-practice start-rapid retry-missed retry-exam exam-start exam-resume fc-start fc-due fc-again start-game tag fc-grade fc-prev fc-next exam-prev exam-next exam-go exam-flag exam-pause exam-grid exam-submit exam-discard end-session fc-end reset end-game kick modal-no modal-close'],
  ['toggle', 'set fset topic topics-all topics-none topics-toggle fdeck fdecks-all fdecks-none fdecks-toggle rtag others pick pick-random'],
  ['nav', 'setup rapid xintro fsetup dash xres drill host-setup create change-av'],
  ['navback', 'home start pick-back pick-cancel']
].forEach(([snd, acts]) => acts.split(' ').forEach(a => { ACTS[a] = snd; }));
/* recorded effects: [which recording, speed, minimum gap in ms]. Slower is deeper and longer. */
const REC = { correct: ['correct', 1, 120], incorrect: ['incorrect', 1, 120], flip: ['flip', 1, 90], next: ['flip', 0.8, 90], back: ['flip', 1.15, 90] };
const lastAt = {};
function play(name, opt) {
  if (REC[name]) { playRec(name); return; }
  const fx = FX[name];
  if (!fx || !live()) return;
  const t0 = performance.now();
  if (t0 - (lastAt[name] || 0) < fx[0]) return;   /* the same sound twice in a row: once is enough */
  if (voices >= MAX_VOICES && name === 'tap') return;
  if (voices >= MAX_VOICES * 2) return;
  lastAt[name] = t0;
  const when = ctx.currentTime + 0.004 + Math.min(Math.max(+(opt && opt.delay) || 0, 0), 2);
  try { fx[1](when, opt); } catch (e) { /* this browser lacks a node type: stay silent */ }
}

/* ---------------- playing the recordings ---------------- */
const files = {};             /* downloaded recordings */
const spot = {};              /* where each piece of background music left off */
let want = null, now = null;  /* the music or countdown that should be playing, and the one that is */
const audible = () => !!ctx && ctx.state === 'running' && level() > 0;

/* Download a recording once. Gives null if it can't be played, for example when the file isn't there. */
function get(name) {
  if (!Decoder) return Promise.resolve(null);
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
/* Play a recorded effect once. Skipped if it can't start within a second and a half. */
let swish = null; /* the flip or whoosh playing now: a new one takes over from it, so holding a key doesn't stack them */
function playRec(name) {
  if (!live()) return;
  const [file, speed, gap] = REC[name];
  const asked = performance.now();
  if (asked - (lastAt[name] || 0) < gap) return;
  lastAt[name] = asked;
  get(file).then(buf => {
    if (!buf || !live() || performance.now() - asked > 1500) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; src.playbackRate.value = speed; g.gain.value = SOUNDS[file][1];
    src.connect(g); g.connect(recOut);
    src.onended = () => g.disconnect();
    if (file === 'flip') {
      const t = ctx.currentTime;
      if (swish) { swish.g.gain.setTargetAtTime(0, t, 0.012); try { swish.src.stop(t + 0.06); } catch (e) { /* already over */ } }
      swish = { src, g };
    }
    src.start();
  });
}

/* ---------------- music and countdowns ---------------- */
/* Make what is playing match what should be. Safe to call at any time. */
/* the study music is the visitor's choice: the note button beside the volume */
const refused = w => w.name === 'study' && !bgOn();
function sync() {
  if (now && (now.w !== want || refused(now.w))) { stopMusic(now); now = null; }
  const w = want, idle = () => w !== want || now || !audible() || refused(w) || (w.front && document.hidden);
  if (!w || idle()) return;
  get(w.name).then(buf => {
    if (idle()) return;
    if (buf) now = playMusic(w, buf);
    else if (w.or) { want = w.or; sync(); }
  });
}
function playMusic(w, buf) {
  const t = ctx.currentTime + 0.02, src = ctx.createBufferSource(), fadeIn = ctx.createGain(), fadeOut = ctx.createGain(), loud = SOUNDS[w.name][1];
  src.buffer = buf;
  src.connect(fadeIn); fadeIn.connect(fadeOut); fadeOut.connect(recOut);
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
function stopMusic(n) {
  if (!n.src) return;
  const t = ctx.currentTime;
  if (n.len) spot[n.w.name] = Math.max(0, t - n.zero) % n.len;
  if (n.w.name === 'lobby') delete files.lobby; /* minutes of music: don't keep it in memory through the game */
  n.fadeOut.gain.setValueAtTime(1, t);
  n.fadeOut.gain.linearRampToValueAtTime(0, t + 0.3);
  n.src.stop(t + 0.32);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (now && now.w.front) { stopMusic(now); now = null; } return; }
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && level()) ctx.resume().catch(() => { /* the next press tries again */ });
  sync();
});

/* ---------------- what pages can ask for ---------------- */
window.SiteSound = {
  /* This screen uses these recordings: get them ready. A number stands for the countdown for that many seconds. */
  ready(...names) { if (level()) names.forEach(n => { if (n) get(typeof n === 'number' ? countFor(n) : n); }); },
  /* Play an effect once. Option for the generated ones: { delay: seconds }, to follow another sound. */
  fx(name, opt) { play(name, opt); },
  /* Loop background music ('lobby', 'theme' or 'study'), starting after `wait` seconds. Does nothing if it is already
     on. With `front`, it is heard only while the page is in view. */
  music(name, wait, front) {
    if (want && want.name === name && !want.left) { sync(); return; } /* sync: try again if its download failed */
    want = { name, from: performance.now() + (wait || 0) * 1000, front: !!front };
    sync();
  },
  /* Play a question's countdown. `secsLeft` is a function that gives the seconds left on the clock.
     With `front`, it is heard only while the page is in view. */
  countdown(secs, secsLeft, front) {
    const w = name => ({ name, left: secsLeft, front: !!front });
    want = w(countFor(secs));
    if (secs > 30) want.or = w('count30'); /* no 60-second file: the 30-second one, for the last 30 seconds */
    sync();
  },
  /* Stop the music and any countdown. */
  quiet() { want = null; sync(); }
};

/* every button and link makes a soft sound: its own data-snd (or a parent's), else the one ACTS gives it, else a tap */
document.addEventListener('click', e => {
  const el = e.target.closest && e.target.closest('button, a[href], summary, [role="button"], [data-snd]');
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
  const own = el.closest('[data-snd]'), s = own ? own.getAttribute('data-snd') : ACTS[el.dataset.act] || (el.tagName === 'SUMMARY' ? 'toggle' : 'tap');
  if (s && s !== 'off') play(FX[s] ? s : 'tap');
});

/* ---------------- volume control ---------------- */
/* A speaker button and a slider in the header. On a computer, the button mutes and unmutes (going back to the
   level you had) and the slider sits beside it. On a phone, the button opens a small panel with both. */
const box = document.getElementById('snd');
if (box && box.querySelector('.snd-btn') && box.querySelector('.snd-sl')) { /* a page with an older control just has no volume control */
  const btn = box.querySelector('.snd-btn'), pop = box.querySelector('.snd-pop'), mute = box.querySelector('.snd-mute'), mus = box.querySelector('.snd-mus');
  const sl = box.querySelector('.snd-sl'), val = box.querySelector('.snd-val');
  const phone = matchMedia('(max-width: 760px)');
  const STEPS = 5;
  let drag = null, previewT = 0;

  const shown = () => (pref.m ? 0 : pref.v);
  const icon = () => (pref.m ? 'mute' : pref.v < 50 ? 'low' : 'high');
  const paint = () => {
    const v = shown(), lvl = icon();
    box.dataset.level = lvl;
    box.style.setProperty('--v', v / 100);
    sl.setAttribute('aria-valuenow', String(v));
    sl.setAttribute('aria-valuetext', pref.m ? 'Muted' : v + '%');
    if (val) val.textContent = pref.m ? 'Muted' : v + '%';
    if (mus) { mus.setAttribute('aria-pressed', String(bgOn())); mus.title = 'Study music: ' + (bgOn() ? 'on' : 'off'); }
    const muteLabel = pref.m ? 'Unmute sound' : 'Mute sound';
    if (mute) { mute.setAttribute('aria-label', muteLabel); mute.title = muteLabel; }
    if (phone.matches) {
      btn.setAttribute('aria-label', 'Sound: ' + (pref.m ? 'muted' : v + '%'));
      btn.title = 'Sound';
      btn.setAttribute('aria-expanded', String(box.classList.contains('open')));
      btn.setAttribute('aria-controls', pop.id);
    } else {
      btn.setAttribute('aria-label', muteLabel); btn.title = muteLabel;
      btn.removeAttribute('aria-expanded'); btn.removeAttribute('aria-controls');
    }
  };
  const apply = () => {
    paint();
    unlock();
    [out, recOut].forEach(g => { if (g) g.gain.setTargetAtTime(level(), ctx.currentTime, 0.015); });
    if (!level()) { /* muted: the music fades with the gain; nothing new starts */ } else sync();
  };
  const setV = v => {
    v = Math.max(0, Math.min(100, Math.round(v)));
    if (v === 0) pref.m = true;
    else { pref.m = false; pref.v = v; }
    apply();
  };
  const preview = () => { clearTimeout(previewT); previewT = setTimeout(() => { if (level() && !(now && now.src)) play('preview'); }, 60) /* music that is playing is its own preview */; };
  const toggleMute = () => {
    pref.m = !pref.m;
    if (!pref.m && pref.v < 1) pref.v = 70;
    save(); apply();
    if (!pref.m) preview();
  };
  const open = on => {
    box.classList.toggle('open', on);
    paint();
    if (on) sl.focus({ preventScroll: true });
  };

  btn.addEventListener('click', e => {
    if (phone.matches) { open(!box.classList.contains('open')); return; }
    toggleMute();
    if (e.detail) btn.blur(); /* after a click, keys go back to the page (for example, Space to flip a flashcard) */
  });
  if (mute) mute.addEventListener('click', toggleMute);
  if (mus) mus.addEventListener('click', e => {
    pref.bg = !bgOn();
    save(); apply(); play('toggle');
    if (e.detail && !phone.matches) mus.blur(); /* as with the mute button: keys go back to the page */
  });

  /* the slider: press anywhere on it, drag, and let go to hear the new level */
  const fromX = x => { const r = sl.getBoundingClientRect(), pad = 10; return (x - r.left - pad) / Math.max(1, r.width - 2 * pad) * 100; };
  sl.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    drag = e.pointerId;
    sl.setPointerCapture(e.pointerId);
    box.classList.add('drag');
    setV(fromX(e.clientX));
    e.preventDefault();
  });
  sl.addEventListener('pointermove', e => { if (drag === e.pointerId) setV(fromX(e.clientX)); });
  const release = e => {
    if (drag !== e.pointerId) return;
    drag = null;
    box.classList.remove('drag');
    save(); preview();
  };
  sl.addEventListener('pointerup', release);
  sl.addEventListener('pointercancel', release);
  sl.addEventListener('lostpointercapture', release);
  sl.addEventListener('keydown', e => {
    const v = shown(), map = { ArrowRight: v + STEPS, ArrowUp: v + STEPS, ArrowLeft: v - STEPS, ArrowDown: v - STEPS, PageUp: v + 20, PageDown: v - 20, Home: 0, End: 100 };
    if (e.key === 'Escape' && box.classList.contains('open')) { e.preventDefault(); open(false); btn.focus(); return; }
    if (!(e.key in map)) return;
    e.preventDefault();
    e.stopPropagation(); /* the page's own arrow-key shortcuts stay out of it */
    setV(map[e.key]);
    save(); preview();
  });
  /* the phone panel closes with a tap elsewhere or Escape */
  document.addEventListener('pointerdown', e => { if (box.classList.contains('open') && !box.contains(e.target)) open(false); });
  box.addEventListener('keydown', e => { if (e.key === 'Escape' && box.classList.contains('open')) { open(false); btn.focus(); } });
  phone.addEventListener('change', () => { box.classList.remove('open'); paint(); });
  box.addEventListener('focusout', e => { if (box.classList.contains('open') && e.relatedTarget && !box.contains(e.relatedTarget)) open(false); });
  window.addEventListener('storage', e => { if (e.key === KEY) { read(); apply(); } }); /* changed in another tab */
  paint();
  box.classList.add('ready');
}
})();
