import { API_BASE } from './config.mjs';
import { PACKS } from './deck.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const safeRead = (storage, key) => { try { return storage.getItem(key); } catch { return null; } };
const safeWrite = (storage, key, value) => { try { value === null ? storage.removeItem(key) : storage.setItem(key, value); } catch { /* Private browsing can disable storage. */ } };
const main = $('#main');
const rulesDialog = $('#rules-dialog');
const smallDialog = $('#small-dialog');
const packById = new Map(PACKS.map(pack => [pack.id, pack]));
let room = null;
let view = null;
let lastRender = '';
let pollTimer;
let pollBusy = false;
let actionBusy = false;
let pendingAction = null;
let connectionFailures = 0;
let toastTimer;
let offsetMs = 0;
let soundOn = safeRead(localStorage, 'namedrop:sound') === 'true';
let audioContext;
let lastTick = '';
let name = safeRead(localStorage, 'namedrop:name') || '';
let draftSelected = new Set();
let previousPhase = '';
let formDrafts = {};
let dialogReturnFocus;
let pendingConfirm;
let lastMutation = 0;
let supportDismissed = safeRead(sessionStorage, 'namedrop:support-dismissed') === 'true';
const roundTitles = ['Describe it.', 'One word.', 'Act it out.'];
const roundDescriptions = ['Use all the words, impressions, and gestures you need. Your team guesses the name on the card.', 'Same deck. Exactly one word per card. Your team can make as many guesses as they like.', 'Same deck, zero words. Your dramatic moment has arrived. Make your team guess by acting it out.'];
const roundConstraints = settings => ['Don’t say any part of the name on the card.', 'One word only. You can repeat it. No gestures or sound effects.', settings?.soundEffects ? 'No words. Gestures and nonverbal sound effects are allowed.' : 'No words or sound effects. Let your gestures do the talking.'];
const pendingControlSelector = 'select[data-setting], input[data-setting], input[name="pack"], #custom-form button[type="submit"], [data-action]:not([data-action="rules"]):not([data-action="share"]):not([data-action="copy-code"]):not([data-action="leave"]):not([data-action="draft-card"]):not([data-action="dismiss-support"])';

function setPendingControls(pending) {
  for (const element of $$(pendingControlSelector, main)) {
    if (pending) {
      if (!element.hasAttribute('data-busy-disabled')) element.dataset.busyDisabled = String(element.disabled);
      element.disabled = true;
    } else if (element.hasAttribute('data-busy-disabled')) {
      element.disabled = element.dataset.busyDisabled === 'true';
      delete element.dataset.busyDisabled;
    }
  }
  main.setAttribute('aria-busy', String(pending));
}

function toast(message, error = false) {
  const element = $('#toast');
  element.textContent = message; element.classList.toggle('error', error); element.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { element.hidden = true; }, error ? 6500 : 3500);
}
function banner(message, error = false) {
  const element = $('#connection-banner'); element.textContent = message || ''; element.hidden = !message; element.classList.toggle('error', error);
}
function sound(frequency = 660, duration = .1) {
  if (!soundOn) return;
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();
    const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
    gain.gain.setValueAtTime(.075, audioContext.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + duration);
    oscillator.connect(gain); gain.connect(audioContext.destination); oscillator.start(); oscillator.stop(audioContext.currentTime + duration);
  } catch { /* Sound is optional. */ }
}
function syncSoundButton() {
  const button = $('#sound-toggle'); button.classList.toggle('is-on', soundOn); button.setAttribute('aria-pressed', String(soundOn));
  button.setAttribute('aria-label', soundOn ? 'Turn off sound effects' : 'Turn on sound effects');
  $('#sound-waves').setAttribute('d', soundOn ? 'M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14' : 'm16 9 6 6m0-6-6 6');
}
function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = $('#confetti');
  canvas.innerHTML = Array.from({ length:45 }, () => `<i class="confetti-piece" style="left:${Math.random()*100}%;--drift:${Math.random()*220-110}px;--spin:${Math.random()*1000-500}deg;animation-delay:${Math.random()*.6}s;animation-duration:${2+Math.random()}s"></i>`).join('');
  setTimeout(() => { canvas.innerHTML = ''; }, 4000);
}
function initial(nameValue) { return escape(nameValue?.trim().slice(0, 2).toUpperCase() || '?'); }
function myId() { return view?.me?.id || room?.playerId; }
function amHost() { return view?.hostId === myId(); }
function amGiver() { return view?.turn?.giverId === myId(); }
function playerName(id) { return view?.players.find(player => player.id === id)?.name || 'A player'; }
function button(text, action, classes = '', attrs = '') { return `<button type="button" class="button ${classes}" data-action="${action}" ${attrs}>${text}</button>`; }
function codeFromLocation() { return (new URL(location.href).searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0,6); }

async function request(path, { method = 'GET', body, authenticated = true } = {}) {
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${API_BASE.replace(/\/$/, '')}${path}`, {
      method, signal:controller.signal, cache:'no-store', credentials:'omit',
      headers:{ ...(body ? { 'Content-Type':'application/json' } : {}), ...(authenticated && room?.token ? { 'X-Room-Token':room.token } : {}) },
      ...(body ? { body:JSON.stringify(body) } : {})
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(payload.error || payload.message || `The room service returned ${response.status}. Try again.`); error.status = response.status; error.code = payload.code; throw error; }
    return payload;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The connection took too long. Check your connection and try again.');
    if (error instanceof TypeError) throw new Error('Couldn’t reach the room. Check your connection; we’ll keep trying.');
    throw error;
  } finally { clearTimeout(timeout); }
}
function persistRoom() { if (room) safeWrite(sessionStorage, `namedrop:room:${room.code}`, JSON.stringify(room)); }
function adopt(payload) {
  if (!payload.view) return;
  if (view && Number.isFinite(payload.view.revision) && payload.view.revision < (view.revision ?? 0)) return;
  const oldPhase = view?.phase; const oldPoints = view?.turn?.points ?? 0;
  view = payload.view;
  offsetMs = view.serverNow - Date.now();
  connectionFailures = 0; banner('');
  if (oldPhase !== view.phase && view.phase === 'draft') draftSelected = new Set(view.draft?.selectedIds || []);
  if (oldPhase && oldPhase !== 'finished' && view.phase === 'finished') { celebrate(); sound(880, .3); }
  if (view.phase === 'playing' && view.turn?.points > oldPoints && amGiver()) { sound(740); navigator.vibrate?.(25); }
  renderRoom(); updateTimer();
}
function setRoom(payload) {
  room = { code:payload.view.code, token:payload.token, playerId:payload.playerId || payload.view.me.id };
  persistRoom(); view = null; lastRender = ''; draftSelected.clear();
  const url = new URL(location.href); url.searchParams.set('room', room.code); history.replaceState({}, '', url);
  adopt(payload); schedulePoll(900); window.scrollTo({ top:0, behavior:'instant' });
}
function forgetRoom() {
  if (room) safeWrite(sessionStorage, `namedrop:room:${room.code}`, null);
  room = null; view = null; lastRender = ''; previousPhase = ''; clearTimeout(pollTimer); banner('');
  const url = new URL(location.href); url.searchParams.delete('room'); history.replaceState({}, '', url);
  renderHome(); window.scrollTo({ top:0, behavior:'instant' });
}
function schedulePoll(delay) {
  clearTimeout(pollTimer); if (!room) return;
  pollTimer = setTimeout(poll, delay ?? (view?.phase === 'playing' ? 950 : 1800));
}
async function poll() {
  if (!room) return;
  if (pollBusy || actionBusy) { schedulePoll(450); return; }
  pollBusy = true; const session = room; const code = session.code; const mutation = lastMutation;
  try {
    const payload = await request(`/api/rooms/${code}`);
    if (room === session && mutation === lastMutation) adopt(payload);
  } catch (error) {
    // A delayed response belongs to the seat that requested it, even when a
    // player has already rejoined the same room code with a different token.
    if (room !== session || mutation !== lastMutation) return;
    if ([401,403,404,410].includes(error.status)) {
      forgetRoom(); toast(error.status === 403 ? 'You’re no longer in that room. Join or create another one.' : 'That room has closed or expired. Let’s start a new one.', true);
    } else { connectionFailures++; banner('Connection interrupted. Your seat is saved—we’re reconnecting.', true); }
  } finally { pollBusy = false; schedulePoll(connectionFailures ? Math.min(8000, 1500 * connectionFailures) : undefined); }
}
async function act(action, source) {
  if (actionBusy || !room) return false;
  actionBusy = true; pendingAction = action.type; lastMutation++; setPendingControls(true);
  if (source) { source.disabled = true; source.classList.add('is-loading'); }
  const requestId = crypto.randomUUID();
  if (['begin-turn','got-it','skip','undo','pause','resume','end-turn'].includes(action.type)) action.turnId = view?.turn?.id;
  try {
    const payload = await request(`/api/rooms/${room.code}/actions`, { method:'POST', body:{ id:requestId, action } });
    if (action.type === 'leave') { forgetRoom(); return true; }
    adopt(payload); return true;
  } catch (error) {
    toast(error.message, true);
    if ([401,403,404,410].includes(error.status) && ['not_in_room','invalid_token','room_not_found','room_expired'].includes(error.code)) forgetRoom();
    return false;
  } finally {
    actionBusy = false; pendingAction = null; setPendingControls(false);
    if (source?.isConnected) { source.disabled = false; source.classList.remove('is-loading'); }
    schedulePoll(350);
  }
}
function renderHome() {
  const joinCode = codeFromLocation(); document.body.dataset.phase = 'home';
  main.innerHTML = `<section class="hero"><div class="hero-copy"><div class="eyebrow-pill"><span class="tiny-spark">✳</span> THE GROUP CHAT HAS A GAME NIGHT</div><h1>Big clues.<br><em>Bad acting.</em></h1><p>The online party game of quick clues, wild guesses, and very questionable performances.</p><div class="hero-tags"><span class="hero-tag"><b>☺</b> 4–20 friends</span><span class="hero-tag"><b>✳</b> 3 rounds</span><span class="hero-tag"><b>✓</b> Free. No signup.</span></div></div><div class="hero-art"><div class="fallback-art" aria-hidden="true"><div class="mascot">☺</div><div class="mascot">!</div><div class="mascot">☺</div></div><img src="./hero-art.png" alt="Four joyful playing-card characters laughing, dancing, and getting ready for game night" width="1280" height="1280" fetchpriority="high"><span class="art-sticker">No dignity<br>required.</span></div></section>
  <section class="room-entry" aria-label="Play NAME DROP"><form id="create-form" class="entry-card create-card"><div class="entry-heading"><h2>Start the party.</h2><span class="entry-symbol" aria-hidden="true">＋</span></div><p>Create a room. Round up your favorite people.</p><div class="entry-fields"><div><label for="host-name">Your name</label><input id="host-name" name="name" maxlength="24" autocomplete="nickname" required placeholder="What should we call you?" value="${escape(name)}"></div><button class="button primary" type="submit">Create room</button></div><p class="inline-error" role="alert" hidden></p></form><form id="join-form" class="entry-card join-card"><div class="entry-heading"><h2>Crash the party.</h2><span class="entry-symbol" aria-hidden="true">#</span></div><p>Got an invite? Your people are waiting.</p><div class="entry-fields"><div class="name-field"><label for="join-name">Your name</label><input id="join-name" name="name" maxlength="24" autocomplete="nickname" required placeholder="Your legendary name" value="${escape(name)}"></div><div class="code-field"><label for="room-code">Room code</label><input id="room-code" class="code-input" name="code" maxlength="6" minlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" required placeholder="ABCDEF" value="${escape(joinCode)}"></div><button class="button dark" type="submit">Join room</button></div><p class="inline-error" role="alert" hidden></p></form></section>
  <section class="round-strip" aria-label="Three rounds, same cards"><div class="strip-item"><span class="strip-glyph" aria-hidden="true">✳</span><div><small>ROUND 01</small><h3>Describe it.</h3></div></div><div class="strip-item"><span class="strip-glyph" aria-hidden="true">…</span><div><small>ROUND 02</small><h3>One word.</h3></div></div><div class="strip-item"><span class="strip-glyph" aria-hidden="true">☺</span><div><small>ROUND 03</small><h3>Act it out.</h3></div></div></section><section class="how-callout"><div><h3>New here? You'll get it.</h3><p>Same cards. Three rounds. Progressively less dignity.</p></div>${button('Learn the rules', 'rules', 'subtle')}</section>`;
  const img = $('.hero-art img'); img.addEventListener('load', () => { $('.fallback-art')?.setAttribute('hidden', ''); }); img.addEventListener('error', () => { img.hidden = true; }); if (img.complete && img.naturalWidth) $('.fallback-art').hidden = true;
  if (joinCode) { setTimeout(() => { $('#join-name')?.focus({ preventScroll:true }); $('#join-form')?.scrollIntoView({ behavior:'smooth', block:'center' }); }, 100); }
}
function roomTopbar(title = 'The green room.') {
  return `<div class="room-topbar"><div class="room-title"><div class="eyebrow">${view.phase === 'lobby' ? 'MAKE YOURSELF AT HOME' : 'NAME DROP / GAME NIGHT'}</div><h1>${title}</h1></div><div class="room-tools"><button class="code-tag" data-action="copy-code" title="Copy room code"><small>ROOM CODE</small>${escape(view.code)}</button>${button('Copy invite', 'share', 'small')}${amHost()&&view.phase!=='lobby'?button('Manage players','manage-players','small subtle manage-players-button','id="manage-players-trigger"'):''}<button class="leave-button" data-action="leave">Leave room</button></div></div>${view.notice ? `<div class="notice" role="status">${escape(view.notice)}</div>` : ''}`;
}
function teamRoster(team) {
  const players = view.players.filter(player => player.team === team.id);
  return `<div class="team-card ${team.id === 1 ? 'violet-team' : ''}"><div class="team-header"><div><div class="eyebrow">TEAM ${team.id+1} · ${players.length} PLAYER${players.length===1?'':'S'}</div><h3>${escape(team.name)}</h3></div>${amHost() ? `<button class="rename-team" data-action="rename-team" data-team="${team.id}" aria-label="Rename ${escape(team.name)}" title="Rename team">✎</button>` : ''}</div><div class="team-roster">${players.length ? players.map(player => `<div class="player-row ${player.online ? '' : 'player-offline'}"><span class="avatar" aria-hidden="true">${initial(player.name)}</span><span class="player-copy"><span class="player-name">${escape(player.name)}${player.id===myId()?' <span class="you-label">(you)</span>':''}</span><span class="player-label">${player.isHost?'Host':!player.online?'Reconnecting…':player.ready?'Ready for nonsense':'Getting ready'}</span></span><span class="player-ready ${player.ready||player.isHost?'':'waiting'}" aria-label="${player.ready||player.isHost?'Ready':'Not ready'}">${player.ready||player.isHost?'✓':'·'}</span>${amHost()&&player.id!==myId()?`<button class="kick-player" data-action="kick" data-player="${escape(player.id)}" aria-label="Remove ${escape(player.name)}" title="Remove player">×</button>`:''}</div>`).join('') : '<p class="empty-roster">A legend could go here.</p>'}</div><div class="team-footer">${view.me.team===team.id ? '<button class="button subtle small full" disabled>Your team ✓</button>' : button('Join this team', 'team', 'small full', `data-team="${team.id}"`)}</div></div>`;
}
function canStartMessage() {
  if (view.players.length < 4) return `${4-view.players.length} more player${4-view.players.length===1?'':'s'} needed. Invite at least 4 people.`;
  if (view.teams.some(team => view.players.filter(player => player.team===team.id).length<2)) return 'Each team needs at least 2 players.';
  const waiting = view.players.filter(player => !player.isHost&&!player.ready);
  if (waiting.length) return `Waiting for ${waiting.map(player => player.name).join(', ')} to get ready.`;
  return 'Everyone’s ready. Let the questionable performances begin.';
}
function hostClaim() {
  const host = view.players.find(player => player.id===view.hostId);
  if (amHost() || !host || (Date.now()+offsetMs)-host.lastSeen < 90000) return '';
  return `<div class="host-away"><span>The host has been away for a while. Someone can take the wheel.</span>${button('Become host', 'claim-host', 'small')}</div>`;
}
function lobby() {
  const settings = view.settings, host = amHost(), disabled = host?'':'disabled';
  const option = (value, label, selected) => `<option value="${value}" ${value===selected?'selected':''}>${label}</option>`;
  const mineCount = view.customCards.filter(card => card.authorId===myId()).length;
  return `${roomTopbar()}<div class="room-layout"><div class="left-column"><section class="room-panel teams-panel"><div class="section-heading"><h2>Your people.</h2><span class="badge lime">${view.players.length} / 20 JOINED</span></div><p class="panel-lead">Pick a side. Betray a friend. You know the drill.</p><div class="team-grid">${view.teams.map(teamRoster).join('')}</div><div class="ready-box"><div><p><strong>${host?'You’re the host.':'Found your team?'}</strong></p><p>${host?'Start when everyone is ready.':view.me.ready?'You’re ready. The host will start.':'Let everyone know you’re ready.'}</p></div>${host?button('Start the game', 'start', 'primary'):button(view.me.ready?'Ready ✓':'I’m ready', 'ready', view.me.ready?'primary':'violet', `data-ready="${!view.me.ready}"`)}</div><p class="start-hint">${escape(canStartMessage())}</p>${hostClaim()}</section><section class="room-panel custom-panel"><div class="custom-heading"><h2>Make it personal.</h2><span class="badge">INSIDE JOKES</span></div><p class="panel-lead">Your friend’s alter ego. That one holiday. Add up to 5 cards.</p><form id="custom-form"><div class="custom-form-grid"><div><label for="custom-title">Card name</label><input id="custom-title" name="title" data-draft-key="custom-title" maxlength="60" required placeholder="Your friend after one coffee" value="${escape(formDrafts['custom-title']||'')}" ${mineCount>=5?'disabled':''}></div><div><label for="custom-points">Points</label><select id="custom-points" name="points" data-draft-key="custom-points" ${mineCount>=5?'disabled':''}>${[1,2,3,4].map(value=>option(value,value,Number(formDrafts['custom-points']||2))).join('')}</select></div></div><div class="custom-description"><label for="custom-description">Helpful description <span class="hint">(optional)</span></label><textarea id="custom-description" name="description" data-draft-key="custom-description" maxlength="180" placeholder="A clue for anyone who missed the lore…" ${mineCount>=5?'disabled':''}>${escape(formDrafts['custom-description']||'')}</textarea></div><div class="custom-form-foot"><small>${mineCount}/5 of your cards added · ${settings.scoring==='simple'?'1 point each in simple mode':'1 easy · 4 hard'}</small><button class="button small" type="submit" ${mineCount>=5?'disabled':''}>Add card ＋</button></div></form>${view.customCards.length?`<div class="custom-list">${view.customCards.map(card=>`<span class="custom-chip">${escape(card.title)}${card.authorId===myId()||host?`<button data-action="remove-card" data-card="${escape(card.id)}" aria-label="Remove ${escape(card.title)}">×</button>`:''}</span>`).join('')}</div>`:''}</section></div><div class="right-column"><section class="room-panel settings-panel"><div class="section-heading"><h2>Set the vibe.</h2><span class="badge">${host?'HOST CONTROLS':'ROOM SETTINGS'}</span></div><p class="panel-lead">${host?'Your room, your rules. Changes reset ready checks.':'The host can adjust these before the game starts.'}</p><label>Card packs</label><div class="pack-options">${PACKS.map(pack=>`<label class="pack-option" title="${escape(pack.description)}"><input type="checkbox" name="pack" value="${pack.id}" ${settings.packs.includes(pack.id)?'checked':''} ${disabled}><span>${pack.emoji} ${escape(pack.name)}</span></label>`).join('')}</div><div class="settings-grid"><div class="settings-field"><label for="setting-duration">Seconds per turn</label><select id="setting-duration" data-setting="duration" ${disabled}>${[30,45,60,90].map(value=>option(value,`${value} seconds${value===60?' · classic':''}`,settings.duration)).join('')}</select></div><div class="settings-field"><label for="setting-deckSize">Cards in the deck</label><select id="setting-deckSize" data-setting="deckSize" ${disabled}>${[20,30,40,50,60].map(value=>option(value,`${value} cards${value===40?' · classic':''}`,settings.deckSize)).join('')}</select></div><div class="settings-field"><label for="setting-scoring">Scoring</label><select id="setting-scoring" data-setting="scoring" ${disabled}>${option('classic','Classic · 1–4 points',settings.scoring)}${option('simple','Simple · 1 point',settings.scoring)}</select></div><div class="settings-field"><label for="setting-selection">Build the deck</label><select id="setting-selection" data-setting="selection" ${disabled}>${option('quick','Quick start',settings.selection)}${option('draft','Choose your cards',settings.selection)}</select></div></div><label class="switch-line"><input id="setting-soundEffects" type="checkbox" data-setting="soundEffects" ${settings.soundEffects?'checked':''} ${disabled}>Allow sound effects in charades</label></section><aside class="room-tip"><h3>One deck. Three plot twists.</h3><p>Describe it. Then one word. Then charades. The same cards come back—your increasingly weird clues become the best part.</p><button class="text-button" data-action="rules"><span>?</span> Read the rules together</button></aside></div></div><p class="hint" style="text-align:center;margin:20px 0 0">Play in the same room or start your own group call. Each player needs their own screen.</p><div class="mobile-leave-container">${button('Leave room', 'leave', 'small subtle mobile-leave', 'style="display:none"')}</div>`;
}
function progress() { return `<div class="round-progress">${['Describe','One word','Charades'].map((label,index)=>`<span class="round-pill ${view.round===index+1?'active':view.round>index+1?'done':''}">${view.round>index+1?'✓ ':`${index+1} · `}${label}</span>`).join('')}</div>`; }
function scores() {
  const team = (number) => { const t=view.teams[number]; return `<div class="score-team ${number?'team-violet':''} ${view.turn?.team===number&&view.phase!=='finished'?'active-team':''}"><div class="score-label">${escape(t.name)}<small>${view.me.team===number?'Your team':'The competition'}</small></div><span class="score-number">${t.score}</span></div>`; };
  return `<div class="scorebar">${team(0)}<div class="score-middle"><strong>${view.round}/3</strong>ROUND</div>${team(1)}</div>`;
}
function rosterStrip() { return `<div class="game-roster-strip">${view.players.map(player=>`<span><i class="online-dot ${player.online?'online':''}" aria-label="${player.online?'Online':'Reconnecting'}"></i>${escape(player.name)}${player.id===myId()?' (you)':''}</span>`).join('')}</div>`; }
function readyStage() {
  const giver = amGiver();
  return `${progress()}<div class="round-intro"><h2>${roundTitles[view.round-1]}</h2><p>${roundDescriptions[view.round-1]}</p><p class="rule-constraint">${roundConstraints(view.settings)[view.round-1]}</p><div class="turn-callout"><div class="eyebrow">${escape(view.teams[view.turn.team].name)} ARE UP</div><h3>${giver?'You’re the clue giver!':`${escape(playerName(view.turn.giverId))} gives the clues.`}</h3>${giver?button(`Start my ${view.settings.duration}s turn`, 'begin-turn', 'primary'):`<div class="waiting-lines" aria-hidden="true"><i></i><i></i><i></i></div><p>Waiting for ${escape(playerName(view.turn.giverId))} to start.</p>`}<p>${giver?'Make sure your team can hear you. Only you will see the card.':view.me.team===view.turn.team?'Get ready to guess out loud. Your screen won’t reveal the answer.':'Sit back and enjoy the show. Your team goes next.'}</p></div></div>`;
}
function playingStage() {
  const giver = amGiver(), host = amHost(), paused = view.turn.paused, card = view.currentCard;
  const pack = card ? packById.get(card.pack) : null;
  return `${progress()}<div class="game-info-row"><div class="giver-label"><strong>${giver?'Your moment. Make it weird.':`${escape(playerName(view.turn.giverId))} is giving clues`}</strong>${escape(view.teams[view.turn.team].name)}</div><div class="timer ${paused?'is-paused':''}" role="timer" aria-label="Time remaining"><span aria-hidden="true">◷</span><span id="timer-value">${paused?'Paused':'00:60'}</span></div></div><div class="timer-track" aria-hidden="true"><div class="timer-fill"></div></div>${card&&!paused?`<article class="play-card"><div class="card-top"><span>${escape(pack?.name||'YOUR INSIDE JOKE')}</span><span class="point-pip">${card.points} ${card.points===1?'point':'points'}</span></div><h2>${escape(card.title)}</h2>${view.round===1?`<p class="card-description">${escape(card.description)}</p>`:`<p class="card-rule-reminder">${view.round===2?'ONE WORD. MAKE IT COUNT.':view.settings.soundEffects?'NO WORDS. SOUND EFFECTS OK.':'SILENT CHARADES. GO BIG.'}</p>`}</article><div class="card-actions">${button('Skip', 'skip', '', `data-card="${escape(card.id)}"`)}${button('Got it! ✓', 'got-it', 'primary', `data-card="${escape(card.id)}"`)}</div>`:`<div class="play-card card-back"><div class="back-face" aria-hidden="true">${paused?'Ⅱ':'☺'}</div><h2>${paused?'A little breather.':view.me.team===view.turn.team?'Your wildest guess?':'Enjoy the performance.'}</h2><p>${paused?'The clock is paused. The host will resume when everyone is ready.':view.me.team===view.turn.team?'Listen to your clue giver and guess out loud. The answer is only on their screen.':'The other team is guessing. Remember the clues—they might come in handy later.'}</p></div>${!paused?`<p class="watch-instruction">${view.round===3?'Watch closely. This is the good bit.':'Say your guesses out loud.'}</p>`:''}`}<div class="game-meta"><span>${view.remainingCount} / ${view.deckCount} cards left</span><span>${view.turn.guessedCount} guessed · +${view.turn.points} points this turn</span></div><div class="game-controls">${giver&&!paused?`<button data-action="undo" ${!view.turn.guessedCount?'disabled':''}>Undo last correct</button>`:''}${!paused&&(host||giver)?'<button data-action="pause">Pause game</button>':''}${paused&&host?'<button data-action="resume">Resume game</button>':''}${host||giver?'<button data-action="end-turn">End turn</button>':''}</div>${giver&&!paused?'<p class="keyboard-hint"><kbd>Space</kbd> Got it <kbd>S</kbd> Skip · Cards skipped this turn return for the next team.</p>':''}`;
}
function recapStage() {
  const last = view.lastTurn;
  const isRoundEnd = view.phase === 'round-end';
  const reasons = { 'time':'The clock had other plans.', 'timeout':'The clock had other plans.', 'manual':'A little breather before the next team.', 'all-skipped':'Every remaining card was skipped. They’ll return next turn.', 'no-cards':'Every remaining card was skipped. They’ll return next turn.', 'giver-left':'The clue giver left. Your points are saved.' };
  return `${progress()}<div class="turn-recap"><span class="eyebrow">${isRoundEnd?'THE WHOLE DECK. DONE.':escape(view.teams[last?.team??0].name)}</span><h2>${isRoundEnd?'Round complete!':'Time to switch.'}</h2><p>${isRoundEnd?'Same cards next round. A whole new kind of chaos.':escape(reasons[last?.reason]||'Nice work. Let the next team have their moment.')}</p>${isRoundEnd?`<div class="round-scores">${view.teams.map(team=>`<div class="round-score-card"><strong>+${team.roundScores[view.round-1]}</strong><p>${escape(team.name)}</p><small>${team.score} total points</small></div>`).join('')}</div>`:`<div class="recap-points"><strong>+${last?.points||0}</strong><span>points this turn</span></div>`}${last?.cards?.length?`<div class="recap-cards">${last.cards.map(card=>`<span class="recap-card">${escape(card.title)}<b>+${card.points}</b></span>`).join('')}</div>`:'<p class="recap-empty">No cards this time. The comeback will be spectacular.</p>'}<div class="recap-actions">${amHost()?button(isRoundEnd?`Next: ${roundTitles[view.round]}`:'Next team’s turn',isRoundEnd?'next-round':'next-turn','primary'):`<p>Waiting for ${escape(playerName(view.hostId))} to start ${isRoundEnd?'the next round':'the next turn'}.</p>`}</div>${isRoundEnd?'<p class="hint" style="color:#fff9;margin:15px 0 0">The team with fewer total points starts the next round.</p>':''}</div>`;
}
function supportCard() {
  if (supportDismissed) return '';
  return `<aside class="support-card" aria-labelledby="support-title"><div class="support-spark" aria-hidden="true">★</div><div class="support-copy"><span class="eyebrow">GOOD TIMES. FREE GAME.</span><h2 id="support-title">Enjoyed the chaos?</h2><p>A GitHub star helps more people find NAME DROP. It’s a little way to support the game.</p><div class="support-actions"><a class="button primary" href="https://github.com/aditya9729/aditya9729.github.io" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">★</span> Star on GitHub<span class="sr-only"> (opens in a new tab)</span></a><button type="button" class="support-dismiss" data-action="dismiss-support">Maybe later</button></div><p class="support-note">Opens GitHub. Sign in there and tap Star. Playing here is always free.</p></div></aside>`;
}
function finished() {
  const winnerIds = view.winner?.teamIds || [];
  const title = view.winner?.tied ? 'Shared glory.<br><span>Double the legends.</span>' : `${escape(view.teams[winnerIds[0]??0].name)}<br><span>take the glory.</span>`;
  return `${roomTopbar('Absolute scenes.')}<section class="game-stage finished-stage"><div class="stage-inner"><div class="winner-kicker">THREE ROUNDS. ZERO DIGNITY. ALL LEGENDS.</div><h2 class="winner-title">${title}</h2><p>We’ll be talking about that charades round for a while.</p><div class="winner-scores"><div class="winner-row header"><span>TEAM</span><span>DESCRIBE</span><span>ONE WORD</span><span>CHARADES</span><span>TOTAL</span></div>${view.teams.map(team=>`<div class="winner-row"><span>${escape(team.name)}</span>${team.roundScores.map(score=>`<span>${score}</span>`).join('')}<strong>${team.score}</strong></div>`).join('')}</div><div class="winner-actions">${amHost()?button('Run it back', 'rematch', 'violet'):'<p>Ready for a rematch? Your host can start another game.</p>'}${button('Copy room invite','share','subtle')}</div><p class="winner-footnote">Same friends, fresh deck. A rematch returns everyone to the lobby.</p></div></section>${supportCard()}${rosterStrip()}${hostClaim()}<div class="mobile-leave-container">${button('Leave room','leave','small subtle')}</div>`;
}
function draftView() {
  const draft = view.draft;
  return `${roomTopbar('Pick your chaos.')}<div class="draft-intro"><span class="eyebrow">THE SAME CARDS RETURN IN ALL THREE ROUNDS</span><h2>${draft.submitted?'Excellent taste.':'Which ones make you laugh?'}</h2><p>Choose <strong>${draft.required} cards</strong> to add to the shared deck. Pick names you know—or a description you can make work.</p></div>${draft.submitted?`<section class="draft-wait"><div class="big-check" aria-hidden="true">✓</div><h3>Your cards are in.</h3><p>${draft.completed}/${draft.total} players have chosen. The game starts when everyone is done.</p></section>`:`<div class="draft-grid">${draft.hand.map(card=>`<button id="draft-card-${escape(card.id)}" class="draft-card ${draftSelected.has(card.id)?'selected':''}" data-action="draft-card" data-card="${escape(card.id)}" aria-pressed="${draftSelected.has(card.id)}"><span class="draft-check" aria-hidden="true">${draftSelected.has(card.id)?'✓':''}</span><span class="point-pip">${view.settings.scoring==='simple'?1:card.points} pt</span><h3>${escape(card.title)}</h3><p>${escape(card.description)}</p></button>`).join('')}</div><div class="draft-bottom"><p><strong>${draftSelected.size}/${draft.required}</strong> selected<br>${draft.completed}/${draft.total} players ready</p>${button('These are my cards', 'draft-submit', 'primary', draftSelected.size===draft.required?'':'disabled')}</div>`}${rosterStrip()}${hostClaim()}`;
}
function roomSignature() {
  if (!view) return '';
  const host = view.players.find(player => player.id === view.hostId);
  const hostRecoverable = !!host && (Date.now() + offsetMs) - host.lastSeen >= 90000;
  return JSON.stringify({ ...view, hostRecoverable, revision:0, serverNow:0, players:view.players.map(({lastSeen,...player})=>player), me:{...view.me,lastSeen:0}, turn:view.turn?{...view.turn,remainingMs:0}:null });
}
function renderRoom(force = false) {
  if (!view) return;
  const signature = roomSignature(); if (!force && signature === lastRender) return;
  const focused = document.activeElement?.id;
  const selection = document.activeElement && 'selectionStart' in document.activeElement ? [document.activeElement.selectionStart,document.activeElement.selectionEnd] : null;
  lastRender = signature; document.body.dataset.phase = view.phase;
  if (view.phase === 'lobby') main.innerHTML = lobby();
  else if (view.phase === 'draft') main.innerHTML = draftView();
  else if (view.phase === 'finished') main.innerHTML = finished();
  else main.innerHTML = `${roomTopbar(view.phase==='ready'?'You’re up.':view.phase==='playing'?'Make it a good one.':'Good stuff.')} ${scores()}<section class="game-stage"><div class="stage-inner">${view.phase==='ready'?readyStage():view.phase==='playing'?playingStage():recapStage()}</div></section>${rosterStrip()}${hostClaim()}<div class="mobile-leave-container">${button('Leave room','leave','small subtle mobile-leave','style="display:none"')}</div>`;
  if (pendingAction) setPendingControls(true);
  if (focused && document.getElementById(focused)) {
    const element = document.getElementById(focused); element.focus({ preventScroll:true });
    if (selection && typeof element.setSelectionRange==='function') { try { element.setSelectionRange(...selection); } catch { /* Non-text inputs have no range. */ } }
  }
  if (previousPhase && previousPhase !== view.phase && previousPhase !== 'lobby') main.scrollIntoView({ behavior:'smooth', block:'start' });
  previousPhase = view.phase;
}
function updateTimer() {
  if (!view || view.phase !== 'playing') return;
  const timer = $('#timer-value'), fill = $('.timer-fill'); if (!timer) return;
  const remaining = view.turn.paused ? view.turn.remainingMs : Math.max(0, view.turn.endsAt-Date.now()-offsetMs);
  const seconds = Math.ceil(remaining/1000);
  timer.textContent = view.turn.paused ? 'Paused' : `${Math.floor(seconds/60).toString().padStart(2,'0')}:${(seconds%60).toString().padStart(2,'0')}`;
  timer.parentElement.classList.toggle('is-urgent', !view.turn.paused&&seconds>0&&seconds<=5);
  if (fill) fill.style.width = `${Math.max(0,Math.min(100,remaining/(view.settings.duration*1000)*100))}%`;
  const tick = `${view.turn.id}:${seconds}`;
  if (!view.turn.paused&&seconds>0&&seconds<=5&&lastTick!==tick) { lastTick=tick; sound(360,.07); }
}
setInterval(updateTimer, 100);

function openRules() { dialogReturnFocus=document.activeElement; if (!rulesDialog.open) rulesDialog.showModal(); }
function closeRules() { rulesDialog.close(); dialogReturnFocus?.focus?.(); }
function openPlayerManager() {
  if (!amHost()) return;
  dialogReturnFocus=document.activeElement;
  smallDialog.innerHTML=`<div class="manage-header"><h2 id="small-dialog-title">Your people.</h2>${button('×','close-small','icon-button manage-close','aria-label="Close player management"')}</div><p>Someone stepped out? Remove them here so the game can keep going.</p><ul class="manage-roster">${view.players.map(player=>`<li class="manage-player"><span class="avatar" aria-hidden="true">${initial(player.name)}</span><span class="manage-player-copy"><strong>${escape(player.name)}</strong><span>${escape(view.teams[player.team].name)} · ${player.isHost?'Host':player.online?'Online':'Away / reconnecting'}</span></span>${player.id===myId()?'<span class="badge">YOU</span>':button('Remove','kick','small subtle',`data-player="${escape(player.id)}" aria-label="Remove ${escape(player.name)}"`)}</li>`).join('')}</ul><div class="manage-note">Removing a player during card selection restarts the lobby. During a game, removing the last person on a team also returns everyone to the lobby.</div>${button('Done','close-small','primary full')}`;
  if (!smallDialog.open) smallDialog.showModal();
  $('.manage-close',smallDialog)?.focus();
}
function removalDescription(playerId) {
  const player=view.players.find(player=>player.id===playerId);
  let description=`${player?.name||'This player'} will leave the room.`;
  if(view.phase==='draft') description+=' Card selection will be cancelled and everyone will return to the lobby to deal new hands.';
  else if(!['lobby','finished'].includes(view.phase)&&player&&view.players.filter(member=>member.team===player.team).length===1) description+=' They are the last person on their team, so everyone will return to the lobby and scores will reset.';
  else if(view.turn?.giverId===playerId&&view.phase==='ready') description+=' The next teammate will become the clue giver.';
  else if(view.turn?.giverId===playerId&&view.phase==='playing') description+=' Their turn will end. Points already earned will stay.';
  return description;
}
function confirmAction(title, description, label, action) {
  pendingConfirm=action; dialogReturnFocus=document.activeElement;
  smallDialog.innerHTML=`<h2 id="small-dialog-title">${escape(title)}</h2><p>${escape(description)}</p><div class="modal-actions">${button('Stay here','close-small','subtle')}${button(escape(label),'confirm-action','primary')}</div>`;
  if (!smallDialog.open) smallDialog.showModal();
  $('[data-action="close-small"]',smallDialog)?.focus();
}
async function copy(text, success) {
  try { await navigator.clipboard.writeText(text); }
  catch { const input=document.createElement('textarea'); input.value=text; input.style.position='fixed'; input.style.opacity='0'; document.body.append(input); input.select(); const ok=document.execCommand('copy'); input.remove(); if(!ok){ toast('Copy this from your address bar to invite friends.',true); return; } }
  toast(success);
}
document.addEventListener('click', async event => {
  const element=event.target.closest('[data-action]'); if(!element || element.disabled) return;
  const type=element.dataset.action;
  if (type==='rules') { openRules(); return; }
  if (type==='close-rules') { closeRules(); return; }
  if (type==='sound') { soundOn=!soundOn; safeWrite(localStorage,'namedrop:sound',String(soundOn)); syncSoundButton(); if(soundOn) sound(740,.12); return; }
  if (type==='dismiss-support') {
    supportDismissed = true; safeWrite(sessionStorage, 'namedrop:support-dismissed', 'true');
    element.closest('.support-card')?.remove();
    ($('[data-action="rematch"]', main) || $('.winner-actions [data-action="share"]', main))?.focus({ preventScroll:true });
    return;
  }
  if (type==='close-small') { smallDialog.close(); dialogReturnFocus?.focus?.(); return; }
  if (type==='confirm-action') { smallDialog.close(); const action=pendingConfirm; pendingConfirm=null; if(action) await act(action); return; }
  if (!view) return;
  if (type==='manage-players') { openPlayerManager(); return; }
  if (type==='copy-code') { await copy(view.code,'Room code copied. Round up your people.'); return; }
  if (type==='share') { const url=new URL(location.href); url.search=''; url.searchParams.set('room',view.code); await copy(url.href,'Invite link copied. Send it to your group.'); return; }
  if (type==='leave') { confirmAction('Heading out?','You’ll leave this room. Your friends can keep playing.','Leave room',{type:'leave'}); return; }
  if (type==='kick') { confirmAction('Remove this player?',removalDescription(element.dataset.player),'Remove player',{type:'kick',playerId:element.dataset.player}); return; }
  if (type==='end-turn') { confirmAction('Call it a turn?','Your points stay. The remaining cards go to the next team.','End turn',{type:'end-turn'}); return; }
  if (type==='rename-team') {
    const team=view.teams[Number(element.dataset.team)]; dialogReturnFocus=element;
    smallDialog.innerHTML=`<h2 id="small-dialog-title">A legendary name.</h2><form id="rename-form" data-team="${team.id}"><label for="team-name">Team name</label><input id="team-name" name="name" maxlength="24" required value="${escape(team.name)}"><div class="modal-actions">${button('Cancel','close-small','subtle')}<button class="button primary" type="submit">Save name</button></div></form>`;
    smallDialog.showModal(); $('#team-name').select(); return;
  }
  if (type==='draft-card') {
    const id=element.dataset.card;
    if(draftSelected.has(id)) draftSelected.delete(id);
    else if(draftSelected.size<view.draft.required) draftSelected.add(id);
    else { toast(`Choose ${view.draft.required} cards. Deselect one to swap it.`); return; }
    renderRoom(true); return;
  }
  if (type==='draft-submit') { await act({type:'draft-select',cardIds:[...draftSelected]},element); return; }
  let action={type};
  if(type==='team') action.team=Number(element.dataset.team);
  if(type==='ready') action.ready=element.dataset.ready==='true';
  if(type==='remove-card') action.cardId=element.dataset.card;
  if(type==='got-it'||type==='skip') action.currentCardId=element.dataset.card;
  await act(action,element);
});
document.addEventListener('input', event => {
  if(event.target.dataset.draftKey) formDrafts[event.target.dataset.draftKey]=event.target.value;
  if(event.target.id==='room-code') event.target.value=event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);
});
document.addEventListener('change', async event => {
  if(event.target.dataset.draftKey) formDrafts[event.target.dataset.draftKey]=event.target.value;
  if(!view||!amHost()||view.phase!=='lobby') return;
  let settings;
  if(event.target.name==='pack') settings={packs:$$('input[name="pack"]:checked').map(input=>input.value)};
  else if(event.target.dataset.setting) { const key=event.target.dataset.setting; settings={ [key]:event.target.type==='checkbox'?event.target.checked:['duration','deckSize'].includes(key)?Number(event.target.value):event.target.value }; }
  if(settings) { const ok=await act({type:'settings',settings}); if(!ok) renderRoom(true); }
});
document.addEventListener('submit', async event => {
  const form=event.target; if(!['create-form','join-form','custom-form','rename-form'].includes(form.id)) return;
  event.preventDefault(); const fields=new FormData(form); const submit=$('button[type="submit"]',form);
  if(form.id==='create-form'||form.id==='join-form') {
    if(actionBusy) return; actionBusy=true; submit.disabled=true; submit.classList.add('is-loading'); const errorElement=$('.inline-error',form); errorElement.hidden=true;
    const displayName=String(fields.get('name')).trim();
    try {
      if(!displayName) throw new Error('Give us a name for the room.');
      const isJoin=form.id==='join-form'; const code=String(fields.get('code')||'').trim().toUpperCase();
      if(isJoin&&!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Room codes have 6 letters or numbers.');
      const payload=await request(isJoin?`/api/rooms/${code}/join`:'/api/rooms',{method:'POST',body:{name:displayName},authenticated:false});
      name=displayName; safeWrite(localStorage,'namedrop:name',name); setRoom(payload); sound(520,.12);
    } catch(error) { errorElement.textContent=error.message; errorElement.hidden=false; }
    finally { actionBusy=false; if(submit.isConnected){submit.disabled=false;submit.classList.remove('is-loading');} }
    return;
  }
  if(form.id==='custom-form') {
    const ok=await act({type:'add-card',title:String(fields.get('title')),description:String(fields.get('description')),points:Number(fields.get('points'))},submit);
    if(ok){ formDrafts={}; renderRoom(true); toast('That’s going to be a good one. Card added.'); }
  }
  if(form.id==='rename-form') { const ok=await act({type:'rename-team',team:Number(form.dataset.team),name:String(fields.get('name'))},submit); if(ok) smallDialog.close(); }
});
for (const dialog of [rulesDialog,smallDialog]) dialog.addEventListener('click', event => {
  if(event.target!==dialog) return; const rect=dialog.getBoundingClientRect();
  if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom){dialog.close();dialogReturnFocus?.focus?.();}
});
smallDialog.addEventListener('close', () => {
  const target=dialogReturnFocus?.isConnected?dialogReturnFocus:$('#manage-players-trigger')||$('.header-actions [data-action="rules"]');
  target?.focus?.({preventScroll:true});
});
document.addEventListener('keydown', event => {
  if(event.repeat||event.ctrlKey||event.metaKey||event.altKey||rulesDialog.open||smallDialog.open||/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)||event.target.isContentEditable||event.target.closest('button,a')) return;
  if(view?.phase!=='playing'||!amGiver()||view.turn.paused||!view.currentCard) return;
  if(event.code==='Space'||event.key.toLowerCase()==='s') { event.preventDefault(); const type=event.code==='Space'?'got-it':'skip'; act({type,currentCardId:view.currentCard.id},$(`[data-action="${type}"]`)); }
});
window.addEventListener('online', () => { banner('Back online. Reconnecting to your room…'); schedulePoll(100); });
window.addEventListener('offline', () => { if(room) banner('You’re offline. Your seat is saved—reconnect to keep playing.',true); });
document.addEventListener('visibilitychange', () => { if(!document.hidden&&room) schedulePoll(100); });
syncSoundButton();
async function boot() {
  const code=codeFromLocation(); const saved=code&&safeRead(sessionStorage,`namedrop:room:${code}`);
  if(saved) {
    try {
      const parsed=JSON.parse(saved); if(!parsed.token||!parsed.playerId||parsed.code!==code) throw new Error('Invalid saved room.'); room=parsed;
      const payload=await request(`/api/rooms/${code}`); adopt(payload); schedulePoll(); return;
    } catch(error) {
      if(error.status&&[401,403,404,410].includes(error.status)){safeWrite(sessionStorage,`namedrop:room:${code}`,null);room=null;toast('That seat is no longer available. You can join again.',true);}
      else if(room){banner('Reconnecting to your room. Your seat is saved.',true);main.innerHTML='<div class="boot"><span class="loader"></span><p>Finding your friends…</p><button class="button subtle" id="abandon-reconnect">Back to start</button></div>';$('#abandon-reconnect').addEventListener('click',forgetRoom);schedulePoll(1200);return;}
    }
  }
  renderHome();
}
boot();
