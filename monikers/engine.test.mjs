import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, joinGame, applyAction, advanceTime, publicView, GameError } from './engine.mjs';

const NOW = 1900000000000;
function room(settings = {}) {
  const state = createGame({ code: 'ABC234', hostId: 'host', hostName: 'Aditya', settings: { deckSize: 20, ...settings }, now: NOW });
  for (const [id, name] of [['two', 'Mina'], ['three', 'Sam'], ['four', 'Jay']]) joinGame(state, { id, name, now: NOW });
  return state;
}
function readyAndStart(state, now = NOW + 100) {
  for (const player of state.players) applyAction(state, player.id, { type: 'ready', ready: true }, now);
  applyAction(state, state.hostId, { type: 'start' }, now);
  return state;
}
function begin(state, now = NOW + 200) {
  applyAction(state, state.turn.giverId, { type: 'begin-turn', turnId: state.turn.id }, now);
  return state;
}
function cardAction(state, type, now = NOW + 300) {
  return applyAction(state, state.turn.giverId, { type, turnId: state.turn.id, currentCardId: state.queue[0] }, now);
}
function rejects(fn, code) { assert.throws(fn, error => error instanceof GameError && (!code || error.code === code)); }

test('room validates membership, readiness, balanced teams, and host-only setup', () => {
  const state = room();
  assert.deepEqual(state.players.map(player => player.team), [0, 1, 0, 1]);
  rejects(() => applyAction(state, 'two', { type: 'settings', settings: { duration: 90 } }, NOW), 'host_only');
  rejects(() => applyAction(state, 'host', { type: 'start' }, NOW));
  rejects(() => joinGame(state, { id: 'extra', name: 'aditya', now: NOW }), 'name_taken');
  rejects(() => applyAction(state, 'outsider', { type: 'ready', ready: true }, NOW), 'not_in_room');
  for (const player of state.players) applyAction(state, player.id, { type: 'ready', ready: true }, NOW);
  applyAction(state, 'two', { type: 'team', team: 0 }, NOW);
  rejects(() => applyAction(state, 'host', { type: 'start' }, NOW));
  applyAction(state, 'two', { type: 'team', team: 1 }, NOW);
  readyAndStart(state);
  assert.equal(state.phase, 'ready');
  assert.equal(state.deck.length, 20);
  rejects(() => joinGame(state, { id: 'late', name: 'Late', now: NOW }), 'wrong_phase');
});

test('validates configuration and never accepts arbitrary scoring or unsafe types', () => {
  rejects(() => room({ duration: 0 }));
  rejects(() => room({ duration: '60' }));
  rejects(() => room({ packs: [] }));
  rejects(() => room({ packs: ['unknown'] }));
  rejects(() => room({ scoring: '999999' }));
  rejects(() => room({ soundEffects: 'yes' }));
  rejects(() => room({ arbitrary: true }));
  const state = room();
  for (const player of state.players) applyAction(state, player.id, { type: 'ready', ready: true }, NOW);
  applyAction(state, 'host', { type: 'settings', settings: { duration: 45 } }, NOW);
  assert.equal(state.players[0].ready, true);
  assert.equal(state.players.slice(1).every(player => !player.ready), true);
});

test('personalized views expose active card only to clue giver, never a whole deck', () => {
  const state = readyAndStart(room());
  const giver = state.turn.giverId;
  assert.equal(publicView(state, giver, NOW).currentCard, null, 'No preview before the clock starts');
  begin(state);
  const giverView = publicView(state, giver, NOW + 250);
  assert.equal(giverView.currentCard.id, state.queue[0]);
  for (const player of state.players.filter(player => player.id !== giver)) {
    const view = publicView(state, player.id, NOW + 250);
    assert.equal(view.currentCard, null);
    assert.equal('deck' in view, false);
    assert.equal('queue' in view, false);
    const payload = JSON.stringify(view);
    for (const card of state.deck) assert.equal(payload.includes(card.id), false, 'No hidden card IDs');
  }
  giverView.teams[0].score = 100000;
  giverView.settings.packs.length = 0;
  assert.equal(state.teams[0].score, 0, 'Views cannot mutate trusted state');
  assert.ok(state.settings.packs.length);
});

test('only giver can score and stale/double card commands cannot award extra points', () => {
  const state = begin(readyAndStart(room()));
  const giver = state.turn.giverId;
  const currentCardId = state.queue[0];
  const turnId = state.turn.id;
  rejects(() => applyAction(state, 'two', { type: 'got-it', currentCardId, turnId }, NOW + 300), 'giver_only');
  rejects(() => applyAction(state, giver, { type: 'got-it', currentCardId }, NOW + 300), 'stale_turn');
  const expected = state.deck.find(card => card.id === currentCardId).points;
  applyAction(state, giver, { type: 'got-it', currentCardId, turnId }, NOW + 300);
  assert.equal(state.teams[0].score, expected);
  assert.equal(state.teams[0].roundScores[0], expected);
  rejects(() => applyAction(state, giver, { type: 'got-it', currentCardId, turnId }, NOW + 301), 'stale_card');
  assert.equal(state.teams[0].score, expected);
  rejects(() => applyAction(state, giver, { type: 'got-it', currentCardId: state.queue[0], turnId: 'old-turn' }, NOW + 302), 'stale_turn');
});

test('skips stay out of the current turn and all-skipped ends turn rather than round', () => {
  const state = begin(readyAndStart(room()));
  const starting = new Set(state.queue);
  const first = state.queue[0];
  cardAction(state, 'skip');
  assert.equal(state.queue.includes(first), false);
  assert.equal(state.turn.skipped.includes(first), true);
  assert.equal(publicView(state, state.hostId, NOW + 301).remainingCount, 20);
  while (state.phase === 'playing') cardAction(state, 'skip');
  assert.equal(state.phase, 'turn-end');
  assert.equal(state.round, 1);
  assert.equal(state.teams[0].score, 0);
  assert.equal(state.lastTurn.skippedCount, 20);
  assert.deepEqual(new Set(state.queue), starting);
  applyAction(state, state.hostId, { type: 'next-turn' }, NOW + 400);
  assert.equal(state.turn.team, 1);
  begin(state, NOW + 500);
  assert.equal(state.turn.skipped.length, 0);
});

test('correct answers plus skipped cards preserve exact deck accounting', () => {
  const state = begin(readyAndStart(room()));
  const original = new Set(state.queue);
  const skipped = state.queue[0]; cardAction(state, 'skip');
  const scored = state.queue[0]; cardAction(state, 'got-it');
  applyAction(state, state.hostId, { type: 'end-turn', turnId: state.turn.id }, NOW + 400);
  assert.equal(state.queue.length, 19);
  assert.equal(new Set(state.queue).size, state.queue.length);
  assert.ok(state.queue.includes(skipped));
  assert.equal(state.queue.includes(scored), false);
  assert.deepEqual(new Set([...state.queue, ...state.lastTurn.cards.map(card => card.id)]), original);
  assert.equal(state.lastTurn.cards[0].id, scored);
});

test('undo restores one scored card, scores, and counts without losing skipped cards', () => {
  const state = begin(readyAndStart(room()));
  const first = state.queue[0]; cardAction(state, 'got-it');
  const skipped = state.queue[0]; cardAction(state, 'skip');
  assert.ok(state.turn.points > 0);
  applyAction(state, state.turn.giverId, { type: 'undo', turnId: state.turn.id }, NOW + 400);
  assert.equal(state.queue[0], first);
  assert.equal(state.turn.points, 0);
  assert.equal(state.teams[0].score, 0);
  assert.equal(state.teams[0].roundScores[0], 0);
  assert.deepEqual(state.turn.skipped, [skipped]);
  assert.equal(new Set([...state.queue, ...state.turn.skipped]).size, 20);
  rejects(() => applyAction(state, state.turn.giverId, { type: 'undo', turnId: state.turn.id }, NOW + 401));
});

test('server deadline ends turn even without a client action and prevents late scoring', () => {
  const state = begin(readyAndStart(room()), NOW + 200);
  const deadline = state.turn.endsAt;
  const command = { type: 'got-it', turnId: state.turn.id, currentCardId: state.queue[0] };
  advanceTime(state, deadline - 1);
  assert.equal(state.phase, 'playing');
  rejects(() => applyAction(state, state.turn.giverId, command, deadline), 'wrong_phase');
  assert.equal(state.phase, 'turn-end');
  assert.equal(state.lastTurn.reason, 'time');
  assert.equal(state.teams[0].score, 0);
  assert.equal(state.queue.length, 20);
});

test('pause hides card and freezes authoritative remaining time; only host resumes', () => {
  const state = begin(readyAndStart(room()));
  applyAction(state, state.hostId, { type: 'pause', turnId: state.turn.id }, NOW + 10200);
  assert.equal(state.turn.remainingMs, 50000);
  assert.equal(publicView(state, state.turn.giverId, NOW + 500000).currentCard, null);
  advanceTime(state, NOW + 500000);
  assert.equal(state.phase, 'playing');
  rejects(() => applyAction(state, 'two', { type: 'resume', turnId: state.turn.id }, NOW + 500000), 'host_only');
  applyAction(state, state.hostId, { type: 'resume', turnId: state.turn.id }, NOW + 500000);
  assert.equal(state.turn.endsAt, NOW + 550000);
  assert.ok(publicView(state, state.turn.giverId, NOW + 500001).currentCard);
});

test('three rounds reuse exactly the same deck, track scores, and choose losing starter', () => {
  const state = readyAndStart(room());
  const deckIds = new Set(state.deck.map(card => card.id));
  const deckPoints = state.deck.reduce((sum, card) => sum + card.points, 0);
  for (let round = 1; round <= 3; round++) {
    assert.equal(state.round, round);
    assert.deepEqual(new Set(state.queue), deckIds);
    begin(state, NOW + round * 1000);
    while (state.phase === 'playing') cardAction(state, 'got-it', NOW + round * 1000 + 100);
    if (round < 3) {
      assert.equal(state.phase, 'round-end');
      applyAction(state, state.hostId, { type: 'next-round' }, NOW + round * 1000 + 500);
      if (round === 1) assert.equal(state.turn.team, 1, 'Trailing team starts round 2');
    }
  }
  assert.equal(state.phase, 'finished');
  assert.equal(state.teams.reduce((sum, team) => sum + team.score, 0), deckPoints * 3);
  for (const team of state.teams) assert.equal(team.score, team.roundScores.reduce((a, b) => a + b, 0));
  assert.deepEqual(state.winner.teamIds, [0]);
  assert.equal(state.winner.tied, false);
  assert.equal(publicView(state, state.hostId, NOW + 4000).currentCard, null);
  applyAction(state, state.hostId, { type: 'rematch' }, NOW + 5000);
  assert.equal(state.phase, 'lobby');
  assert.equal(state.players.length, 4);
  assert.equal(state.teams.every(team => team.score === 0), true);
});

test('simple scoring uses one per card in private cards, scores, and recaps', () => {
  const state = begin(readyAndStart(room({ scoring: 'simple' })));
  assert.equal(publicView(state, state.turn.giverId, NOW + 250).currentCard.points, 1);
  cardAction(state, 'got-it'); cardAction(state, 'got-it');
  assert.equal(state.turn.points, 2);
  applyAction(state, state.hostId, { type: 'end-turn' }, NOW + 500);
  assert.equal(state.lastTurn.cards.every(card => card.points === 1), true);
});

test('custom cards are validated, owner controlled, and removing one preserves all others', () => {
  const state = room();
  applyAction(state, 'two', { type: 'add-card', title: 'Our group chat', description: 'Ninety unread messages.', points: 3 }, NOW);
  applyAction(state, 'three', { type: 'add-card', title: 'That one neighbour', points: 2 }, NOW);
  const firstId = state.customCards[0].id;
  const otherId = state.customCards[1].id;
  rejects(() => applyAction(state, 'three', { type: 'remove-card', cardId: firstId }, NOW), 'card_owner_only');
  rejects(() => applyAction(state, 'two', { type: 'add-card', title: 'Bad points', points: 999 }, NOW));
  rejects(() => applyAction(state, 'two', { type: 'add-card', title: 'x'.repeat(61) }, NOW));
  applyAction(state, 'two', { type: 'remove-card', cardId: firstId }, NOW);
  assert.deepEqual(state.customCards.map(card => card.id), [otherId]);
  readyAndStart(state);
  assert.ok(state.deck.some(card => card.id === otherId), 'Custom cards are guaranteed in the deck');
  assert.equal(state.deck.length, 20);
});

test('draft hands are disjoint, private, exact-size, and produce the configured shared deck', () => {
  const state = room({ selection: 'draft', deckSize: 40 });
  applyAction(state, 'host', { type: 'add-card', title: 'The impossible parking spot', points: 4 }, NOW);
  const customId = state.customCards[0].id;
  readyAndStart(state);
  assert.equal(state.phase, 'draft');
  const allIds = Object.values(state.draft.hands).flatMap(hand => hand.ids);
  assert.equal(new Set(allIds).size, allIds.length);
  const chosen = new Set([customId]);
  for (const player of [...state.players]) {
    const view = publicView(state, player.id, NOW + 200);
    assert.equal(view.draft.hand.length, state.draft.hands[player.id].ids.length);
    const otherIds = Object.entries(state.draft.hands).filter(([id]) => id !== player.id).flatMap(([, hand]) => hand.ids);
    const serialized = JSON.stringify(view);
    for (const id of otherIds) assert.equal(serialized.includes(id), false);
    rejects(() => applyAction(state, player.id, { type: 'draft-select', cardIds: otherIds.slice(0, view.draft.required) }, NOW + 300));
    const ids = view.draft.hand.slice(0, view.draft.required).map(card => card.id);
    ids.forEach(id => chosen.add(id));
    applyAction(state, player.id, { type: 'draft-select', cardIds: ids }, NOW + 400);
  }
  assert.equal(state.phase, 'ready');
  assert.equal(state.deck.length, 40);
  assert.deepEqual(new Set(state.deck.map(card => card.id)), chosen);
});

test('team turns alternate and clue-givers rotate within each team', () => {
  const state = readyAndStart(room());
  const givers = [];
  const teamIds = [];
  for (let count = 0; count < 5; count++) {
    givers.push(state.turn.giverId); teamIds.push(state.turn.team);
    begin(state, NOW + 1000 * (count + 1));
    applyAction(state, state.hostId, { type: 'end-turn' }, NOW + 1000 * (count + 1) + 100);
    applyAction(state, state.hostId, { type: 'next-turn' }, NOW + 1000 * (count + 1) + 200);
  }
  assert.deepEqual(teamIds, [0, 1, 0, 1, 0]);
  assert.deepEqual(givers, ['host', 'two', 'three', 'four', 'host']);
});

test('host takeover requires real inactivity; leaving transfers host and revokes membership', () => {
  const state = room();
  rejects(() => applyAction(state, 'two', { type: 'claim-host' }, NOW + 89999), 'host_present');
  applyAction(state, 'two', { type: 'claim-host' }, NOW + 90001);
  assert.equal(state.hostId, 'two');
  rejects(() => applyAction(state, 'host', { type: 'kick', playerId: 'four' }, NOW + 90002), 'host_only');
  applyAction(state, 'two', { type: 'leave' }, NOW + 90003);
  assert.equal(state.hostId, 'host');
  rejects(() => publicView(state, 'two', NOW + 90004), 'not_in_room');
  assert.equal(state.players.length, 3);
});

test('departed clue giver ends safely and empty team returns remaining players to lobby', () => {
  const state = begin(readyAndStart(room()));
  cardAction(state, 'got-it');
  const scored = state.teams[0].score;
  applyAction(state, 'host', { type: 'leave' }, NOW + 400);
  assert.equal(state.phase, 'turn-end');
  assert.equal(state.lastTurn.reason, 'giver-left');
  assert.equal(state.teams[0].score, scored);
  assert.equal(state.hostId, 'two');
  applyAction(state, 'two', { type: 'kick', playerId: 'three' }, NOW + 500);
  assert.equal(state.phase, 'lobby');
  assert.match(state.notice, /team is empty/);
  assert.equal(state.teams.every(team => team.score === 0), true);
});

test('leaving during draft returns to clean lobby rather than deadlocking selection', () => {
  const state = readyAndStart(room({ selection: 'draft' }));
  assert.equal(state.phase, 'draft');
  applyAction(state, 'two', { type: 'leave' }, NOW + 300);
  assert.equal(state.phase, 'lobby');
  assert.equal(state.draft, null);
  assert.equal(state.players.length, 3);
});
