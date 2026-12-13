import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { PACKS } from '../deck.mjs';

// Exercise the real asynchronous frontend request/lifecycle functions. The DOM
// shim keeps rendering out of these network-race tests; it is not browser QA.
const source = (await readFile(new URL('../app.mjs', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/gm, '')
  .replace(/\nboot\(\);\s*$/, '\n');

function harness() {
  const requests = [];
  const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  };
  const element = () => ({
    hidden: true, dataset: {}, innerHTML: '', textContent: '',
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, addEventListener() {}, querySelectorAll: () => [],
    focus() {}, scrollIntoView() {},
  });
  const elements = new Map(['#main', '#rules-dialog', '#small-dialog', '#sound-toggle', '#sound-waves', '#connection-banner', '#toast'].map(key => [key, element()]));
  const location = { href: 'https://example.test/monikers/' };
  const context = vm.createContext({
    API_BASE: 'https://example.test', PACKS, URL, AbortController, TypeError,
    document: { querySelector: selector => elements.get(selector) ?? null, querySelectorAll: () => [], addEventListener() {}, body: { dataset: {} } },
    window: { addEventListener() {}, scrollTo() {} }, location,
    history: { replaceState(_state, _title, url) { location.href = String(url); } },
    localStorage: storage(), sessionStorage: storage(),
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    navigator: {}, crypto: { randomUUID: () => 'test-action-id-0123456789' },
    fetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })),
  });
  vm.runInContext(`${source}\nrenderHome = () => {}; renderRoom = () => {}; updateTimer = () => {};
    globalThis.testAPI = { poll, setRoom, forgetRoom, act, state: () => ({ room, view, connectionFailures }) };`, context);
  return { api: context.testAPI, requests, elements };
}

function seat(code, id = 'player-a') {
  return { token: `secret-${id}`, playerId: id, view: { code, me: { id }, phase: 'lobby', revision: 1, serverNow: Date.now() } };
}
function reply(request, status, payload) {
  request.resolve({ ok: status >= 200 && status < 300, status, json: async () => payload });
}

test('a late failure from an abandoned room cannot erase a newer room', async () => {
  const { api, requests } = harness();
  api.setRoom(seat('AAAAAA'));
  const oldPoll = api.poll();
  api.forgetRoom(); // The reconnect screen's "Back to start" action.
  api.setRoom(seat('BBBBBB', 'player-b'));
  reply(requests[0], 410, { error: 'You were removed.', code: 'PLAYER_REMOVED' });
  await oldPoll;
  assert.equal(api.state().room?.code, 'BBBBBB');
  assert.equal(api.state().view.me.id, 'player-b');
});

test('a late success for the same room code cannot replace a newer player session', async () => {
  const { api, requests } = harness();
  api.setRoom(seat('AAAAAA'));
  const oldPoll = api.poll();
  api.forgetRoom();
  api.setRoom(seat('AAAAAA', 'player-b'));
  reply(requests[0], 200, seat('AAAAAA'));
  await oldPoll;
  assert.equal(api.state().room.playerId, 'player-b');
  assert.equal(api.state().view.me.id, 'player-b');
});

test('a late network failure cannot mark the replacement room disconnected', async () => {
  const { api, requests, elements } = harness();
  api.setRoom(seat('AAAAAA'));
  const oldPoll = api.poll();
  api.forgetRoom();
  api.setRoom(seat('BBBBBB', 'player-b'));
  requests[0].reject(new TypeError('connection reset'));
  await oldPoll;
  assert.equal(api.state().connectionFailures, 0);
  assert.equal(elements.get('#connection-banner').hidden, true);
});

test('a removal response for the current session still clears its saved seat', async () => {
  const { api, requests } = harness();
  api.setRoom(seat('AAAAAA'));
  const poll = api.poll();
  reply(requests[0], 410, { error: 'You were removed.', code: 'PLAYER_REMOVED' });
  await poll;
  assert.equal(api.state().room, null);
});
