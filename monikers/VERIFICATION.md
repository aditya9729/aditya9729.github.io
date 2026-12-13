# Release verification

Verified on December 12, 2026 (Eastern time).

- 17 rules-engine tests passed.
- 15 HTTP/storage integration tests passed against real SQLite, including concurrent joins and duplicate score submissions.
- A production HTTP playthrough completed all three rounds with the exact same 20 card IDs and titles: 60 confirmed answers, 117 expected points, matching team and round totals.
- Production checks covered cross-origin requests, four independent sessions, readiness, answer privacy, unauthorized actions, stale actions, retries, skips, rotation, reconnect, and successful room closure.
- A separate four-player browser test used the published GitHub Pages frontend and a 390px phone preview: create/join, readiness, settings, shared countdown, private card views, scoring, undo, skip, pause/resume, reload recovery, invite copying, and leaving all worked.
- Mobile layout inspection found and fixed an illustration that extended into the room form. The revised page has no horizontal overflow at the checked 390px layout.

A player session originally collided with the hosting gateway's standard Authorization header. The released app uses its own X-Room-Token header; both production and browser tests verified this fix.

This verifies the listed flows, not a guarantee of universal browser/device coverage or unlimited concurrency. The configured room limit is 20 players; the largest concurrent integration test used eight joins.

## Six-player stress verification — December 13, 2026

- 60 automated tests passed, including 250 simulated six-player games, 750 rounds, 59,438 transitions, and 20,766 rejected adversarial actions.
- The bounded production run completed 259 HTTP requests with a maximum of six in flight: 254 successes and five expected stale-card rejections; no unexpected errors or cleanup failures.
- A 67.06-second mixed-action/polling soak completed 111 requests without lost cards, score drift, leaked current answers, or polling failures.
- All six players took clue-giver turns; the same 20 cards appeared in all three rounds. The final 114 points matched independent scoring, and six simultaneous reconnects restored the results.
- A separate six-player browser room passed simultaneous joins and draft submissions, a matching countdown, hidden answers, refresh while paused, host/giver departure, host transfer, and continued play.
- Regression checks reproduced and fixed delayed polling responses crossing room sessions, an unreachable player after a failed credential write, keyboard focus loss when selecting draft cards, and mobile overflow with long custom text or enlarged fonts.
- Narrow-layout retests checked a 320px frame (305px usable width with scrollbar), including 200% root text in the lobby and draft. Long custom text no longer expanded the page; keyboard selection retained focus.
- All created test participants left their rooms successfully.
- After publishing backend v1.0.1, a focused six-session production retest passed all 25 requests, including simultaneous joins, authenticated reads, readiness, game start, and room cleanup.

See [STRESS-TEST.md](./STRESS-TEST.md) and its linked machine-readable results for exact scope and reproduction commands. The HTTP run measures one six-player room; it is not a maximum-capacity, geographic-latency, or device-compatibility certification.

## GitHub support update — December 13, 2026

- Added direct repository star links in the header and footer, with an optional, dismissible support card below the final game scores.
- Verified the displayed count against the actual public GitHub repository count. The separate enhancement module validates responses, caches verified counts for 15 minutes, and hides unavailable counts without blocking play.
- Focused module checks covered real zero and positive counts, multiple badges, fresh and expired caches, blocked browser storage, malformed responses, the wrong repository, API rejection, offline failures, and the five-second timeout.
- The four existing asynchronous frontend regression tests passed after integration; both JavaScript modules passed syntax checks.
- Browser checks covered 320px and 390px phone frames and a 1440px desktop frame. The home screen had no horizontal overflow at the checked widths, including 200% root text at 320px. Testing also identified and fixed pre-existing home-screen overflow from enlarged headings and round labels.
- A local final-score fixture exercised the real finished-screen renderer and click handler. The support card stayed within the narrow frame, **Maybe later** removed it, focus returned to **Run it back**, and dismissal persisted after refresh in that tab.
- The links open the existing repository in a new tab. GitHub handles sign-in and starring; the game does not automatically star the repository, change counts on clicks, or require a star to play.

This frontend-only update does not change room storage, game rules, or the multiplayer service. The end-of-game visual fixture was local QA data and is not included in the published files.
