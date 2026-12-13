# NAME DROP — original cards and game-rule notes

`deck.mjs` exports `CARDS` (200 original descriptions, five packs of 40) and `PACKS`.

## Data contract

- A card is `{ id, title, description, points, pack }`.
- `points` is an editorial difficulty estimate from 1 to 4, for classic weighted scoring. It is not copied from a commercial deck.
- A pack is `{ id, name, emoji, description, default }`.
- Pack IDs: `pop`, `chaos`, `legends`, `internet`, `desi`. The Desi party pack is optional by default; all other packs are enabled by default.
- Titles can be familiar people, fictional characters, creatures, objects, or activities. Descriptions are newly written for this project. No commercial card text or artwork has been copied.
- Deck writing may use the same project license as the application. These files contain no imported licensed Monikers content.

## Verified mechanics and version differences

Monikers has changed across editions. The current publisher page advertises an updated edition without point values. The classic rules give individual cards difficulty scores. Make the scoring setting visible; classic points and simple one-point-per-card both fit the familiar experience.

The original printed rule sheet is primary authored material, although the available copy below is a mirror. Its suggested setup deals eight cards and keeps five. A later printed sheet uses ten and keeps five. Both suggest adjusting the choices to assemble a total deck of roughly 40–50 cards. Ten choices / five picks is therefore a reasonable default, with per-player choices adjusted to party size.

### Recommended classic mode

1. Split players into two teams. Secretly deal candidate cards to each player; each picks a smaller set. Combine only chosen cards into one shared deck.
2. Choose a starting team randomly. Rotate clue givers within each team so every teammate gets a turn before someone repeats.
3. On each turn, the clue giver has 60 seconds. Their team can make unlimited guesses. The clue giver marks correctly guessed cards. Opponents do not guess during this turn.
4. The clue giver may skip any number of cards. Skipped cards are set aside until the turn ends, then shuffled back among unguessed cards. Do not immediately recycle a skipped card to the bottom of the live turn queue.
5. Correctly guessed cards leave the round's remaining deck and earn their printed point values (or one per card in simple scoring).
6. Alternate teams after each turn. A round ends only once every card has been correctly guessed. If a player has skipped all remaining cards, their turn ends but the round does not.
7. Round 1 permits words, sounds, and gestures, including the help text, but no part of the answer. Accidentally using part of the answer means skipping that card for the current turn.
8. Round 2 permits exactly one clue word, which can be repeated. No additional words, sounds, or gestures. The chosen word must not be part of the answer.
9. Round 3 uses charades with no spoken words. The older printed rule sheet explicitly allows sound effects. The current edition is commonly presented as silent charades. A visible `Allow sound effects` house-rule toggle can preserve this distinction; silence is the least ambiguous default for remote play.
10. Shuffle the exact same complete set of selected cards for every new round. Familiarity with that set is the central mechanic.
11. The team with the lower total score starts the next round. Break ties by alternating/randomly rather than claiming a publisher-mandated tie procedure; the printed sheet does not specify one.
12. Add scores across all three rounds. The higher total wins; an exact tie may simply be celebrated as a tie.

### Digital handling

- Only the active clue giver receives the current answer during a turn. Everyone sees the shared timer, team, clue-giver identity, and scores.
- Selecting players see only their candidate hand. The combined deck should not be listed to the whole room before Round 1.
- The host controls setup, starting rounds, handling absent players, and a rematch. An active clue giver controls correct/skip/end turn.
- A remote game still needs spoken/video communication. An honest setup line is: “Together in a room? Just play. Playing apart? Keep your favorite video call open.”
- Timers should use a shared server deadline, not independent clients decrementing integers.
- A turn action arriving after its deadline must not award points. Repeated requests need idempotency to avoid duplicate scoring.
- A reconnect restores the same membership and active game without exposing other players' private information.

## Sources inspected, 12 December 2026 (New York)

- Publisher: [CMYK — Monikers product page](https://www.cmyk.games/products/monikers). Confirms one-minute turns, same deck over three clue restrictions, and revised edition with no printed points.
- Publisher: [CMYK — Monikers overview](https://www.cmyk.games/pages/monikers). Confirms the shared-deck three-round structure.
- Original authored classic print-and-play rule sheet, mirrored: [Monikers PnP PDF](https://officialgamerules.org/wp-content/uploads/2025/02/MonikersPnP.pdf). Search-index extraction provided the complete rules page. Direct PDF open did not succeed with the browser retrieval tool.
- Later original authored printed rules, mirrored by a public library: [Monikers Instructions PDF](https://library.livermoreca.gov/home/showpublisheddocument/13396/639009799611370000). Search-index extraction confirms ten-deal/five-pick setup, rotation, round scoring, and reshuffling. Direct PDF retrieval did not succeed.

## Branding and content provenance

The historical print-and-play release carries Creative Commons BY-NC-SA 4.0 and explicitly says derivative projects may not use the Monikers name. This application uses independent writing and a separate NAME DROP identity. Explain the inspiration factually as an “unofficial Monikers-style party game,” credit the original designers Alex Hague and Justin Vickers, and link to the publisher. Do not imply the application is the official digital edition. If any original commercial/print-and-play cards are later imported, review and honor the license attached to that specific source separately.
