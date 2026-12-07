# Sounds

Drop a `.wav` file with the right name into the right folder, commit, and deploy. No code changes are needed.
Any file that isn't there is skipped: no sound, no error, and the site works the same.

| File | When it plays | Where | Loops |
|---|---|---|---|
| `music/lobby.wav` | In the lobby, until the host starts the game (and again for "Play again") | Host's screen | Yes |
| `music/question-timer.wav` | From the start of each question's countdown until it reaches zero, or until the question closes early (everyone answered, or the host pressed End question). Not played with "No timer". | Host's screen | Yes, if shorter than the timer; cut off at zero if longer |
| `sfx/correct.wav` | The answer is revealed and the player got it right | That player's device | No |
| `sfx/incorrect.wav` | The answer is revealed and the player got it wrong (an answer that arrived too late counts as wrong). Nothing plays for a player who didn't answer. | That player's device | No |
| `sfx/points.wav` | Right after `correct.wav`, when the player's "+ points" appear | That player's device | No |
| `sfx/time-up.wav` | The countdown reaches zero | Host's screen | No |

Music plays only on the host's screen, so a room full of phones doesn't play it out of sync. There is no solo mode in
the live game, and the practice pages (home, practice, exam, flashcards) play no sounds.

## Settings

`sounds.js` in this folder lists every sound: its file, its volume (0 to 1) and whether it loops (`loop` matters only
for music). Change a volume there to balance the sounds without editing the audio.

## Tips for the files

- Any `.wav` the browser can decode works: 16-bit PCM at 44.1 or 48 kHz is the safest.
- Cloudflare Pages refuses files over 25 MB. CD-quality stereo WAV is about 10 MB a minute, so keep each music file
  under about 2 minutes 20 seconds (or make it mono, or shorter, and let it loop).
- Music is downloaded in full before it starts, so a big file starts a few seconds late on a slow connection. Short
  loops start sooner.
- For a seamless loop, make the end of the file run straight into its start. The site loops it with no gap.
- Sound effects are downloaded when a player joins (or a host starts a game), so they play at once. Keep them short.

## Muting

The speaker button at the right of the header, on every page, mutes all music and sound effects on that device only.
The setting is remembered in that browser. Muting doesn't pause anything: the music keeps time silently and is in step
with the game when it's turned back on.

## Adding a new sound

1. Put the file in `music/` or `sfx/`.
2. Add a line to `sounds.js`, for example `'cheer': { file: 'sfx/cheer.wav', volume: 0.8, loop: false },`.
3. Call it where it should play, in `live.js` (or any page that loads `/sound.js`):
   - `Sound.play('cheer')` plays a sound effect;
   - `Sound.once('cheer:' + someEventId, 'cheer')` plays it only once for that event, even if the screen is redrawn
     or the page reloads;
   - `Sound.music('name')` starts a music track (one at a time) and `Sound.music(null)` fades it out.

Everything that plays audio goes through `/sound.js`; its top comment lists all it can do.

## How it handles a missing file

When a file is missing, Cloudflare Pages answers with the home page instead of a sound. `/sound.js` notices that
from the first bytes, stops the download and plays nothing. If the site ever gets a top-level `404.html`, a missing
sound shows up as a 404 line in the browser's network log, and still nothing breaks.
