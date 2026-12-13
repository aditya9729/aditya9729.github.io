import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, joinGame, applyAction, advanceTime, publicView, GameError } from '../engine.mjs';

// Six players, independently tracked scores, and repeatable action choices.
// The production engine still supplies its own cryptographic card shuffle.
const BASE = 1_900_000_000_000;
function random(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
function room(settings = {}) {
  const state = createGame({ code: 'QA2345', hostId: 'qa0', hostName: 'QA Zero', now: BASE,
    settings: { deckSize: 20, ...settings } });
  for (let i = 1; i < 6; i++) joinGame(state, { id: `qa${i}`, name: `QA Player ${i}`, now: BASE });
  return state;
}
function start(state, now = BASE + 1) {
  for (const player of state.players) applyAction(state, player.id, { type: 'ready', ready: true }, now);
  applyAction(state, state.hostId, { type: 'start' }, now);
}
function act(state, actor, type, now, fields = {}) {
  return applyAction(state, actor, { type, turnId: state.turn?.id, ...fields }, now);
}
function expectError(fn, code) {
  assert.throws(fn, error => error instanceof GameError && (!code || error.code === code));
}
function card(state, type, now) {
  return act(state, state.turn.giverId, type, now, { currentCardId: state.queue[0] });
}

test('250 six-player games preserve every card and score through randomized turns', t => {
  let operations = 0, rejected = 0, pauses = 0, expired = 0;
  for (let seed = 1; seed <= 250; seed++) {
    const rng = random(seed);
    const state = room({ deckSize: seed % 5 === 0 ? 60 : 20, duration: seed % 2 ? 30 : 60,
      scoring: seed % 3 ? 'classic' : 'simple' });
    start(state);
    const original = new Set(state.deck.map(c => c.id));
    const value = new Map(state.deck.map(c => [c.id, state.settings.scoring === 'simple' ? 1 : c.points]));
    const earned = [new Map(), new Map(), new Map()];
    let now = BASE + 2, steps = 0;
    function invariant() {
      const label = `seed=${seed} step=${steps} phase=${state.phase}`;
      assert.deepEqual(new Set(state.deck.map(c => c.id)), original, `${label}: persistent deck`);
      assert.equal(new Set(state.queue).size, state.queue.length, `${label}: queue duplicates`);
      const activeSkipped = state.phase === 'playing' ? state.turn.skipped : [];
      const roundEarned = earned[state.round - 1];
      const all = [...state.queue, ...activeSkipped, ...roundEarned.keys()];
      assert.equal(all.length, original.size, `${label}: total card count`);
      assert.deepEqual(new Set(all), original, `${label}: conserved card identities`);
      for (const team of state.teams) {
        const expectedRounds = earned.map(round => [...round].reduce((sum, [id, owner]) => sum + (owner === team.id ? value.get(id) : 0), 0));
        assert.deepEqual(team.roundScores, expectedRounds, `${label}: independently tracked round scores`);
        assert.equal(team.score, expectedRounds.reduce((a, b) => a + b, 0), `${label}: total score`);
        assert.ok(team.score >= 0, `${label}: nonnegative scores`);
      }
      for (const player of state.players) {
        const view = publicView(state, player.id, now);
        const canSee = state.phase === 'playing' && !state.turn.paused && player.id === state.turn.giverId;
        assert.equal(Boolean(view.currentCard), canSee, `${label}: private card visibility`);
        if (canSee) assert.equal(view.currentCard.id, state.queue[0]);
        assert.equal('queue' in view, false);
        assert.equal('deck' in view, false);
        assert.equal(view.remainingCount, state.queue.length + activeSkipped.length);
      }
    }
    while (state.phase !== 'finished' && steps++ < 3000) {
      now += 1 + Math.floor(rng() * 100);
      advanceTime(state, now);
      if (state.phase === 'ready') act(state, state.turn.giverId, 'begin-turn', now);
      else if (state.phase === 'turn-end') act(state, state.hostId, 'next-turn', now);
      else if (state.phase === 'round-end') act(state, state.hostId, 'next-round', now);
      else if (state.phase === 'playing') {
        if (rng() < .16) {
          const outsider = state.players.find(p => p.id !== state.turn.giverId).id;
          const before = JSON.stringify(state);
          expectError(() => act(state, outsider, 'got-it', now, { currentCardId: state.queue[0] }), 'giver_only');
          expectError(() => act(state, state.turn.giverId, 'got-it', now,
            { turnId: 'obsolete-turn', currentCardId: state.queue[0] }), 'stale_turn');
          expectError(() => act(state, state.turn.giverId, 'got-it', now,
            { currentCardId: 'obsolete-card' }), 'stale_card');
          assert.equal(JSON.stringify(state), before, `seed=${seed}: invalid actions mutated the game`);
          rejected += 3;
        }
        const choice = rng();
        if (choice < .53 || (steps > 1500 && choice < .9)) {
          const id = state.queue[0], team = state.turn.team;
          card(state, 'got-it', now); earned[state.round - 1].set(id, team);
        } else if (choice < .71) card(state, 'skip', now);
        else if (choice < .77 && state.turn.guessed.length) {
          const id = state.turn.guessed.at(-1);
          act(state, state.turn.giverId, 'undo', now); earned[state.round - 1].delete(id);
        } else if (choice < .84) {
          const remaining = state.turn.endsAt - now;
          act(state, state.hostId, 'pause', now); pauses++;
          now += 900_000; advanceTime(state, now);
          assert.equal(state.phase, 'playing'); assert.equal(state.turn.remainingMs, remaining);
          invariant();
          act(state, state.hostId, 'resume', now);
          assert.equal(state.turn.endsAt, now + remaining);
        } else if (choice < .92) act(state, state.hostId, 'end-turn', now);
        else {
          now = state.turn.endsAt;
          advanceTime(state, now); expired++;
          assert.equal(state.lastTurn.reason, 'time');
        }
      }
      operations++; invariant();
    }
    assert.equal(state.phase, 'finished', `seed=${seed} did not finish`);
    for (const round of earned) assert.deepEqual(new Set(round.keys()), original);
    const expectedTotal = [...value.values()].reduce((a, b) => a + b, 0) * 3;
    assert.equal(state.teams.reduce((sum, team) => sum + team.score, 0), expectedTotal);
    const best = Math.max(...state.teams.map(team => team.score));
    assert.deepEqual(state.winner.teamIds, state.teams.filter(team => team.score === best).map(team => team.id));
  }
  t.diagnostic(JSON.stringify({ games: 250, playersPerGame: 6, rounds: 750, stateTransitions: operations,
    rejectedAdversarialActions: rejected, pauseResumeCycles: pauses, forcedTimeouts: expired }));
});

test('six-player custom drafts preserve exact ownership, uniqueness and selection counts', () => {
  for (const customCount of [0, 1, 7, 19, 20, 21, 30]) {
    for (const selection of ['quick', 'draft']) {
      const state = room({ selection, deckSize: 20, packs: ['chaos'] });
      for (let i = 0; i < customCount; i++) {
        act(state, `qa${Math.floor(i / 5)}`, 'add-card', BASE + i + 1,
          { title: `Private joke ${i}`, points: (i % 4) + 1 });
      }
      const originals = new Set(state.customCards.map(c => c.id));
      start(state, BASE + 100);
      if (state.phase === 'draft') {
        const ids = Object.values(state.draft.hands).flatMap(h => h.ids);
        assert.equal(new Set(ids).size, ids.length);
        assert.equal(Object.values(state.draft.hands).reduce((sum, h) => sum + h.required, 0), Math.max(0, 20 - customCount));
        for (const player of state.players) {
          if (state.phase !== 'draft') break;
          const hand = state.draft.hands[player.id];
          if (hand.submitted) continue;
          const view = publicView(state, player.id, BASE + 101);
          assert.equal(view.draft.required, hand.required);
          const other = Object.entries(state.draft.hands).find(([id, h]) => id !== player.id && h.ids.length)?.[1];
          if (other && hand.required) expectError(() => act(state, player.id, 'draft-select', BASE + 102,
            { cardIds: [other.ids[0], ...hand.ids.slice(1, hand.required)] }));
          act(state, player.id, 'draft-select', BASE + 103, { cardIds: hand.ids.slice(0, hand.required) });
        }
      }
      assert.equal(state.phase, 'ready');
      assert.equal(state.deck.length, Math.max(20, customCount));
      assert.equal(new Set(state.deck.map(c => c.id)).size, state.deck.length);
      for (const id of originals) assert.ok(state.deck.some(c => c.id === id));
    }
  }
});

test('six-player rotation reaches every participant before repeating', () => {
  const state = room(); start(state);
  const order = [];
  for (let i = 0; i < 12; i++) {
    order.push(state.turn.giverId);
    act(state, state.turn.giverId, 'begin-turn', BASE + i * 100 + 10);
    act(state, state.hostId, 'end-turn', BASE + i * 100 + 20);
    act(state, state.hostId, 'next-turn', BASE + i * 100 + 30);
  }
  assert.deepEqual(order, ['qa0', 'qa1', 'qa2', 'qa3', 'qa4', 'qa5', 'qa0', 'qa1', 'qa2', 'qa3', 'qa4', 'qa5']);
});

test('host departure and giver removal preserve scoring and a playable next turn', () => {
  for (const paused of [false, true]) {
    const state = room(); start(state);
    act(state, 'qa0', 'begin-turn', BASE + 10);
    card(state, 'got-it', BASE + 20); card(state, 'skip', BASE + 30);
    const expected = state.teams[0].score;
    if (paused) act(state, 'qa0', 'pause', BASE + 40);
    act(state, 'qa0', 'leave', BASE + 50);
    assert.equal(state.hostId, 'qa1'); assert.equal(state.phase, 'turn-end');
    assert.equal(state.teams[0].score, expected); assert.equal(state.queue.length, 19);
    assert.equal(state.lastTurn.reason, 'giver-left');
    expectError(() => publicView(state, 'qa0', BASE + 60), 'not_in_room');
    act(state, 'qa1', 'next-turn', BASE + 70);
    act(state, state.turn.giverId, 'begin-turn', BASE + 80);
    card(state, 'got-it', BASE + 90);
    assert.equal(state.turn.guessed.length, 1);
  }
});

test('removing a waiting giver replaces that giver; removing empty teams resets safely', () => {
  const state = room(); start(state);
  act(state, 'qa0', 'leave', BASE + 10);
  assert.equal(state.phase, 'ready'); assert.equal(state.hostId, 'qa1');
  assert.ok(['qa2', 'qa4'].includes(state.turn.giverId));
  act(state, state.hostId, 'kick', BASE + 20, { playerId: 'qa2' });
  act(state, state.hostId, 'kick', BASE + 30, { playerId: 'qa4' });
  assert.equal(state.phase, 'lobby'); assert.equal(state.turn, null);
  assert.equal(state.deck.length, 0); assert.equal(state.teams.reduce((s, t) => s + t.score, 0), 0);
});

test('draft departure clears hands and removed-player custom cards without losing others', () => {
  const state = room({ selection: 'draft' });
  for (const player of state.players) act(state, player.id, 'add-card', BASE + 1,
    { title: `Joke by ${player.id}`, points: 2 });
  start(state, BASE + 2);
  const first = state.draft.hands.qa0;
  act(state, 'qa0', 'draft-select', BASE + 3, { cardIds: first.ids.slice(0, first.required) });
  act(state, 'qa0', 'leave', BASE + 4);
  assert.equal(state.hostId, 'qa1'); assert.equal(state.phase, 'lobby'); assert.equal(state.draft, null);
  assert.equal(state.customCards.length, 5); assert.equal(state.customCards.some(c => c.authorId === 'qa0'), false);
  start(state, BASE + 5);
  assert.equal(state.phase, 'draft'); assert.equal(Object.keys(state.draft.hands).length, 5);
});

test('host loss can recover a paused room without awarding or losing points', () => {
  const state = room(); start(state);
  act(state, 'qa0', 'begin-turn', BASE + 10);
  card(state, 'got-it', BASE + 20);
  act(state, 'qa0', 'pause', BASE + 1000);
  const points = state.teams[0].score;
  expectError(() => act(state, 'qa1', 'claim-host', BASE + 91000), 'host_present');
  act(state, 'qa1', 'claim-host', BASE + 91001);
  act(state, 'qa1', 'resume', BASE + 92000);
  assert.equal(state.turn.endsAt, BASE + 92000 + 59010);
  assert.equal(state.teams[0].score, points);
  expectError(() => act(state, 'qa0', 'kick', BASE + 92001, { playerId: 'qa2' }), 'host_only');
});

test('all remaining participants can leave without a stuck or orphaned game', () => {
  for (const phase of ['lobby', 'draft', 'ready', 'playing']) {
    const state = room({ selection: phase === 'draft' ? 'draft' : 'quick' });
    if (phase !== 'lobby') start(state);
    if (phase === 'playing') act(state, state.turn.giverId, 'begin-turn', BASE + 10);
    for (const player of [...state.players]) act(state, player.id, 'leave', BASE + 20);
    assert.equal(state.closed, true); assert.equal(state.hostId, null); assert.equal(state.players.length, 0);
    assert.equal(state.turn, null); assert.equal(state.deck.length, 0);
    expectError(() => joinGame(state, { id: 'new', name: 'New', now: BASE + 30 }), 'room_closed');
  }
});
