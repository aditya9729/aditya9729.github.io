import { CARDS, PACKS } from './deck.mjs';

/** Server-authoritative, dependency-free NAME DROP rules. Never send raw state to clients. */
export class GameError extends Error {
  constructor(message, code = 'invalid_action', status = 400) {
    super(message); this.name = 'GameError'; this.code = code; this.status = status;
  }
}

export const DEFAULT_SETTINGS = Object.freeze({
  duration: 60, deckSize: 40, packs: ['pop', 'chaos', 'legends', 'internet'],
  scoring: 'classic', selection: 'quick', soundEffects: true,
});
export const ROUND_NAMES = ['Describe', 'One word', 'Charades'];
const BUILTIN = new Map(CARDS.map(card => [card.id, card]));
const PACK_IDS = new Set(PACKS.map(pack => pack.id));
const MAX_PLAYERS = 20;
const fail = (message, code = 'invalid_action', status = 400) => { throw new GameError(message, code, status); };
const uuid = () => crypto.randomUUID();
const clone = value => JSON.parse(JSON.stringify(value));
function text(value, label, max, optional = false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const clean = value.trim().replace(/\s+/g, ' ');
  if ((!clean && !optional) || clean.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(clean)) {
    fail(`${label} must be ${optional ? 'at most' : 'between 1 and'} ${max} characters.`);
  }
  return clean;
}
function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const random = new Uint32Array(1); crypto.getRandomValues(random);
    const other = Math.floor((random[0] / 4294967296) * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}
function normalizeSettings(input = {}, previous = DEFAULT_SETTINGS) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Choose valid room settings.');
  for (const key of Object.keys(input)) if (!(key in DEFAULT_SETTINGS) || !Object.hasOwn(DEFAULT_SETTINGS, key)) fail('Unknown room setting.');
  const result = { ...clone(previous), ...input };
  if (![30, 45, 60, 90].includes(result.duration)) fail('Turn length must be 30, 45, 60, or 90 seconds.');
  if (![20, 30, 40, 50, 60].includes(result.deckSize)) fail('Deck size must be 20, 30, 40, 50, or 60 cards.');
  if (!Array.isArray(result.packs) || !result.packs.length || result.packs.length > PACK_IDS.size || result.packs.some(id => !PACK_IDS.has(id))) fail('Choose at least one valid card pack.');
  result.packs = [...new Set(result.packs)];
  if (!['classic', 'simple'].includes(result.scoring)) fail('Choose Classic or Simple scoring.');
  if (!['quick', 'draft'].includes(result.selection)) fail('Choose quick start or card selection.');
  if (typeof result.soundEffects !== 'boolean') fail('Sound effects must be on or off.');
  return result;
}
function member(state, id) {
  const player = state.players.find(player => player.id === id);
  if (!player) fail('You are no longer in this room.', 'not_in_room', 403);
  return player;
}
function hostOnly(state, actor) { if (actor.id !== state.hostId) fail('Only the host can do that.', 'host_only', 403); }
function inPhase(state, phases) {
  if (!phases.includes(state.phase)) fail('The game has moved on. Refresh your room and try again.', 'wrong_phase', 409);
}
function turnMatches(state, action, required = false) {
  if (!state.turn || ((required || action.turnId !== undefined) && action.turnId !== state.turn.id)) fail('That turn has already changed.', 'stale_turn', 409);
}
function giverOnly(state, actor) {
  if (state.turn?.giverId !== actor.id) fail('Only the current clue giver can do that.', 'giver_only', 403);
}
function hostOrGiver(state, actor) {
  if (actor.id !== state.hostId && actor.id !== state.turn?.giverId) fail('Only the host or clue giver can do that.', 'giver_only', 403);
}
function effectiveCard(state, card) {
  return { id: card.id, title: card.title, description: card.description, pack: card.pack, points: state.settings.scoring === 'simple' ? 1 : card.points };
}
function findCard(state, id) { return state.deck.find(card => card.id === id); }
function pointsFor(state, id) { const card = findCard(state, id); return state.settings.scoring === 'simple' ? 1 : card.points; }
function resetScores(state) {
  state.teams.forEach(team => { team.score = 0; team.roundScores = [0, 0, 0]; });
}
function resetToLobby(state, notice = null) {
  state.phase = 'lobby'; state.round = 0; state.deck = []; state.queue = []; state.draft = null;
  state.turn = null; state.lastTurn = null; state.lastRound = null; state.winner = null;
  state.nextTeam = 0; state.giverCursor = [0, 0]; state.turnNumber = 0; state.notice = notice;
  state.players.forEach(player => { player.ready = player.id === state.hostId; });
  resetScores(state);
}
function prepareTurn(state, team, now) {
  const roster = state.players.filter(player => player.team === team);
  if (!roster.length) { resetToLobby(state, 'A team is empty. Pick teams and start again.'); return; }
  const giver = roster[state.giverCursor[team] % roster.length];
  state.giverCursor[team]++;
  state.turnNumber++;
  state.turn = {
    id: uuid(), team, giverId: giver.id, startsAt: null, endsAt: null, endedAt: null,
    paused: false, remainingMs: state.settings.duration * 1000, points: 0,
    guessed: [], skipped: [], createdAt: now,
  };
  state.phase = 'ready'; state.nextTeam = 1 - team;
}
function startDeck(state, cards, now) {
  state.deck = shuffle(cards).map(card => ({ ...card })); state.queue = shuffle(state.deck.map(card => card.id));
  state.round = 1; state.draft = null; state.notice = null; resetScores(state);
  state.giverCursor = [0, 0]; prepareTurn(state, 0, now);
}
function finishTurn(state, reason, now) {
  const turn = state.turn;
  if (!turn || state.phase !== 'playing') return;
  turn.remainingMs = turn.paused ? turn.remainingMs : Math.max(0, turn.endsAt - now);
  turn.endedAt = now; turn.endsAt = null; turn.paused = false;
  // Classic skips are set aside for this turn, then returned for the next team.
  state.queue = shuffle([...state.queue, ...turn.skipped]);
  state.lastTurn = {
    id: turn.id, round: state.round, team: turn.team, giverId: turn.giverId,
    giverName: state.players.find(player => player.id === turn.giverId)?.name || 'Former player',
    points: turn.points, cards: turn.guessed.map(id => effectiveCard(state, findCard(state, id))),
    skippedCount: turn.skipped.length, reason,
  };
  state.nextTeam = 1 - turn.team;
  if (state.queue.length) { state.phase = 'turn-end'; return; }
  state.lastRound = { round: state.round, scores: state.teams.map(team => team.roundScores[state.round - 1]) };
  if (state.round < 3) { state.phase = 'round-end'; return; }
  state.phase = 'finished';
  const best = Math.max(...state.teams.map(team => team.score));
  const teamIds = state.teams.filter(team => team.score === best).map(team => team.id);
  state.winner = { teamIds, tied: teamIds.length > 1 };
}
function beginDraft(state, builtins, custom, now) {
  const target = Math.max(state.settings.deckSize, custom.length);
  const needed = Math.max(0, target - custom.length);
  if (builtins.length < needed) fail('Choose more packs or a smaller deck. There are not enough different cards.');
  if (!needed) { startDeck(state, custom, now); return; }
  const available = shuffle(builtins);
  const hands = {};
  state.players.forEach((player, index) => {
    const required = Math.floor(needed / state.players.length) + (index < needed % state.players.length ? 1 : 0);
    hands[player.id] = { ids: available.splice(0, required).map(card => card.id), required, selected: [], submitted: required === 0 };
  });
  // Deal extra choices fairly without giving one card to two different players.
  let added = true;
  while (available.length && added) {
    added = false;
    for (const player of state.players) {
      const hand = hands[player.id];
      if (available.length && hand.required && hand.ids.length < Math.max(10, hand.required * 2)) {
        hand.ids.push(available.pop().id); added = true;
      }
    }
  }
  state.phase = 'draft'; state.round = 0;
  state.draft = { hands, custom: custom.map(card => ({ ...card })), startedAt: now };
}
function removePlayer(state, playerId, now, kicked = false) {
  const leaving = member(state, playerId);
  if (state.phase === 'playing' && state.turn.giverId === playerId) finishTurn(state, 'giver-left', now);
  state.players = state.players.filter(player => player.id !== playerId);
  if (state.phase === 'lobby' || state.phase === 'draft') state.customCards = state.customCards.filter(card => card.authorId !== playerId);
  if (state.hostId === playerId) state.hostId = state.players[0]?.id || null;
  const message = `${leaving.name} ${kicked ? 'was removed' : 'left the room'}.`;
  state.notice = message;
  if (!state.players.length) { resetToLobby(state, null); state.closed = true; return; }
  if (state.phase === 'draft') { resetToLobby(state, `${message} Start again to deal new hands.`); return; }
  if (state.phase !== 'lobby' && state.phase !== 'finished' && state.teams.some(team => !state.players.some(player => player.team === team.id))) {
    resetToLobby(state, `${message} A team is empty; pick teams and start again.`); return;
  }
  if (state.phase === 'ready' && state.turn.giverId === playerId) prepareTurn(state, state.turn.team, now);
}

export function createGame({ code, hostId, hostName, settings = {}, now = Date.now() }) {
  if (typeof code !== 'string' || !/^[A-Z0-9]{4,8}$/.test(code)) fail('Invalid room code.');
  if (typeof hostId !== 'string' || !hostId || hostId.length > 128) fail('Invalid player ID.');
  const state = {
    schemaVersion: 1, code, hostId, createdAt: now, updatedAt: now, closed: false,
    settings: normalizeSettings(settings), players: [{ id: hostId, name: text(hostName, 'Your name', 24), team: 0, ready: true, lastSeen: now, joinedAt: now }],
    teams: [{ id: 0, name: 'Lime Legends', score: 0, roundScores: [0, 0, 0] }, { id: 1, name: 'Violet Riots', score: 0, roundScores: [0, 0, 0] }],
    customCards: [], phase: 'lobby', round: 0, deck: [], queue: [], draft: null, turn: null,
    lastTurn: null, lastRound: null, nextTeam: 0, giverCursor: [0, 0], turnNumber: 0, winner: null, notice: null,
  };
  return state;
}

export function joinGame(state, { id, name, now = Date.now() }) {
  if (state.closed) fail('This room is closed. Create a new one.', 'room_closed', 404);
  if (state.players.some(player => player.id === id)) fail('That player already joined. Resume the existing session.', 'already_joined', 409);
  inPhase(state, ['lobby']);
  if (state.players.length >= MAX_PLAYERS) fail('This room is full (20 players).', 'room_full', 409);
  if (typeof id !== 'string' || !id || id.length > 128) fail('Invalid player ID.');
  const cleanName = text(name, 'Your name', 24);
  if (state.players.some(player => player.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) fail('That name is already in the room. Add a nickname.', 'name_taken', 409);
  const sizes = state.teams.map(team => state.players.filter(player => player.team === team.id).length);
  const team = sizes[0] <= sizes[1] ? 0 : 1;
  state.players.push({ id, name: cleanName, team, ready: false, lastSeen: now, joinedAt: now });
  state.updatedAt = now; state.notice = null;
  return state;
}

/** Also call on polling reads, persisting the result when a deadline changes the phase. */
export function advanceTime(state, now = Date.now()) {
  if (state.phase === 'playing' && !state.turn.paused && Number.isFinite(state.turn.endsAt) && now >= state.turn.endsAt) {
    finishTurn(state, 'time', now); state.updatedAt = now;
  }
  return state;
}

/** Mutates trusted state. The caller must persist with a compare-and-swap revision. */
export function applyAction(state, actorId, action, now = Date.now()) {
  const actor = member(state, actorId);
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') fail('Choose a valid action.');
  advanceTime(state, now);
  switch (action.type) {
    case 'settings': {
      hostOnly(state, actor); inPhase(state, ['lobby']);
      state.settings = normalizeSettings(action.settings, state.settings);
      state.players.forEach(player => { player.ready = player.id === state.hostId; });
      break;
    }
    case 'team': {
      inPhase(state, ['lobby']);
      if (![0, 1].includes(action.team)) fail('Choose a team.');
      actor.team = action.team; actor.ready = actor.id === state.hostId; break;
    }
    case 'ready': {
      inPhase(state, ['lobby']);
      if (typeof action.ready !== 'boolean') fail('Ready must be true or false.');
      actor.ready = action.ready; break;
    }
    case 'rename-team': {
      hostOnly(state, actor); inPhase(state, ['lobby']);
      if (![0, 1].includes(action.team)) fail('Choose a team.');
      state.teams[action.team].name = text(action.name, 'Team name', 24); break;
    }
    case 'add-card': {
      inPhase(state, ['lobby']);
      if (state.customCards.filter(card => card.authorId === actor.id).length >= 5) fail('You can add up to five inside-joke cards.');
      const title = text(action.title, 'Card title', 60);
      if (state.customCards.some(card => card.title.toLocaleLowerCase() === title.toLocaleLowerCase())) fail('That custom card is already in the room.');
      const points = action.points === undefined ? 2 : action.points;
      if (!Number.isInteger(points) || points < 1 || points > 4) fail('A card is worth 1 to 4 points.');
      state.customCards.push({ id: `custom-${uuid()}`, title, description: text(action.description, 'Description', 180, true) || 'An inside joke from your room.', points, pack: 'custom', authorId: actor.id });
      break;
    }
    case 'remove-card': {
      inPhase(state, ['lobby']);
      const card = state.customCards.find(card => card.id === action.cardId);
      if (!card) fail('That card is no longer in the room.', 'card_missing', 404);
      if (card.authorId !== actor.id && actor.id !== state.hostId) fail('You can only remove your own cards.', 'card_owner_only', 403);
      state.customCards = state.customCards.filter(existing => existing.id !== action.cardId);
      break;
    }
    case 'start': {
      hostOnly(state, actor); inPhase(state, ['lobby']);
      if (state.players.length < 4) fail('Invite at least four players to start.');
      if (state.teams.some(team => state.players.filter(player => player.team === team.id).length < 2)) fail('Each team needs at least two players.');
      if (state.players.some(player => player.id !== state.hostId && !player.ready)) fail('Wait for everyone to tap Ready.');
      const builtins = CARDS.filter(card => state.settings.packs.includes(card.pack));
      const custom = state.customCards.map(card => ({ ...card }));
      const needed = Math.max(0, state.settings.deckSize - custom.length);
      if (builtins.length < needed) fail('Choose more packs or a smaller deck. There are not enough different cards.');
      if (state.settings.selection === 'draft') beginDraft(state, builtins, custom, now);
      else startDeck(state, [...custom, ...shuffle(builtins).slice(0, needed)], now);
      break;
    }
    case 'draft-select': {
      inPhase(state, ['draft']);
      const hand = state.draft.hands[actor.id];
      if (!hand) fail('You do not have a hand in this game.', 'no_hand', 403);
      const ids = action.cardIds;
      if (!Array.isArray(ids) || ids.length !== hand.required || new Set(ids).size !== ids.length || ids.some(id => !hand.ids.includes(id))) fail(`Pick exactly ${hand.required} different cards from your hand.`);
      hand.selected = [...ids]; hand.submitted = true;
      if (state.players.every(player => state.draft.hands[player.id].submitted)) {
        const chosen = state.players.flatMap(player => state.draft.hands[player.id].selected.map(id => BUILTIN.get(id)));
        startDeck(state, [...state.draft.custom, ...chosen], now);
      }
      break;
    }
    case 'begin-turn': {
      inPhase(state, ['ready']); turnMatches(state, action); giverOnly(state, actor);
      state.turn.startsAt = now; state.turn.endsAt = now + state.settings.duration * 1000;
      state.turn.remainingMs = state.settings.duration * 1000; state.phase = 'playing'; break;
    }
    case 'got-it':
    case 'skip': {
      inPhase(state, ['playing']); turnMatches(state, action, true); giverOnly(state, actor);
      if (state.turn.paused) fail('Resume the turn first.', 'paused', 409);
      if (typeof action.currentCardId !== 'string' || state.queue[0] !== action.currentCardId) fail('That card has already changed.', 'stale_card', 409);
      const id = state.queue.shift();
      if (action.type === 'got-it') {
        const points = pointsFor(state, id);
        state.turn.guessed.push(id); state.turn.points += points;
        state.teams[state.turn.team].score += points; state.teams[state.turn.team].roundScores[state.round - 1] += points;
      } else state.turn.skipped.push(id);
      if (!state.queue.length) finishTurn(state, state.turn.skipped.length ? 'all-seen' : 'deck-cleared', now);
      break;
    }
    case 'undo': {
      inPhase(state, ['playing']); turnMatches(state, action, true); giverOnly(state, actor);
      if (state.turn.paused) fail('Resume the turn first.', 'paused', 409);
      if (!state.turn.guessed.length) fail('There is no correct answer to undo.');
      const id = state.turn.guessed.pop(); const points = pointsFor(state, id);
      state.turn.points -= points; state.teams[state.turn.team].score -= points;
      state.teams[state.turn.team].roundScores[state.round - 1] -= points;
      state.queue.unshift(id); break;
    }
    case 'pause': {
      inPhase(state, ['playing']); turnMatches(state, action); hostOrGiver(state, actor);
      if (state.turn.paused) fail('The turn is already paused.', 'paused', 409);
      state.turn.remainingMs = Math.max(0, state.turn.endsAt - now); state.turn.endsAt = null; state.turn.paused = true; break;
    }
    case 'resume': {
      inPhase(state, ['playing']); turnMatches(state, action); hostOnly(state, actor);
      if (!state.turn.paused) fail('The turn is already running.', 'not_paused', 409);
      state.turn.endsAt = now + state.turn.remainingMs; state.turn.paused = false; break;
    }
    case 'end-turn': {
      inPhase(state, ['playing']); turnMatches(state, action); hostOrGiver(state, actor);
      finishTurn(state, 'ended', now); break;
    }
    case 'next-turn': {
      hostOnly(state, actor); inPhase(state, ['turn-end']); prepareTurn(state, state.nextTeam, now); break;
    }
    case 'next-round': {
      hostOnly(state, actor); inPhase(state, ['round-end']);
      state.round++; state.queue = shuffle(state.deck.map(card => card.id));
      const team = state.teams[0].score === state.teams[1].score ? state.nextTeam : state.teams[0].score < state.teams[1].score ? 0 : 1;
      prepareTurn(state, team, now); break;
    }
    case 'rematch': {
      hostOnly(state, actor); inPhase(state, ['finished']); resetToLobby(state, 'New game. Pick your settings and get ready.'); break;
    }
    case 'kick': {
      hostOnly(state, actor);
      if (action.playerId === actor.id) fail('Use Leave room to leave.');
      removePlayer(state, action.playerId, now, true); break;
    }
    case 'leave': { removePlayer(state, actor.id, now); break; }
    case 'claim-host': {
      const oldHost = state.players.find(player => player.id === state.hostId);
      if (oldHost && now - oldHost.lastSeen <= 90000) fail('The host is still connected. Host takeover unlocks after 90 seconds away.', 'host_present', 409);
      state.hostId = actor.id; state.notice = `${actor.name} is now hosting.`; break;
    }
    default: fail('Unknown game action.');
  }
  const currentActor = state.players.find(player => player.id === actorId);
  if (currentActor) currentActor.lastSeen = now;
  state.updatedAt = now;
  return state;
}

/** Personalized, least-privilege projection: hidden cards and future hands never cross the wire. */
export function publicView(state, playerId, now = Date.now()) {
  const actor = member(state, playerId);
  const playerView = player => ({
    id: player.id, name: player.name, team: player.team, ready: player.ready,
    online: now - player.lastSeen <= 20000, lastSeen: player.lastSeen, isHost: player.id === state.hostId,
  });
  const turn = state.turn;
  const currentCard = state.phase === 'playing' && turn?.giverId === actor.id && !turn.paused && state.queue.length
    ? effectiveCard(state, findCard(state, state.queue[0])) : null;
  const hand = state.phase === 'draft' ? state.draft.hands[playerId] : null;
  const draft = hand ? {
    hand: hand.ids.map(id => effectiveCard(state, BUILTIN.get(id))), selectedIds: [...hand.selected], required: hand.required,
    submitted: hand.submitted, completed: Object.values(state.draft.hands).filter(hand => hand.submitted).length, total: state.players.length,
  } : null;
  return {
    version: 1, code: state.code, phase: state.phase, hostId: state.hostId, me: playerView(actor),
    players: state.players.map(playerView), teams: clone(state.teams), settings: clone(state.settings),
    round: state.round, roundName: ROUND_NAMES[state.round - 1] || null, turnNumber: state.turnNumber,
    turn: turn ? {
      id: turn.id, team: turn.team, giverId: turn.giverId, startsAt: turn.startsAt, endsAt: turn.endsAt,
      paused: turn.paused, remainingMs: state.phase === 'playing' && !turn.paused ? Math.max(0, turn.endsAt - now) : turn.remainingMs,
      points: turn.points, guessedCount: turn.guessed.length, skippedCount: turn.skipped.length,
    } : null,
    currentCard, remainingCount: state.queue.length + (state.phase === 'playing' ? turn.skipped.length : 0), deckCount: state.deck.length,
    customCards: state.phase === 'lobby' ? clone(state.customCards) : [], draft,
    lastTurn: clone(state.lastTurn), lastRound: clone(state.lastRound), winner: clone(state.winner), notice: state.notice,
    serverNow: now,
  };
}
