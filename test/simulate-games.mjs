import { withTestServer } from './harness.mjs';

let baseUrl;
const TURN_LIMIT = 800;

const cookies = new Map();
let revision;
async function request(path, options = {}) {
  const id = options.body ? JSON.parse(options.body).playerId : new URL(path,baseUrl).searchParams.get('playerId');
  const response = await fetch(`${baseUrl}${path}`, { headers: { Cookie:cookies.get(id) || '', 'Content-Type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status}: ${data.error || path}`);
  if (data.playerId) cookies.set(data.playerId, response.headers.get('set-cookie').split(';')[0]);
  revision = data.room.revision;
  return data;
}

async function action(roomId, playerId, type, payload = {}) {
  return request(`/api/rooms/${roomId}/action`, { method: 'POST', body: JSON.stringify({ playerId, type, payload, revision }) });
}

function assertState(state, label) {
  const game = state.game;
  if (!game) throw new Error(`${label}: game disappeared`);
  if (game.stack.length && !state.players.some((player) => player.id === game.priorityPlayerId)) throw new Error(`${label}: invalid priority`);
  if (game.activePlayerIndex < 0 || game.activePlayerIndex >= state.players.length) throw new Error(`${label}: invalid active player`);
  if (game.activeMonsters.length > (game.slots?.monsters || 2)) throw new Error(`${label}: more active monsters than available slots`);
  for (const player of state.players) {
    if (player.hp < 0 || player.hp > player.maxHp) throw new Error(`${label}: invalid HP for ${player.name}`);
    if (player.souls < 0) throw new Error(`${label}: invalid souls for ${player.name}`);
  }
}

async function settleStack(roomId, state) {
  let guard = 0;
  while (state.game.stack.length || state.game.choice) {
    if (++guard > 240) throw new Error('stack did not settle');
    const priority = state.game.priorityPlayerId;
    const result = await action(roomId, priority, state.game.choice ? 'choose' : 'passPriority',{index:0});
    state = result.room;
    assertState(state, 'settle');
  }
  return state;
}

async function playGame(number, playerCount) {
  const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: `Тест ${number}`, playerName: 'Тестер 1', maxPlayers: playerCount, expansions: ['Base Game V2'] }) });
  const roomId = created.room.id;
  const players = [created.playerId];
  for (let index = 1; index < playerCount; index += 1) {
    const joined = await request(`/api/rooms/${roomId}/join`, { method: 'POST', body: JSON.stringify({ playerName: `Тестер ${index + 1}` }) });
    players.push(joined.playerId);
  }
  let state = (await action(roomId, players[0], 'start')).room;
  assertState(state, `game ${number} start`);
  let attacks = 0;
  let turns = 0;
  let maxStack = 0;
  let combatRolls = 0;
  let automatedLoot = 0;

  while (!state.game.winner && turns < TURN_LIMIT) {
    turns += 1;
    maxStack = Math.max(maxStack, state.game.stack.length);
    if (state.game.stack.length || state.game.choice) {
      const before = state.game.combat?.rolls || 0;
      state = await settleStack(roomId, state);
      combatRolls += Math.max(0, (state.game.combat?.rolls || 0) - before);
      continue;
    }
    const active = state.players[state.game.activePlayerIndex];
    if (!active) throw new Error(`game ${number}: no active player`);
    const viewer = state.players.find((player) => Array.isArray(player.hand));
    if (viewer?.id !== active.id) state = (await request(`/api/rooms/${roomId}?playerId=${encodeURIComponent(active.id)}`)).room;
    const activeView = state.players.find((player) => player.id === active.id) || active;
    const lootIndex = Array.isArray(activeView.hand) && activeView.lootPlayed < 1 + activeView.extraLoot
      ? activeView.hand.findIndex((card) => ['coins','bomb','soul','treasure','trinket','health','shield','strength','chariot','empress'].includes(card.kind))
      : -1;
    if (lootIndex > -1) {
      state = (await action(roomId, active.id, 'playLoot', { index: lootIndex })).room;
      automatedLoot += 1;
      assertState(state, `game ${number} loot`);
      continue;
    }
    if(state.game.mustAttack || state.game.deckAttacks || state.game.forcedMonster) {
      const target=state.game.deckAttacks || !state.game.forcedMonster?'deck':state.game.activeMonsters.findIndex(m=>m.id===state.game.forcedMonster);
      state=(await action(roomId,active.id,'attack',{target})).room;
      attacks++;
      continue;
    }
    if (!active.attackMade && state.game.activeMonsters.length) {
      const targetIndex = state.game.activeMonsters.findIndex(m => m.attackable && (m.evasion<=4 && m.hp<=4 || !state.game.decks.monster));
      const result = await action(roomId, active.id, 'attack', { target: targetIndex >= 0 ? targetIndex : 'deck' });
      state = result.room;
      attacks += 1;
      maxStack = Math.max(maxStack, state.game.stack.length);
      state = await settleStack(roomId, state);
      continue;
    }
    if (!active.attackMade && !state.game.activeMonsters.length) {
      const result = await action(roomId, active.id, 'attack', { target: 'deck' });
      state = result.room;
      attacks += 1;
      state = await settleStack(roomId, state);
      continue;
    }
    state = (await action(roomId, active.id, 'endTurn')).room;
    assertState(state, `game ${number} turn ${turns}`);
  }

  return { turns, attacks, automatedLoot, maxStack, winner: state.game.winner?.name || 'stress-limit', completed: Boolean(state.game.winner), stressed: !state.game.winner, players: state.players.length };
}

await withTestServer(async (url) => {
  baseUrl = url;
  const results = [];
  let index = 1;
  for (const playerCount of [1, 2, 3, 4]) {
    for (let sample = 0; sample < 5; sample += 1) results.push(await playGame(index++, playerCount));
  }
  if (results.some(game=>!game.completed)) throw new Error('Parties exceeding the turn limit: '+JSON.stringify(results.filter(game=>!game.completed)));
  console.log(JSON.stringify({ games: results.length, completed: results.filter((result) => result.completed).length, stressLimited: results.filter((result) => result.stressed).length, results, passed: true }, null, 2));
});
