# NAME DROP — visual direction

**Big clues. Bad acting.** A game-night poster brought to life: acid lime, deep violet, tangerine, warm ivory, confident black outlines, oversized Lilita One display type, and friendly DM Sans controls. Card friends smile, panic, wink, and laugh, giving the game a memorable visual identity. Gameplay keeps the answer, timer, and two main controls dominant.

The UI was developed from a **GPT Image** concept using the built-in image-generation tool. A second generation produced the transparent illustration in `hero-art.png`; the final art is incorporated directly into the homepage. Buttons, cards, navigation, and timers are implemented in accessible HTML/CSS/JavaScript.

## Concept prompt

> Use case: ui-mockup. Create a polished, engaging art direction concept board for NAME DROP, an online Monikers-style party game. Present one cohesive visual system in a landscape composition: large desktop home screen at left, mobile live game screen at right. Visual style: cool independent game-night poster meets contemporary playful editorial design, restrained neo-brutalist black keylines, oversized rounded heavy typography, vibrant acid lime, deep violet, tangerine accents, warm off-white. Not generic SaaS. Homepage title NAME DROP, headline 'Big clues. Bad acting.', create room and join room actions, a stack of expressive illustrated anthropomorphic playing cards with arms and faces, confetti squiggles. Mobile game screen shows a beautiful oversized card, 'ONE WORD', timer '00:42', big 'Got it!' and 'Skip' controls. Supporting small round chips 'Describe', 'One word', 'Charades'. High-end cohesive visual hierarchy, generous space, cheerful slightly absurd art, readable text. This is design exploration to guide a real web game, not final functional UI. No existing brand logos, no copied Monikers artwork, no photorealistic people.

## Production illustration prompt

The generated concept was supplied as the visual reference, with transparent background enabled.

> Use case: stylized-concept. Create the final hero illustration asset for the real NAME DROP web game, matching the playful card characters from this reference design. ONLY the four anthropomorphic playing-card friends and a few confetti squiggles, isolated on a genuinely transparent background. No UI, no phone, no text, no letters, no screenshot borders. The front card is warm ivory wearing black sunglasses laughing; behind it lime laughing card, orange surprised card, violet winking card. Black thick confident outlines, white cartoon gloves, jaunty legs with sneakers, bold flat lime #d4f934 and violet #7446ed and orange #ff8d3b, high-end playful hand-drawn editorial style with subtle tactile grain. Balanced square composition, all characters complete inside frame with 6% empty margin, tight cheerful group, subtle violet oval shadow underneath. Crisp simple shapes legible at 480px wide. Keep the character identities and graphic visual language from reference.

## Interaction choices

- Create/join are always the two clear entry points; signup is unnecessary.
- Rooms put the code and sharing controls near the teams, ready status, and host settings.
- A personalized server view hides the answer from everyone except the active clue giver.
- Round intros make the restriction tangible before the timer starts.
- The How to play card remains accessible throughout the game and uses Santa Claus across all three examples.
- Lime and violet identify teams; text labels and numbers preserve meaning without relying on color alone.
- Motion and sound are optional embellishments; reduced-motion preference is respected and sound begins off.
