# NAME DROP

A free, open-source, unofficial Monikers-style game for **4–20 friends**, hosted at **https://aditya9729.github.io/monikers/**.

Enjoyed the game? **[Star the project on GitHub](https://github.com/aditya9729/aditya9729.github.io)** to support it and help people discover it. Stars belong to the existing repository; playing never requires a GitHub account or a star.

One shared deck. Two teams. Three increasingly ridiculous rounds: **Describe → One word → Charades**. The names, descriptions, artwork, and interface in this project are original. This is not affiliated with or endorsed by the publishers of Monikers.

## Play

1. Enter a nickname and create a room. Share the six-character code or invite link.
2. Friends join on their own phones or computers. Make two teams, with at least two people on each team.
3. The host chooses the card packs, turn length, deck size, and scoring. Anyone can add up to five inside-joke cards.
4. Everyone taps Ready. The host starts; the designated clue giver begins the timed turn.
5. Guess out loud. The clue giver taps **Got it!** for a correct answer or **Skip** for a free skip.
6. Teams alternate turns and rotate clue givers. Clear the deck to end the round, shuffle the same cards, and play the next round.

Play in person or on your own voice/video call. **The game does not provide built-in voice or video chat.** Only the active clue giver receives the current card from the server.

### The three rounds

| Round | What the clue giver can do | Example for Santa Claus |
| --- | --- | --- |
| 1 — Describe | Use words, impressions, gestures, or the description; do not say any part of the answer. | “Red suit, reindeer, very busy in December.” |
| 2 — One word | Use exactly one clue word. Repeat it if helpful. No other words, sounds, or gestures. | “Chimney.” |
| 3 — Charades | Act without words. The host chooses whether nonverbal sound effects are permitted. | Mime hauling a sack and delivering presents. |

The default turn is 60 seconds. Skipped cards stay aside until that turn ends, then return for the next team. If every remaining card has been tried, the turn ends; the round ends only when every card has been guessed. The lower-scoring team begins the next round; when tied, the next team in turn order starts. The team with the highest cumulative score after all three rounds wins; ties remain ties.

**Classic scoring** gives each card 1–4 points. **Simple scoring** gives one point per card. The current official Monikers edition removed differing card values; both options are provided here. See [card notes](./CARD-NOTES.md) for mechanics and source references.

## What's included

- 200 original cards across Pop culture, Everyday chaos, Icons & legends, Internet brain, and optional Desi party packs.
- Live rooms with shareable links and codes; automatic balanced joining; team switching and renaming.
- Quick random decks or private card selection, plus custom cards guaranteed a place in the deck.
- A How to play card available everywhere, and round-specific explanations before play.
- Timed turns, scoring, free skips, undo, host pause/resume, player removal, and rematches.
- Refresh recovery in the same tab; host transfer when leaving and host takeover after 90 seconds without host activity.
- Responsive phone controls, keyboard shortcuts for the clue giver, optional sound, and reduced-motion support.
- Optional GitHub support links, a real repository star count, and a dismissible card after the final scores.

The star count comes from GitHub's public repository API, with a 15-minute browser cache. If the API is unavailable, the button still works and the count stays hidden. Following the link opens GitHub, where the player can sign in and press **Star**; clicks in the game do not increment the count. The after-game card's **Maybe later** choice is remembered for the current tab session.

## Architecture

The frontend is static HTML, CSS, and browser ES modules on GitHub Pages. `config.mjs` points to the public room service. GitHub Pages alone cannot hold shared, authoritative multiplayer state.

The room service runs in a Cloudflare Worker with D1. `engine.mjs` contains the deterministic game rules apart from shuffle/ID generation; `server/server.mjs` applies authentication, room expiry, and optimistic SQL revision checks. Server timestamps decide when turns end. Polling updates views approximately once a second during play and every two seconds in the lobby.

Each join creates a cryptographically random player capability. The browser keeps it in **sessionStorage**; the database stores its SHA-256 hash. The capability travels in the dedicated `X-Room-Token` header so platform login headers do not intercept it. Raw room state is never returned: `publicView()` projects only the information that player may see. Card/turn identifiers reject stale actions, and action IDs make retried submissions idempotent. Revision checks prevent simultaneous players from overwriting each other.

Room names, player nicknames, settings, custom cards, and game progress are stored by the room service. Rooms expire after 12 hours of inactivity. Expired rows are cleaned up when a new room is created. No accounts, email addresses, microphones, cameras, or analytics are required. Rate limits use short-lived hashes of the source network address.

## Run the frontend

From the repository root:

```bash
python -m http.server 8080
```

Open `http://localhost:8080/monikers/`. The checked-in public service allows localhost and the published GitHub Pages origin. You can instead point `API_BASE` in `config.mjs` at your own service.

## Run tests

Node.js 24 is recommended; the integration tests use its built-in SQLite module.

```bash
node --test monikers/engine.test.mjs monikers/server/server.test.mjs monikers/tests/*.test.mjs
```

The 60 tests cover the three-round lifecycle, exact deck reuse, skips, card privacy, roles, malformed actions, stale/double submissions, concurrent joins, server deadlines, custom cards, drafting, reconnecting, and host changes. The stress suite simulates 250 six-player games and includes delayed-response and storage-failure regression tests.

See [the six-player stress-test report](./STRESS-TEST.md) for live concurrency results, browser checks, fixes, and the bounded production-test harness.

## Host your own room service

`server/worker.mjs` is a standalone Cloudflare Worker entry point using the same deployed handler. Install the official Wrangler CLI, create a D1 database, and copy the returned binding ID into `server/wrangler.example.jsonc` (rename it `wrangler.jsonc`). Apply `server/schema.sql` with Wrangler D1 execute, then deploy the Worker. Add your frontend's exact origin to `ORIGINS` in `server/server.mjs`, and update the frontend `API_BASE`.

The live deployment uses the Sites Vinext adapter around the same handler. The portable Worker source here avoids requiring that adapter to self-host the game.

## Design and license

The GPT Image concept and production card-character artwork informed the final interface. See [DESIGN.md](./DESIGN.md) for the art direction and generation prompts. The functioning interface is real HTML/CSS/JS, not an image of controls.

Original project code and written card content are released under the MIT license in this folder. The generated illustration is included for use with the project. Monikers is a trademark of its respective owner; its commercial card text and artwork are not included.
