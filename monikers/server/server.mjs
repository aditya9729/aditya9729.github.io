import { createGame, joinGame, applyAction, advanceTime, publicView, GameError } from '../engine.mjs';

// The page lives on GitHub Pages. This service owns room state, time and permissions.
// No login or browser-side service secret is needed; each player has a random capability.
const TTL = 12 * 60 * 60 * 1000;
const MAX_BODY = 16_384;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ORIGINS = new Set([
  'https://aditya9729.github.io',
  'https://namedrop-rooms-aditya.aditya159907.chatgpt.site',
]);

class ApiError extends Error {
  constructor(status, message, code = 'REQUEST_ERROR') {
    super(message); this.status = status; this.code = code;
  }
}

function headers(request) {
  const origin = request.headers.get('Origin');
  const out = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Room-Token',
    'Access-Control-Max-Age': '600',
  };
  if (origin && (ORIGINS.has(origin) || origin === new URL(request.url).origin || /^https?:\/\/(localhost|127\.0\.0\.1|terminal\.local)(:\d+)?$/.test(origin))) {
    out['Access-Control-Allow-Origin'] = origin;
  }
  return out;
}

function response(request, payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: headers(request) });
}

async function readBody(request) {
  if (!(request.headers.get('Content-Type') || '').includes('application/json')) {
    throw new ApiError(415, 'Please send JSON.');
  }
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) throw new ApiError(413, 'That request is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'The request is empty.');
  const chunks = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw new ApiError(413, 'That request is too large.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ApiError(400, 'That request was not valid JSON.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new ApiError(400, 'Expected a JSON object.');
  return value;
}

function randomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), n => ALPHABET[n % ALPHABET.length]).join('');
}
function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
}
async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), n => n.toString(16).padStart(2, '0')).join('');
}

async function rateLimit(db, request, kind, limit, windowMs) {
  const now = Date.now();
  const fingerprint = await hash(`${kind}:${request.headers.get('CF-Connecting-IP') || 'local'}`);
  const key = `${fingerprint}:${Math.floor(now / windowMs)}`;
  const row = await db.prepare('INSERT INTO request_limits (id, hits, expires_at) VALUES (?1, 1, ?2) ON CONFLICT(id) DO UPDATE SET hits = hits + 1 RETURNING hits')
    .bind(key, now + windowMs * 2).first();
  if (row.hits > limit) throw new ApiError(429, 'A lot of rooms are being joined from this network. Please wait a few minutes and try again.');
}

async function loadRoom(db, code, now) {
  const row = await db.prepare('SELECT state_json, revision, expires_at FROM rooms WHERE code = ?1').bind(code).first();
  if (!row || row.expires_at < now) throw new ApiError(404, 'Room not found or expired. Check the code, or create a new room.', 'ROOM_NOT_FOUND');
  return { state: JSON.parse(row.state_json), revision: row.revision, expiresAt: row.expires_at };
}

async function playerFor(db, request, code) {
  const token = request.headers.get('X-Room-Token')?.match(/^([a-f0-9]{64})$/)?.[1];
  if (!token) throw new ApiError(401, 'Join this room to play.', 'SESSION_REQUIRED');
  const session = await db.prepare('SELECT player_id FROM sessions WHERE token_hash = ?1 AND room_code = ?2').bind(await hash(token), code).first();
  if (!session) throw new ApiError(401, 'Your room session has expired. Join again.', 'SESSION_EXPIRED');
  return session.player_id;
}

function viewFor(state, playerId, revision, now) {
  if (!state.players.some(player => player.id === playerId)) return null;
  const view = publicView(state, playerId, now);
  return { ...view, revision, serverNow: now };
}

// Compare-and-swap prevents two phones (or timer polls) from overwriting a turn.
// Idempotency keys make a retried action safe even if the original response was lost.
async function updateRoom(db, code, playerId, mutate, { actionId, allowMissing = false } = {}) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const now = Date.now();
    const { state, revision } = await loadRoom(db, code, now);
    const player = state.players.find(p => p.id === playerId);
    if (!player && !allowMissing) throw new ApiError(410, 'You are no longer in this room. Join again from the home screen.', 'PLAYER_REMOVED');
    const duplicate = actionId && (state._actions || []).some(a => a.id === actionId && a.playerId === playerId);
    if (duplicate) return { view: viewFor(state, playerId, revision, now) };
    const before = JSON.stringify(state);
    if (player && now - player.lastSeen >= 12_000) player.lastSeen = now;
    advanceTime(state, now);
    if (mutate) mutate(state, now);
    if (actionId) state._actions = [...(state._actions || []), { id: actionId, playerId }].slice(-160);
    const after = JSON.stringify(state);
    if (before === after) return { view: viewFor(state, playerId, revision, now) };
    const result = await db.prepare('UPDATE rooms SET state_json = ?1, revision = revision + 1, updated_at = ?2, expires_at = ?3 WHERE code = ?4 AND revision = ?5')
      .bind(after, now, now + TTL, code, revision).run();
    if (result.meta.changes === 1) return { view: viewFor(state, playerId, revision + 1, now) };
  }
  throw new ApiError(409, 'The room changed while you were playing. Please try that action again.', 'CONFLICT');
}

async function cleanup(db, now) {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE room_code IN (SELECT code FROM rooms WHERE expires_at < ?1)').bind(now),
    db.prepare('DELETE FROM rooms WHERE expires_at < ?1').bind(now),
    db.prepare('DELETE FROM request_limits WHERE expires_at < ?1').bind(now),
  ]);
}

export async function handleRequest(request, db) {
  try {
    const cors = headers(request);
    if (request.headers.has('Origin') && !cors['Access-Control-Allow-Origin']) throw new ApiError(403, 'This origin is not enabled for the game.');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (request.method === 'GET' && path === '/api/health') {
      await db.prepare('SELECT 1 FROM rooms LIMIT 1').first();
      return response(request, { ok: true, game: 'NAME DROP', version: '1.0.1', serverNow: Date.now() });
    }
    if (request.method === 'POST' && path === '/api/rooms') {
      await rateLimit(db, request, 'create', 25, 60 * 60 * 1000);
      const body = await readBody(request);
      const now = Date.now();
      await cleanup(db, now);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = randomCode(), token = randomToken(), playerId = crypto.randomUUID();
        const state = createGame({ code, hostId: playerId, hostName: body.name, settings: body.settings, now });
        try {
          await db.batch([
            db.prepare('INSERT INTO rooms (code, state_json, revision, created_at, updated_at, expires_at) VALUES (?1, ?2, 1, ?3, ?3, ?4)').bind(code, JSON.stringify(state), now, now + TTL),
            db.prepare('INSERT INTO sessions (token_hash, room_code, player_id, created_at) VALUES (?1, ?2, ?3, ?4)').bind(await hash(token), code, playerId, now),
          ]);
        } catch (error) {
          if (String(error).includes('UNIQUE constraint failed: rooms.code')) continue;
          throw error;
        }
        return response(request, { token, playerId, view: viewFor(state, playerId, 1, now) }, 201);
      }
      throw new ApiError(503, 'We could not make a room just now. Try again.');
    }
    const match = path.match(/^\/api\/rooms\/([A-Z2-9]{6})(?:\/(join|actions))?$/i);
    if (!match) throw new ApiError(404, 'That game route does not exist.');
    const code = match[1].toUpperCase(), operation = match[2];
    if (request.method === 'POST' && operation === 'join') {
      await rateLimit(db, request, 'join', 120, 10 * 60 * 1000);
      const body = await readBody(request);
      const token = randomToken(), playerId = crypto.randomUUID();
      // Provision the capability before making the seat visible. If this write
      // fails, no player/name is stranded in the lobby without a usable token.
      await loadRoom(db, code, Date.now());
      const tokenHash = await hash(token);
      await db.prepare('INSERT INTO sessions (token_hash, room_code, player_id, created_at) VALUES (?1, ?2, ?3, ?4)').bind(tokenHash, code, playerId, Date.now()).run();
      let result;
      try {
        result = await updateRoom(db, code, playerId, (state, now) => joinGame(state, { id: playerId, name: body.name, now }), { allowMissing: true });
      } catch (error) {
        // A full/started room or invalid nickname must not retain an unused
        // credential. A cleanup failure cannot grant access: membership is
        // checked on every authenticated request.
        try {
          await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
        } catch (cleanupError) {
          console.error('Room join credential cleanup error', cleanupError?.name, cleanupError?.message);
        }
        throw error;
      }
      return response(request, { token, playerId, ...result }, 201);
    }
    const playerId = await playerFor(db, request, code);
    if (request.method === 'GET' && !operation) {
      return response(request, await updateRoom(db, code, playerId));
    }
    if (request.method === 'POST' && operation === 'actions') {
      const body = await readBody(request);
      if (typeof body.id !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(body.id)) throw new ApiError(400, 'An action ID is required.');
      if (!body.action || typeof body.action !== 'object' || Array.isArray(body.action) || typeof body.action.type !== 'string') throw new ApiError(400, 'Choose a game action.');
      const result = await updateRoom(db, code, playerId, (state, now) => applyAction(state, playerId, body.action, now), { actionId: body.id });
      return response(request, result);
    }
    throw new ApiError(405, 'That method is not supported.');
  } catch (error) {
    const known = error instanceof ApiError || error instanceof GameError;
    if (!known) console.error('Room service error', error?.name, error?.message);
    return response(request, {
      error: known ? error.message : 'The room service had a hiccup. Please try again.',
      code: known ? error.code : 'SERVICE_ERROR',
    }, known ? (error.status || 400) : 500);
  }
}
