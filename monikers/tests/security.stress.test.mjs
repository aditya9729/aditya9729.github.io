import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { handleRequest } from '../server/server.mjs';
import { PACKS } from '../deck.mjs';

// Exercise the actual HTTP handler, persisted SQL state, and frontend rendering.
// No production traffic, external services, browser automation, or real accounts.
const BASE = 'https://namedrop-rooms-aditya.aditya159907.chatgpt.site';
const ORIGIN = 'https://aditya9729.github.io';
const schema = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function database(t) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  t.after(() => sqlite.close());
  const db = {
    sqlite,
    failSessionInsert: false,
    prepare(sql) {
      let values = [];
      return {
        bind(...bound) { values = bound; return this; },
        async first(column) {
          await tick();
          const row = sqlite.prepare(sql).get(...values);
          return row ? (column ? row[column] : row) : null;
        },
        async run() { await tick(); return this.runSync(); },
        runSync() {
          if (db.failSessionInsert && /INSERT INTO sessions/i.test(sql)) {
            db.failSessionInsert = false;
            throw new Error('Injected temporary session-storage failure');
          }
          const result = sqlite.prepare(sql).run(...values);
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
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return db;
}

async function http(db, path, { method = 'GET', token, body, raw, origin = ORIGIN, headers = {} } = {}) {
  const h = { ...headers };
  if (origin !== null) h.Origin = origin;
  if (token !== undefined) h['X-Room-Token'] = token;
  if (body !== undefined || raw !== undefined) h['Content-Type'] ||= 'application/json';
  const response = await handleRequest(new Request(`${BASE}${path}`, {
    method, headers: h, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  }), db);
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null, headers: response.headers, text };
}
async function create(db, name = 'Host', settings = {}) {
  const r = await http(db, '/api/rooms', { method: 'POST', body: { name, settings: { deckSize: 20, ...settings } } });
  assert.equal(r.status, 201, r.text);
  return { ...r.json, code: r.json.view.code };
}
async function join(db, code, name) {
  const r = await http(db, `/api/rooms/${code}/join`, { method: 'POST', body: { name } });
  assert.equal(r.status, 201, r.text);
  return { ...r.json, code };
}
function action(db, actor, gameAction, id = crypto.randomUUID()) {
  return http(db, `/api/rooms/${actor.code}/actions`, { method: 'POST', token: actor.token, body: { id, action: gameAction } });
}
async function accepted(db, actor, gameAction) {
  const r = await action(db, actor, gameAction);
  assert.equal(r.status, 200, r.text);
  return r.json.view;
}
function stored(db, code) {
  return JSON.parse(db.sqlite.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code).state_json);
}
async function party(t) {
  const db = database(t), host = await create(db), players = [host];
  for (let i = 2; i <= 6; i++) players.push(await join(db, host.code, `Player ${i}`));
  return { db, host, players };
}
async function secondTurn(t) {
  const c = await party(t);
  for (const player of c.players.slice(1)) await accepted(c.db, player, { type: 'ready', ready: true });
  let view = await accepted(c.db, c.host, { type: 'start' });
  await accepted(c.db, c.host, { type: 'begin-turn', turnId: view.turn.id });
  await accepted(c.db, c.host, { type: 'end-turn', turnId: view.turn.id });
  view = await accepted(c.db, c.host, { type: 'next-turn' });
  const giver = c.players.find(player => player.playerId === view.turn.giverId);
  assert.notEqual(giver.playerId, c.host.playerId);
  return { ...c, giver, view };
}

test('cross-room credentials cannot mutate either room, even with forged actor fields', async t => {
  const db = database(t), a = await create(db, 'A'), b = await create(db, 'B');
  const before = [stored(db, a.code), stored(db, b.code)];
  for (const gameAction of [
    { type: 'settings', settings: { duration: 30 } }, { type: 'leave' },
    { type: 'kick', playerId: b.playerId }, { type: 'start', actorId: b.playerId },
  ]) {
    const r = await action(db, { ...a, code: b.code }, gameAction);
    assert.equal(r.status, 401, r.text);
    assert.equal(r.json.view, undefined);
  }
  assert.deepEqual([stored(db, a.code), stored(db, b.code)], before);
});

test('tokens must use the dedicated header; malformed, query, and Authorization credentials fail', async t => {
  const db = database(t), host = await create(db);
  for (const token of ['', 'a'.repeat(63), 'a'.repeat(65), 'G'.repeat(64), `Bearer ${host.token}`, '0'.repeat(64)]) {
    const r = await http(db, `/api/rooms/${host.code}`, { token });
    assert.equal(r.status, 401, r.text);
    assert.ok(!r.text.includes(host.token));
  }
  for (const suffix of [`?token=${host.token}`, `?playerId=${host.playerId}`]) {
    assert.equal((await http(db, `/api/rooms/${host.code}${suffix}`)).status, 401);
  }
  assert.equal((await http(db, `/api/rooms/${host.code}`, { headers: { Authorization: `Bearer ${host.token}` } })).status, 401);
});

test('every lobby host action rejects all five non-host players without mutation', async t => {
  const { db, host, players } = await party(t), before = stored(db, host.code);
  for (const player of players.slice(1)) {
    for (const a of [
      { type: 'settings', settings: { duration: 30 } }, { type: 'rename-team', team: 0, name: 'Stolen' },
      { type: 'start' }, { type: 'kick', playerId: host.playerId },
      { type: 'next-turn' }, { type: 'next-round' }, { type: 'rematch' },
    ]) {
      const r = await action(db, player, { ...a, actorId: host.playerId, hostId: player.playerId });
      assert.equal(r.status, 403, `${player.playerId}: ${a.type}: ${r.text}`);
      assert.equal(r.json.code, 'host_only');
    }
  }
  assert.deepEqual(stored(db, host.code), before);
});

test('only the selected giver can start, score, skip, or undo, including against the host', async t => {
  const { db, host, players, giver, view: ready } = await secondTurn(t);
  let before = stored(db, host.code);
  for (const player of players.filter(p => p.playerId !== giver.playerId)) {
    const r = await action(db, player, { type: 'begin-turn', turnId: ready.turn.id });
    assert.equal(r.status, 403, r.text);
  }
  assert.deepEqual(stored(db, host.code), before);
  const playing = await accepted(db, giver, { type: 'begin-turn', turnId: ready.turn.id });
  await accepted(db, giver, { type: 'got-it', turnId: playing.turn.id, currentCardId: playing.currentCard.id });
  before = stored(db, host.code);
  for (const player of players.filter(p => p.playerId !== giver.playerId)) {
    for (const type of ['got-it', 'skip', 'undo']) {
      const r = await action(db, player, { type, turnId: playing.turn.id, currentCardId: before.queue[0], actorId: giver.playerId, points: 999 });
      assert.equal(r.status, 403, `${type}: ${r.text}`);
      assert.equal(r.json.code, 'giver_only');
    }
  }
  assert.deepEqual(stored(db, host.code), before);
});

test('bystanders cannot pause or end turns, and all non-hosts cannot resume', async t => {
  const { db, host, players, giver, view: ready } = await secondTurn(t);
  const view = await accepted(db, giver, { type: 'begin-turn', turnId: ready.turn.id });
  const before = stored(db, host.code);
  for (const player of players.filter(p => p.playerId !== host.playerId && p.playerId !== giver.playerId)) {
    for (const type of ['pause', 'end-turn']) assert.equal((await action(db, player, { type, turnId: view.turn.id })).status, 403);
  }
  assert.deepEqual(stored(db, host.code), before);
  await accepted(db, giver, { type: 'pause', turnId: view.turn.id });
  for (const player of players.slice(1)) assert.equal((await action(db, player, { type: 'resume', turnId: view.turn.id })).status, 403);
  const after = await accepted(db, host, { type: 'resume', turnId: view.turn.id });
  assert.equal(after.turn.paused, false);
});

test('custom-card ownership is enforced independently of guessed author IDs', async t => {
  const { db, host, players } = await party(t);
  const view = await accepted(db, players[1], { type: 'add-card', title: 'Owner only', description: 'Test', authorId: players[2].playerId });
  const card = view.customCards[0];
  assert.equal(card.authorId, players[1].playerId);
  for (const player of players.slice(2)) assert.equal((await action(db, player, { type: 'remove-card', cardId: card.id, actorId: players[1].playerId })).status, 403);
  assert.equal(stored(db, host.code).customCards.length, 1);
  await accepted(db, host, { type: 'remove-card', cardId: card.id });
  assert.equal(stored(db, host.code).customCards.length, 0);
});

test('removed and departed sessions cannot regain authority with mutation or takeover', async t => {
  const { db, host, players } = await party(t);
  await accepted(db, host, { type: 'kick', playerId: players[1].playerId });
  await accepted(db, players[2], { type: 'leave' });
  const before = stored(db, host.code);
  for (const player of [players[1], players[2]]) {
    for (const a of [{ type: 'claim-host' }, { type: 'team', team: 0 }, { type: 'ready', ready: true }, { type: 'add-card', title: 'Back again' }]) {
      assert.equal((await action(db, player, a)).status, 410);
    }
  }
  assert.deepEqual(stored(db, host.code), before);
});

test('invalid JSON shapes, action IDs, and nested settings cannot mutate persisted state', async t => {
  const db = database(t), host = await create(db), before = stored(db, host.code);
  const path = `/api/rooms/${host.code}/actions`;
  const invalidBodies = [null, [], 4, 'text', {}, { id: 'short', action: { type: 'leave' } },
    { id: 'x'.repeat(81), action: { type: 'leave' } }, { id: crypto.randomUUID(), action: [] },
    { id: crypto.randomUUID(), action: { type: 1 } }];
  for (const body of invalidBodies) assert.equal((await http(db, path, { method: 'POST', token: host.token, body })).status, 400);
  assert.equal((await http(db, path, { method: 'POST', token: host.token, raw: '{bad' })).status, 400);
  assert.equal((await http(db, path, { method: 'POST', token: host.token, raw: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  for (const settings of [null, [], { duration: '60' }, { duration: -1 }, { deckSize: 999999 }, { packs: [] }, { packs: ['not-a-pack'] },
    { soundEffects: 'yes' }, { scoring: {} }, { selection: 'remote-code' }, JSON.parse('{"__proto__":{"polluted":true}}'), { constructor: {} }]) {
    assert.equal((await action(db, host, { type: 'settings', settings })).status, 400);
  }
  assert.deepEqual(stored(db, host.code), before);
  assert.equal({}.polluted, undefined);
});

test('body limit is measured in bytes even when Content-Length is absent or understated', async t => {
  const db = database(t), host = await create(db), before = stored(db, host.code);
  for (const [padding, headers] of [['x'.repeat(17000), {}], ['🍋'.repeat(5000), {}], ['x'.repeat(17000), { 'Content-Length': '4' }]]) {
    const r = await http(db, `/api/rooms/${host.code}/actions`, { method: 'POST', token: host.token,
      body: { id: crypto.randomUUID(), action: { type: 'leave' }, padding }, headers });
    assert.equal(r.status, 413, r.text);
  }
  assert.deepEqual(stored(db, host.code), before);
});

test('untrusted origins including lookalike hostnames cannot use room capabilities', async t => {
  const db = database(t), host = await create(db), before = stored(db, host.code);
  for (const origin of ['null', 'https://aditya9729.github.io.attacker.test', 'https://attacker.test', 'http://localhost.attacker.test', 'https://127.0.0.1.attacker.test']) {
    const r = await http(db, `/api/rooms/${host.code}/actions`, { method: 'POST', token: host.token, origin,
      body: { id: crypto.randomUUID(), action: { type: 'leave' } } });
    assert.equal(r.status, 403, r.text);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.deepEqual(stored(db, host.code), before);
});

test('frontend render functions escape hostile player, team, card and description text', async t => {
  const db = database(t), hostile = '<svg onload=alert(1)>', host = await create(db, hostile);
  let view = await accepted(db, host, { type: 'rename-team', team: 0, name: '<b onclick="x">team</b>' });
  view = await accepted(db, host, { type: 'add-card', title: '<img src=x onerror=alert(1)>', description: '</textarea><script>alert(1)</script>' });
  const source = readFileSync(new URL('../app.mjs', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace(/\nboot\(\);\s*$/, '\n');
  const dummy = { addEventListener() {}, classList: { toggle() {} }, setAttribute() {} };
  const context = vm.createContext({ PACKS, API_BASE: BASE, URL, setTimeout() {}, setInterval() {}, clearTimeout() {},
    localStorage: { getItem() {} }, sessionStorage: { getItem() {} }, window: { addEventListener() {} },
    document: { querySelector: () => dummy, addEventListener() {} }, navigator: {}, initialView: view });
  vm.runInContext(`${source}\nview = initialView; globalThis.rendered = lobby();`, context);
  const markup = context.rendered;
  assert.ok(markup.includes('&lt;svg onload=alert(1)&gt;'));
  assert.ok(markup.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(markup.includes('&lt;b onclick=&quot;x&quot;&gt;team&lt;/b&gt;'));
  assert.ok(!markup.includes('<svg onload='));
  assert.ok(!markup.includes('<img src=x'));
  assert.ok(!markup.includes('<script>alert'));
  // Description is only rendered on the giver's live card, not the lobby chip.
  const live = { ...view, phase: 'playing', round: 1, turn: { giverId: host.playerId, team: 0, guessedCount: 0, points: 0, paused: false }, currentCard: view.customCards[0] };
  context.liveView = live;
  vm.runInContext('view = liveView; globalThis.liveRendered = playingStage();', context);
  assert.ok(context.liveRendered.includes('&lt;/textarea&gt;&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!context.liveRendered.includes('<script>alert'));
});

test('a failed session write must not leave an unreachable phantom player', async t => {
  const db = database(t), host = await create(db), before = stored(db, host.code);
  const sessionsBefore = db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  db.failSessionInsert = true;
  const r = await http(db, `/api/rooms/${host.code}/join`, { method: 'POST', body: { name: 'Failed join' } });
  assert.equal(r.status, 500);
  assert.equal(r.json.code, 'SERVICE_ERROR');
  assert.ok(!r.text.includes('Injected temporary'));
  assert.deepEqual(stored(db, host.code), before, 'Failed credential creation must not reserve a name or player slot');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, sessionsBefore);
  const retry = await join(db, host.code, 'Failed join');
  assert.equal(retry.view.players.length, 2, 'The rejected nickname must still be available for a later successful join');
});

async function rejectedJoinLeavesNoCredential(db, code, name, status) {
  const before = db.sqlite.prepare('SELECT token_hash, room_code, player_id FROM sessions ORDER BY token_hash').all();
  const roomBefore = db.sqlite.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code)?.state_json;
  const r = await http(db, `/api/rooms/${code}/join`, { method: 'POST', body: { name } });
  assert.equal(r.status, status, r.text);
  assert.deepEqual(db.sqlite.prepare('SELECT token_hash, room_code, player_id FROM sessions ORDER BY token_hash').all(), before,
    'An unsuccessful join must not retain a session');
  assert.equal(db.sqlite.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code)?.state_json, roomBefore);
}

test('rejected names leave no unused credential or player seat', async t => {
  const db = database(t), host = await create(db);
  for (const name of ['', 'x'.repeat(25), 42, '<bad\u0001name>']) {
    await rejectedJoinLeavesNoCredential(db, host.code, name, 400);
  }
  await rejectedJoinLeavesNoCredential(db, host.code, 'Host', 409);
});

test('a full room rejects joins without retaining the pre-created credential', async t => {
  const db = database(t), host = await create(db);
  for (let i = 2; i <= 20; i++) await join(db, host.code, `Player ${i}`);
  await rejectedJoinLeavesNoCredential(db, host.code, 'Player 21', 409);
});

test('a started room rejects joins without retaining the pre-created credential', async t => {
  const { db, host, players } = await party(t);
  for (const player of players.slice(1)) await accepted(db, player, { type: 'ready', ready: true });
  await accepted(db, host, { type: 'start' });
  await rejectedJoinLeavesNoCredential(db, host.code, 'Too late', 409);
});

test('missing and expired room joins remain 404 and create no sessions', async t => {
  const db = database(t);
  await rejectedJoinLeavesNoCredential(db, 'ZZZZZZ', 'No room', 404);
  const host = await create(db);
  db.sqlite.prepare('UPDATE rooms SET expires_at = ? WHERE code = ?').run(Date.now() - 1, host.code);
  await rejectedJoinLeavesNoCredential(db, host.code, 'Expired', 404);
});
