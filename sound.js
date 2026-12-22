/* 1102prep.com sound: short, soft sound effects made in the browser, the Live game host's music, and the volume
   control in the header. Both pages (index.html and live.html) load this file. A page says what should be heard
   through window.SiteSound; this file does the rest, and stays silent when sound is muted or the browser isn't
   allowing sound yet (no sound plays until the visitor's first click, tap or key press).

   Every sound, the host's music included, is generated with the Web Audio API, so there are no audio files to
   download and everything comes from one small set of soft, rounded voices. It all goes through one gain node, so
   the volume control also works on iPhones and iPads (they ignore the volume of an <audio> tag).

   Effects (SiteSound.fx(name)):
     tap        any button or link (pages turn it off for controls that have their own sound: data-snd="off")
     select     an answer is picked (the exam uses only this, so a sound never gives an answer away)
     correct    a right answer; { streak: n } raises the pitch a little as a streak grows
     incorrect  a wrong answer or time's up: low, short and gentle
     streak     a streak milestone (3, 5, 10, 15 ...)
     flip       a flashcard turns over
     tick       timer warning, one per second for the last 5 seconds (SiteSound.countdown schedules these)
     warn       a one-off timer warning (the exam's 10-minute and 1-minute marks)
     done       an exam or session is finished
     timesup    Live game: a question's clock has run out
     reveal     Live game: the answer is shown on the host's screen
     join       Live game: a player joined the lobby
     results    a strong result: Live game podium, a passing exam, a cleared review pile
     preview    the volume slider was let go, so you hear the new level */
(() => {
'use strict';

/* ---------------- settings ---------------- */
const KEY = 'site-sound'; /* saved in this browser for the whole site: { v: volume 1-100, m: muted } */
const pref = { v: 70, m: false };
function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {};
    if (Number.isFinite(s.v) && s.v >= 1 && s.v <= 100) pref.v = Math.round(s.v);
    pref.m = s.m === true;
  } catch (e) { /* storage blocked, or nothing saved: keep the defaults */ }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* storage blocked: the setting lasts until the page closes */ } }
const level = () => (pref.m ? 0 : Math.pow(pref.v / 100, 2)); /* squared, so loudness follows the slider evenly */
read();

/* ---------------- audio system ---------------- */
const AC = window.AudioContext || window.webkitAudioContext;
let ctx = null;     /* created on the first click, tap or key press, never before */
let out = null;     /* the volume: every sound goes through this gain node */
let fxBus = null, room = null, noiseBuf = null;
let wakeAt = 0;     /* when we last asked a suspended context to start; sounds scheduled meanwhile still play */
let voices = 0;     /* effect voices sounding right now, so bursts of sound never pile up */
const MAX_VOICES = 14;

function build() {
  ctx = new AC({ latencyHint: 'interactive' });
  out = ctx.createGain();
  out.gain.value = level();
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
  ctx.onstatechange = () => { if (ctx.state === 'running') sync(); };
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
const N = { C4: 261.63, E4: 329.63, G4: 392, A4: 440, C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98 };
function done(nodes, end, uncounted) {
  if (!uncounted) voices++;
  const last = nodes[0];
  last.onended = () => { if (!uncounted) voices--; nodes.forEach(n => { try { n.disconnect(); } catch (e) { /* already gone */ } }); };
  nodes.forEach(n => { if (n.stop) n.stop(end); });
}
/* A soft, rounded tone: a sine with a quiet octave above it, a quick attack and a smooth exponential fade.
   o: h octave level, lp tone (low-pass Hz), bend pitch glide ratio, a attack seconds, wet room level,
      bus where it goes (the effects by default), music: part of the music, so not counted as an effect voice */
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
  osc.connect(env); oct.connect(og); og.connect(env); env.connect(lp); lp.connect(o.bus || fxBus);
  const send = o.wet == null ? 1 : o.wet;
  let sg = null;
  if (send > 0) { sg = ctx.createGain(); sg.gain.value = send; lp.connect(sg); sg.connect(room); }
  osc.start(t); oct.start(t);
  done([osc, oct, og, env, lp].concat(sg ? [sg] : []), end, o.music);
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
  correct: [120, (t, o) => {
    const k = Math.min(Math.max(((o && o.streak) || 1) - 1, 0), 7); /* one semitone higher per answer in the streak, up to a fifth */
    tone(t, N.E5 * st(k), 0.2, 0.15);
    tone(t + 0.085, N.B5 * st(k), 0.42, 0.15);
  }],
  incorrect: [120, t => {
    tone(t, N.E4, 0.2, 0.14, { h: 0.06, lp: 1500, wet: 0.6 });
    tone(t + 0.13, N.C4, 0.34, 0.13, { h: 0.05, lp: 1300, wet: 0.6 });
  }],
  streak: [400, t => {
    arp(t, [N.G5, N.B5, N.D6, N.G6], 0.065, 0.32, 0.085, { h: 0.12 });
    air(t + 0.05, 0.42, 0.018, 5000, 9000, 1.2);
  }],
  flip: [90, t => air(t, 0.2, 0.16, 520, 2600, 0.7)],
  tick: [250, (t, o) => tone(t, o && o.last ? N.E6 : N.C6, 0.06, 0.085, { h: 0, lp: 2600, bend: 0.94, a: 0.002, wet: 0.4 })],
  warn: [1500, t => { tone(t, N.A5, 0.22, 0.11); tone(t + 0.2, N.A5, 0.34, 0.1); }],
  done: [800, t => arp(t, [N.C5, N.E5, N.G5, N.C6], 0.09, 0.9, 0.09, { h: 0.14 })],
  timesup: [800, t => { tone(t, N.G5, 0.3, 0.14); tone(t + 0.17, N.C5, 0.62, 0.14, { h: 0.1 }); }],
  reveal: [500, t => arp(t, [N.C5, N.G5, N.C6], 0.05, 0.3, 0.075, { h: 0.12 })],
  join: [150, t => { tone(t, N.A5, 0.1, 0.07); tone(t + 0.06, N.E6, 0.16, 0.06); }],
  results: [1500, t => {
    arp(t, [N.C5, N.E5, N.G5, N.C6, N.E6], 0.08, 0.5, 0.075, { h: 0.12 });
    [N.C5, N.E5, N.G5].forEach(f => tone(t + 0.42, f, 1.3, 0.05, { a: 0.08, h: 0.08 }));
    air(t + 0.3, 0.6, 0.014, 5000, 9000, 1.2);
  }],
  preview: [120, t => { tone(t, N.G5, 0.14, 0.13); tone(t + 0.07, N.D6, 0.26, 0.11); }]
};
const lastAt = {};
function play(name, opt, at) {
  const fx = FX[name];
  if (!fx || !live()) return;
  const t0 = performance.now();
  if (t0 - (lastAt[name] || 0) < fx[0]) return;   /* the same sound twice in a row: once is enough */
  if (voices >= MAX_VOICES && name === 'tap') return;
  if (voices >= MAX_VOICES * 2) return;
  lastAt[name] = t0;
  const when = at != null ? Math.max(ctx.currentTime + 0.004, at) : ctx.currentTime + 0.004 + Math.min(Math.max(+(opt && opt.delay) || 0, 0), 2);
  try { fx[1](when, opt); } catch (e) { /* this browser lacks a node type: stay silent */ }
}

/* ---------------- countdown: a soft tick for each of the last 5 seconds ---------------- */
const TICKS = 5;
let cd = null;
function countdownStop() { if (cd) { clearInterval(cd.timer); cd = null; } }
function countdown(secsLeft, front) {
  countdownStop();
  const me = cd = { left: secsLeft, front: !!front, n: TICKS, timer: 0 };
  me.timer = setInterval(() => {
    if (cd !== me) return;
    const rem = me.left();
    if (!(rem > 0)) { countdownStop(); return; }
    while (me.n >= 1 && rem < me.n - 0.25) me.n--;           /* joined late (or the page was away): skip ticks already past */
    if (me.n >= 1 && rem - me.n < 0.12) {                       /* the next whole second is about to arrive: place its tick exactly */
      if (!(me.front && document.hidden) && live()) play('tick', { last: me.n === 1 }, ctx.currentTime + Math.max(0, rem - me.n));
      me.n--;
    }
  }, 50);
}

/* ---------------- music (Live game host only) ---------------- */
/* Two slow, quiet loops, generated like the effects: 'lobby' while players join and 'theme' between questions.
   Each is four chords, one bar each: a soft pad, a plucked arpeggio an octave up, and a low bass note on beats 1 and 3.
   Notes are scheduled a quarter second ahead, so the music keeps time even when the page is busy. */
const SONGS = {
  lobby: { bpm: 100, level: 0.5, arp: [0, 2, 1, 3, 2, 1, 3, 2],
    bars: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 67]], bass: [36, 33, 29, 31] },
  theme: { bpm: 84, level: 0.42, arp: [0, 1, 2, 3, 1, 2, 3, 1],
    bars: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], bass: [29, 28, 26, 24] }
};
const mf = m => 440 * Math.pow(2, (m - 69) / 12);
let want = null, now = null;  /* the music that should be playing, and the music that is */
const audible = () => !!ctx && ctx.state === 'running' && level() > 0;
function songStep(me, i, t, e) {   /* e: one eighth note, in seconds */
  const S = me.S, bar = Math.floor(i / 8) % S.bars.length, k = i % 8, ch = S.bars[bar], o = { bus: me.bus, music: true };
  if (k === 0) ch.forEach(m => tone(t, mf(m), e * 7.5, 0.02, Object.assign({ a: 0.35, h: 0.05, lp: 1400, wet: 0.9 }, o)));
  if (k === 0 || k === 4) tone(t, mf(S.bass[bar]), e * 3.2, 0.085, Object.assign({ a: 0.012, h: 0.04, lp: 420, wet: 0.15 }, o));
  tone(t, mf(ch[S.arp[k]] + 12), e * 1.6, 0.028, Object.assign({ a: 0.006, h: 0.1, lp: 2300, wet: 0.7 }, o));
}
function songTick(me) {
  if (!ctx || ctx.state !== 'running') return;
  const e = 30 / me.S.bpm, at = i => me.t0 + i * e;
  /* hidden, or the timer was held up: skip the notes that are past rather than play them all at once */
  if (document.hidden || at(me.i) < ctx.currentTime - 0.05) { me.i = Math.max(me.i, Math.ceil((ctx.currentTime - me.t0) / e)); if (document.hidden) return; }
  while (at(me.i) < ctx.currentTime + 0.25) { try { songStep(me, me.i, at(me.i), e); } catch (x) { /* stay silent */ } me.i++; }
}
function sync() {
  if (now && now.w !== want) { stopMusic(now); now = null; }
  const w = want;
  if (!w || now || !audible()) return;
  const S = SONGS[w.name], at = ctx.currentTime + 0.05 + Math.max(0, (w.from - performance.now()) / 1000);
  const bus = ctx.createGain();
  bus.gain.setValueAtTime(0, at);
  bus.gain.linearRampToValueAtTime(S.level, at + 1.5);
  bus.connect(out);
  const me = { w, S, bus, t0: at, i: 0, timer: 0 };
  me.timer = setInterval(() => songTick(me), 50);
  now = me;
}
function stopMusic(n) {
  clearInterval(n.timer);
  const t = ctx.currentTime, g = n.bus.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.4);
  setTimeout(() => { try { n.bus.disconnect(); } catch (e) { /* already gone */ } }, 900);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && level()) ctx.resume().catch(() => { /* the next press tries again */ });
  sync();
});

/* ---------------- what pages can ask for ---------------- */
window.SiteSound = {
  /* Kept for older pages: everything is generated, so there is nothing to download ahead of time. */
  ready() {},
  /* Play an effect once. Options: { delay: seconds } to follow another sound; correct takes { streak: n }. */
  fx(name, opt) { play(name, opt); },
  /* Tick for each of the last 5 seconds of a question's clock. `secsLeft` is a function that gives the seconds left.
     With `front`, ticks are heard only while the page is in view. (The first argument, the question's length in
     seconds, is accepted for older callers.) */
  countdown(secs, secsLeft, front) {
    if (typeof secsLeft !== 'function') return;
    want = null; if (ctx) sync(); /* the question gets quiet thinking time: any music fades out */
    countdown(secsLeft, front);
  },
  /* Loop background music ('lobby' or 'theme'), starting after `wait` seconds. Does nothing if it is already on. */
  music(name, wait) {
    countdownStop();
    if (!SONGS[name] || (want && want.name === name)) return;
    want = { name, from: performance.now() + (wait || 0) * 1000 };
    sync();
  },
  /* Stop the music and any countdown. */
  quiet() { countdownStop(); want = null; if (ctx) sync(); }
};

/* every button and link taps softly, unless it (or a parent) says otherwise: data-snd="off", or the name of another effect */
document.addEventListener('click', e => {
  const el = e.target.closest && e.target.closest('button, a[href], summary, [role="button"], [data-snd]');
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
  const own = el.closest('[data-snd]'), s = own ? own.getAttribute('data-snd') : 'tap';
  if (s && s !== 'off') play(FX[s] ? s : 'tap');
});

/* ---------------- volume control ---------------- */
/* A speaker button and a slider in the header. On a computer, the button mutes and unmutes (going back to the
   level you had) and the slider sits beside it. On a phone, the button opens a small panel with both. */
const box = document.getElementById('snd');
if (box && box.querySelector('.snd-btn') && box.querySelector('.snd-sl')) { /* a page with an older control just has no volume control */
  const btn = box.querySelector('.snd-btn'), pop = box.querySelector('.snd-pop'), mute = box.querySelector('.snd-mute');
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
    if (out) out.gain.setTargetAtTime(level(), ctx.currentTime, 0.015);
    if (!level()) { /* muted: the music fades with the gain; nothing new starts */ } else sync();
  };
  const setV = v => {
    v = Math.max(0, Math.min(100, Math.round(v)));
    if (v === 0) pref.m = true;
    else { pref.m = false; pref.v = v; }
    apply();
  };
  const preview = () => { clearTimeout(previewT); previewT = setTimeout(() => { if (level()) play('preview'); }, 60); };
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
