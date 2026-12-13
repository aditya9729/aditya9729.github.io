import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleRequest } from './server.mjs';

// Exercise the real HTTP handler and its SQL against SQLite. Deliberately yielding
// before each query allows concurrent requests to read the same room revision,
// so the compare-and-swap/idempotency tests exercise actual competing writes.
const ORIGIN = 'https://aditya9729.github.io';
const BASE = 'https://namedrop-rooms-aditya.aditya159907.chatgpt.site';
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function database(t) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  t.after(() => sqlite.close());
  const db = {
    sqlite,
    prepare(sql) {
      const parameters = [];
      return {
        bind(...values) { parameters.splice(0, parameters.length, ...values); return this; },
        async first(column) {
          await tick();
          const result = sqlite.prepare(sql).get(...parameters);
          return result ? (column ? result[column] : result) : null;
        },
        async run() {
          await tick();
          return this.runSync();
        },
        runSync() {
          const result = sqlite.prepare(sql).run(...parameters);
          return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
        },
      };
    },
    async batch(statements) {
      await tick();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return db;
}

async function http(db, path, { method = 'GET', token, body, origin = ORIGIN, raw, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (origin !== null) requestHeaders.Origin = origin;
  if (token) requestHeaders['X-Room-Token'] = token;
  if (body !== undefined || raw !== undefined) requestHeaders['Content-Type'] ||= 'application/json';
  const response = await handleRequest(new Request(`${BASE}${path}`, {
    method,
    headers: requestHeaders,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  }), db);
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text ? JSON.parse(text) : null, text };
}

async function create(db, name = 'Host', settings = {}) {
  const result = await http(db, '/api/rooms', { method: 'POST', body: { name, settings } });
  assert.equal(result.status, 201, result.text);
  return { ...result.json, code: result.json.view.code };
}

async function join(db, code, name) {
  const result = await http(db, `/api/rooms/${code}/join`, { method: 'POST', body: { name } });
  assert.equal(result.status, 201, result.text);
  return { ...result.json, code };
}

function read(db, player) {
  return http(db, `/api/rooms/${player.code}`, { token: player.token });
}

function action(db, player, gameAction, id = crypto.randomUUID()) {
  return http(db, `/api/rooms/${player.code}/actions`, { method: 'POST', token: player.token, body: { id, action: gameAction } });
}

async function accepted(db, player, gameAction, id) {
  const result = await action(db, player, gameAction, id);
  assert.equal(result.status, 200, result.text);
  return result.json.view;
}

async function party(t, settings = {}) {
  const db = database(t);
  const host = await create(db, 'Host', { deckSize: 20, ...settings });
  const players = [host];
  for (const name of ['Alice', 'Bo', 'Cam']) players.push(await join(db, host.code, name));
  return { db, host, players };
}

async function start(party) {
  for (const player of party.players.slice(1)) await accepted(party.db, player, { type: 'ready', ready: true });
  return accepted(party.db, party.host, { type: 'start' });
}

async function playing(t) {
  const context = await party(t);
  const ready = await start(context);
  const giver = context.players.find(player => player.playerId === ready.turn.giverId);
  const view = await accepted(context.db, giver, { type: 'begin-turn', turnId: ready.turn.id });
  return { ...context, giver, view };
}

function stored(db, code) {
  return JSON.parse(db.sqlite.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code).state_json);
}

test('GitHub Pages CORS works; an unknown browser origin cannot read or create rooms', async t => {
  const db = database(t);
  const preflight = await http(db, '/api/rooms', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /X-Room-Token/);
  assert.equal(preflight.headers.get('Vary'), 'Origin');
  const blocked = await http(db, '/api/rooms', { method: 'POST', origin: 'https://untrusted.example', body: { name: 'Intruder' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM rooms').get().n, 0);
  const health = await http(db, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.headers.get('Cache-Control'), 'no-store');
});

test('four real sessions join balanced teams; only token hashes are persisted', async t => {
  const { db, host, players } = await party(t);
  const response = await read(db, host);
  assert.equal(response.status, 200);
  const view = response.json.view;
  assert.deepEqual(view.players.map(player => player.team), [0, 1, 0, 1]);
  assert.equal(view.players.length, 4);
  assert.equal(new Set(players.map(player => player.playerId)).size, 4);
  assert.equal(new Set(players.map(player => player.token)).size, 4);
  const sessions = db.sqlite.prepare('SELECT * FROM sessions').all();
  assert.equal(sessions.length, 4);
  for (const player of players) {
    assert.match(player.token, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(sessions).includes(player.token), 'Raw bearer token must not be stored');
    assert.ok(!JSON.stringify(view).includes(player.token), 'Room views must never contain bearer tokens');
  }
});

test('missing, invalid, and cross-room bearer credentials are rejected', async t => {
  const db = database(t);
  const first = await create(db, 'First');
  const second = await create(db, 'Second');
  for (const token of [undefined, 'bad-token', '0'.repeat(64), second.token]) {
    const response = await http(db, `/api/rooms/${first.code}`, { token });
    assert.equal(response.status, 401, response.text);
    assert.equal(response.json.view, undefined);
  }
  const own = await read(db, first);
  assert.equal(own.status, 200);
  assert.equal(own.json.view.me.id, first.playerId);
});

test('reconnecting with the saved capability restores one existing player', async t => {
  const { db, players } = await party(t);
  const player = players[2];
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await read(db, player);
    assert.equal(response.status, 200);
    assert.equal(response.json.view.me.id, player.playerId);
    assert.equal(response.json.view.players.length, 4);
    assert.equal(response.json.view.players.filter(p => p.id === player.playerId).length, 1);
  }
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 4);
});

test('start requires readiness and guests cannot change host settings or start play', async t => {
  const context = await party(t);
  const { db, host, players } = context;
  assert.equal((await action(db, host, { type: 'start' })).status, 400);
  assert.equal((await action(db, players[1], { type: 'settings', settings: { duration: 30 } })).status, 403);
  assert.equal((await action(db, players[1], { type: 'start' })).status, 403);
  const view = await start(context);
  assert.equal(view.phase, 'ready');
  assert.equal(view.currentCard, null, 'Even the giver must begin the timer before receiving the answer');
  assert.equal(view.settings.duration, 60);
  assert.equal(view.deckCount, 20);
  const lateJoin = await http(db, `/api/rooms/${host.code}/join`, { method: 'POST', body: { name: 'Late Guest' } });
  assert.equal(lateJoin.status, 409);
});

test('only the active clue giver receives the secret answer over HTTP', async t => {
  const { db, players, giver, view } = await playing(t);
  assert.ok(view.currentCard?.title);
  assert.ok(view.currentCard?.id);
  for (const player of players.filter(player => player.playerId !== giver.playerId)) {
    const response = await read(db, player);
    assert.equal(response.status, 200);
    assert.equal(response.json.view.currentCard, null);
    assert.ok(!response.text.includes(view.currentCard.title), 'The answer title crossed the wire to a guesser');
    assert.ok(!response.text.includes(view.currentCard.description), 'The private help text crossed the wire');
    assert.ok(!response.text.includes(view.currentCard.id), 'The secret card ID crossed the wire');
    for (const key of ['queue', 'deck', '_actions', 'token']) assert.equal(response.json.view[key], undefined);
    assert.equal(response.json.view.turn.id, view.turn.id);
    assert.equal(response.json.view.turn.endsAt, view.turn.endsAt);
  }
});

test('a forged correct action from a guesser cannot award points', async t => {
  const { db, players, giver, view } = await playing(t);
  const guesser = players.find(player => player.playerId !== giver.playerId);
  const response = await action(db, guesser, { type: 'got-it', turnId: view.turn.id, currentCardId: view.currentCard.id });
  assert.equal(response.status, 403);
  const actual = (await read(db, giver)).json.view;
  assert.deepEqual(actual.teams.map(team => team.score), [0, 0]);
  assert.equal(actual.currentCard.id, view.currentCard.id);
});

test('simultaneous duplicate score requests commit once; a stale card action is rejected', async t => {
  const { db, giver, view } = await playing(t);
  const id = crypto.randomUUID();
  const score = { type: 'got-it', turnId: view.turn.id, currentCardId: view.currentCard.id };
  const responses = await Promise.all([action(db, giver, score, id), action(db, giver, score, id)]);
  for (const response of responses) assert.equal(response.status, 200, response.text);
  const after = (await read(db, giver)).json.view;
  assert.equal(after.teams[view.turn.team].score, view.currentCard.points);
  assert.equal(after.turn.guessedCount, 1);
  assert.equal(after.remainingCount, view.remainingCount - 1);
  const retry = await action(db, giver, score, id);
  assert.equal(retry.status, 200);
  assert.equal(retry.json.view.revision, after.revision);
  const stale = await action(db, giver, score);
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'stale_card');
  const final = (await read(db, giver)).json.view;
  assert.equal(final.teams[view.turn.team].score, view.currentCard.points);
  assert.equal(final.turn.guessedCount, 1);
});

test('host and giver may pause; only host may resume; other guests cannot interrupt', async t => {
  const { db, host, players, giver, view } = await playing(t);
  await accepted(db, giver, { type: 'end-turn', turnId: view.turn.id });
  const ready = await accepted(db, host, { type: 'next-turn' });
  const nextGiver = players.find(player => player.playerId === ready.turn.giverId);
  assert.notEqual(nextGiver.playerId, host.playerId);
  const next = await accepted(db, nextGiver, { type: 'begin-turn', turnId: ready.turn.id });
  const bystander = players.find(player => player.playerId !== nextGiver.playerId && player.playerId !== host.playerId);
  assert.equal((await action(db, bystander, { type: 'pause', turnId: next.turn.id })).status, 403);
  const paused = await accepted(db, nextGiver, { type: 'pause', turnId: next.turn.id });
  assert.equal(paused.turn.paused, true);
  assert.equal(paused.currentCard, null);
  assert.equal(paused.turn.endsAt, null);
  assert.equal((await action(db, nextGiver, { type: 'resume', turnId: next.turn.id })).status, 403);
  const resumed = await accepted(db, host, { type: 'resume', turnId: next.turn.id });
  assert.equal(resumed.turn.paused, false);
  assert.ok(Number.isFinite(resumed.turn.endsAt));
  assert.ok(resumed.turn.remainingMs <= paused.turn.remainingMs);
  const giverView = (await read(db, nextGiver)).json.view;
  assert.equal(giverView.currentCard.id, next.currentCard.id);
});

test('concurrent joins survive competing SQL revisions without losing players or sessions', async t => {
  const db = database(t);
  const host = await create(db);
  const guests = await Promise.all(Array.from({ length: 7 }, (_, index) => join(db, host.code, `Guest ${index + 1}`)));
  const response = await read(db, host);
  assert.equal(response.status, 200);
  assert.equal(response.json.view.players.length, 8);
  assert.equal(new Set(response.json.view.players.map(player => player.id)).size, 8);
  assert.equal(response.json.view.players.filter(player => player.team === 0).length, 4);
  assert.equal(response.json.view.players.filter(player => player.team === 1).length, 4);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 8);
  for (const guest of guests) assert.equal((await read(db, guest)).json.view.me.id, guest.playerId);
});

test('private draft hands are disjoint and another player cannot select their cards', async t => {
  const context = await party(t, { selection: 'draft' });
  const { db, players } = context;
  await start(context);
  const views = await Promise.all(players.map(async player => (await read(db, player)).json.view));
  assert.ok(views.every(view => view.phase === 'draft' && view.currentCard === null));
  const allIds = views.flatMap(view => view.draft.hand.map(card => card.id));
  assert.equal(new Set(allIds).size, allIds.length, 'A candidate card must belong to exactly one private hand');
  for (let i = 0; i < views.length; i++) {
    const other = views[(i + 1) % views.length];
    const serialized = JSON.stringify(views[i]);
    for (const card of other.draft.hand) assert.ok(!serialized.includes(card.title));
  }
  const forged = await action(db, players[0], { type: 'draft-select', cardIds: views[1].draft.hand.slice(0, views[0].draft.required).map(card => card.id) });
  assert.equal(forged.status, 400);
  const selected = await accepted(db, players[0], { type: 'draft-select', cardIds: views[0].draft.hand.slice(0, views[0].draft.required).map(card => card.id) });
  assert.equal(selected.draft.submitted, true);
  assert.equal(selected.draft.completed, 1);
});

test('a removed player loses capability access; guests cannot remove peers', async t => {
  const { db, host, players } = await party(t);
  assert.equal((await action(db, players[1], { type: 'kick', playerId: players[2].playerId })).status, 403);
  const after = await accepted(db, host, { type: 'kick', playerId: players[2].playerId });
  assert.equal(after.players.length, 3);
  assert.ok(!after.players.some(player => player.id === players[2].playerId));
  assert.equal((await read(db, players[2])).status, 410);
  assert.equal((await action(db, players[2], { type: 'claim-host' })).status, 410);
});

test('leaving succeeds with a null view and transfers host authority to the next player', async t => {
  const { db, host, players } = await party(t);
  const response = await action(db, host, { type: 'leave' });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.view, null);
  const remaining = (await read(db, players[1])).json.view;
  assert.equal(remaining.players.length, 3);
  assert.equal(remaining.hostId, players[1].playerId);
  assert.equal((await read(db, host)).status, 410);
});

test('oversized, malformed, and invalid requests do not mutate a valid room', async t => {
  const db = database(t);
  const host = await create(db);
  const before = stored(db, host.code);
  const path = `/api/rooms/${host.code}/actions`;
  const malformed = await http(db, path, { method: 'POST', token: host.token, raw: '{bad json' });
  assert.equal(malformed.status, 400);
  const primitive = await http(db, path, { method: 'POST', token: host.token, body: 'invalid' });
  assert.equal(primitive.status, 400);
  const large = await http(db, path, { method: 'POST', token: host.token, body: { id: crypto.randomUUID(), padding: 'x'.repeat(17_000), action: { type: 'start' } } });
  assert.equal(large.status, 413);
  const missingId = await http(db, path, { method: 'POST', token: host.token, body: { action: { type: 'leave' } } });
  assert.equal(missingId.status, 400);
  assert.deepEqual(stored(db, host.code), before);
});

test('expired rooms cannot be read or joined even when a previously valid token remains', async t => {
  const db = database(t);
  const host = await create(db);
  db.sqlite.prepare('UPDATE rooms SET expires_at = ? WHERE code = ?').run(Date.now() - 1, host.code);
  assert.equal((await read(db, host)).status, 404);
  const result = await http(db, `/api/rooms/${host.code}/join`, { method: 'POST', body: { name: 'Late' } });
  assert.equal(result.status, 404);
});
