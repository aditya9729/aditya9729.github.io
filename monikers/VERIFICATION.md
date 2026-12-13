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
