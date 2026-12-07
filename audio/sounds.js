/* 1102prep.com sounds: which file each sound plays, how loud (0 to 1), and whether it loops.
   Files are in this folder (/audio). A missing file is skipped without a sound or an error, so the site works with
   none of them. See README.md here for when each sound plays and how to add one. */
window.SOUNDS = {
  /* music: plays only on the host's screen, one track at a time */
  'lobby':          { file: 'music/lobby.wav',          volume: 0.55, loop: true },
  'question-timer': { file: 'music/question-timer.wav', volume: 0.55, loop: true },
  /* sound effects: loaded ahead so they play at once */
  'correct':        { file: 'sfx/correct.wav',          volume: 0.9,  loop: false },
  'incorrect':      { file: 'sfx/incorrect.wav',        volume: 0.9,  loop: false },
  'points':         { file: 'sfx/points.wav',           volume: 0.8,  loop: false },
  'time-up':        { file: 'sfx/time-up.wav',          volume: 0.9,  loop: false }
};
