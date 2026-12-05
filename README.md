# 1102prep.com

A free FAC-C (CON 3990V) study site, served by Cloudflare Pages from the `main` branch.

- `index.html`: the whole study app (practice, exam simulation, rapid review, flashcards, dashboard) and the question bank.
- `live.html`, `live.css`, `live.js`: the live game at `/live`.
- `_headers`: security headers. The main page's inline script is allowed by its SHA-256 hash; `/live` has its own policy.
- `firebase/`: the live game's Firebase settings and database security rules.

## Live game

One person hosts on a shared screen and everyone else joins at `1102prep.com/live` with a 6-character code.
The host picks topics, 10/15/20/25 questions, and 20/30/45/60 seconds or no timer. Scoring: 500 points for a
correct answer plus up to 500 for speed (a flat 1,000 with no timer).

**How it works.** The page talks to Firebase over its REST APIs (`fetch` and `EventSource`), so it loads no libraries.
Each browser signs in anonymously. A game lives at `games/{CODE}` in the Realtime Database of the Firebase project
`prep-9357e` (Spark, no-cost plan). The host's page reads the question bank from `index.html`, so there is one copy of the
questions; players receive only the current question, and the correct answer is written only when the host reveals it.

**Source links.** When the host reveals an answer, the correct answer's sources from the question bank (up to 8) go out
with the explanation, so the host and every player can open them in a new tab. Links must be https on a `.gov` or `.mil`
site, Cornell LII (`www.law.cornell.edu`) or Justia (`supreme.justia.com`, `law.justia.com`). That list appears twice, in
`SRC_SITES` in `live.js` and in the `src` rule in `firebase/database.rules.json`; if the question bank starts citing
another site, add it to both and redeploy the rules, or those links are left out.

**Security rules** (`firebase/database.rules.json`): everything needs a sign-in; only the host can change or delete a game
and write scores; a player can add only themselves, once, while the game is in the lobby; each player can answer each
question once, only while it is open (1.5 seconds of grace for lag), stamped with the database's own clock.

**Deploying rule changes.** From the `firebase/` folder: `firebase deploy --only database,auth` (or ask Claude to use the
Firebase plugin). The web config in `live.js` is public by design; access is controlled by the rules. Never commit a service
account key.

**Limits.** The no-cost plan allows 100 simultaneous database connections in total, across all games; each open host or
player screen uses one. If that is hit, players see an error and can try again later.

**Cleanup.** "End game" deletes the game. When a host creates a new game, their browser also deletes its own games that are
more than 3 hours old. Games abandoned any other way are a few kilobytes each and can be deleted in the Firebase console
(Realtime Database, `games`).
