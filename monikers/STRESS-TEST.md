# Six-player stress test

Test date: **December 13, 2026, Eastern time**.

Game: https://aditya9729.github.io/monikers/

The test used six roles: live multiplayer/concurrency, randomized game rules, frontend recovery, API permissions and input handling, mobile/accessibility, and browser/release verification. Independent work ran in two waves. All tests used isolated QA rooms and disposable test identities.

## Live room results

The complete production run passed. [Machine-readable result](./tests/reports/six-player-2026-12-13.json).

| Measure | Observed result |
| --- | --- |
| Independent players | 6, balanced 3–3 |
| Maximum concurrent HTTP requests | 6 |
| Total requests | 259 |
| HTTP responses | 248 × 200; 6 × 201; 5 × expected 409 |
| Unexpected failures | 0 |
| Polling failures | 0 |
| Cleanup failures | 0 |
| Mixed-action polling soak | 111 requests over 67.06 seconds |
| Complete game | 3 rounds, 20 identical card IDs in each round |
| Correct answers | 60 |
| Clue givers exercised | All 6 players |
| Final points | 114, split 62–52; independently checked |
| Simultaneous authenticated reconnects | All 6 recovered the finished result |

Five players joined at once without overwriting each other. Concurrent readiness/settings changes preserved the roster. Six retries with the same scoring ID awarded points once. Six distinct requests for one card produced one correct score and five stale-card rejections, as intended.

During the polling soak, each player completed a score → undo → skip cycle while the other five polled. All 20 cards remained available and the net score returned to zero. Guesser responses contained no current answer, and each player's observed revision never moved backward.

All six test players left successfully after the complete game.

### Post-fix production verification

The updated backend was published as **API v1.0.1**. A focused post-deployment run completed **25 requests**, with peak concurrency six: 19 HTTP 200 and six HTTP 201, no unexpected errors, and no cleanup failures. Five simultaneous joins produced six valid sessions balanced 3–3; authenticated reads, readiness, game start, and all six departures passed. This retest targeted the changed join-storage ordering. [Post-fix result](./tests/reports/post-fix-2026-12-13.json).

### Timing interpretation

The script's median HTTP round trip was 3,092.2 ms, p95 3,643.7 ms, and maximum 5,331.8 ms. These values include the execution environment's network path and separate Python urllib connections. They are **not browser interaction latency or isolated server processing time**. The full run took 457.79 seconds.

This was a bounded six-player concurrency and correctness exercise. It did not attempt to exhaust the service or establish maximum room capacity.

## Automated rules and failure checks

**60 tests passed, none failed.**

| Suite | Tests | Main coverage |
| --- | ---: | --- |
| Existing engine tests | 17 | Rules, card privacy, turn deadlines, skip/undo, scores, drafting |
| Existing HTTP/SQLite tests | 15 | Authentication, concurrent joins, duplicate actions, reconnects |
| Engine stress | 8 | 250 six-player games, independent card/score ledgers, departures |
| Frontend recovery regressions | 4 | Delayed success/failure after changing room or player session |
| Permissions/input/storage stress | 16 | All role boundaries, room isolation, malformed payloads, failed join writes |

The randomized engine suite completed **250 games / 750 rounds**, **59,438 transitions**, **20,766 rejected adversarial actions**, **3,800 pause/resume cycles**, and **3,390 forced timeouts**. It checked every card and score against independent ledgers after each transition. Six-player rotation, custom decks, host changes, draft interruption, and cleanup were also tested directly.

The permission suite checked every non-host against host-only actions and every non-giver against giver-only actions. It also covered cross-room credentials, removed players, unknown origins, payload byte limits, hostile nested settings, and HTML-like text through the actual frontend render functions.

## Issues found and fixed

| Issue | Reproduction | Correction and retest |
| --- | --- | --- |
| Old polling responses affected a new room session | Delay a request; leave/rejoin; then deliver the old success, removal error, or network error | Poll responses and errors now require the exact originating room-session object and mutation generation. All three failing regressions now pass; current-session removal still works. |
| Failed join credential write stranded a player | Inject a temporary database failure when inserting a player session | The handler provisions the credential before making the seat visible and cleans it up if joining fails. Failure, retry, full/started room, bad name, and missing/expired room tests pass. This was a controlled local fault injection, not an observed production outage. |
| Selecting a draft card lost keyboard focus | Focus a card and press Space; replacing the main markup discarded the focused node | Stable card IDs let the existing focus restoration find the replacement. Browser retests retained focus and selection, including enlarged text. |
| Narrow layouts overflowed on long custom text and 200% text | Add an uninterrupted 60-character title at 320px; enlarge root text to 200% | Custom text now wraps; narrow headers, panels, settings, and card grids reflow. The usable 305px viewport previously expanded to 925px for the long title; it now remains 305px. Lobby and draft also stayed within that width at 200% text. |

## Browser verification

A separate browser room used six independently authenticated tabs against the live GitHub Pages UI and production API. It checked:

- Five simultaneous joins and ready checks, yielding six distinct players.
- Private draft hands: 60 distinct offered cards across six hands, without overlap; 19 selections plus one custom card formed a 20-card deck.
- Saved draft submission after refresh and five simultaneous remaining submissions.
- The same countdown on all six screens; only the giver showed the current answer.
- Score updates, pause, and simultaneous reloads preserving each player's own identity and paused state.
- Host departure while also giving clues: points remained, the turn ended, a new host inherited controls, and the next team could continue.
- Successful departure of every test participant.

Additional checks used an isolated local copy of the frontend at a 320px frame width, with 100% and 200% root text. This verified the keyboard and long-text fixes without changing real player rooms.

## Run the tests

From the repository root, with Node.js 24 or later:

```bash
node --test monikers/engine.test.mjs monikers/server/server.test.mjs monikers/tests/*.test.mjs
```

The live harness uses only Python's standard library. Run it only against a service you own or are authorized to test:

```bash
python monikers/tests/live-six-player.py \
  --base https://namedrop-rooms-aditya.aditya159907.chatgpt.site/api \
  --soak-seconds 60 \
  --output six-player-results.json
```

The harness limits concurrency to six, caps its request budget, keeps credentials in memory, and cleans up its own participants. It does not read or modify other rooms.

## Scope

These results cover the listed scenarios and the tested browser environment. They do not certify every device/browser, sustained 20-player capacity, or behavior across all geographic networks. No built-in voice/video functionality is included in the app or these tests.
