import { withTestServer } from './harness.mjs';

let baseUrl;
const cookies = new Map();
let revision;
async function request(path, options = {}) {
  const id = options.body ? JSON.parse(options.body).playerId : new URL(path,baseUrl).searchParams.get('playerId');
  const response = await fetch(`${baseUrl}${path}`, { headers: { Cookie:cookies.get(id) || '', 'Content-Type': 'application/json' }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || path);
  if (data.playerId) cookies.set(data.playerId, response.headers.get('set-cookie').split(';')[0]);
  revision = data.room.revision;
  return data;
}
async function action(roomId, playerId, type, payload = {}) {
  return request(`/api/rooms/${roomId}/action`, { method: 'POST', body: JSON.stringify({ playerId, type, payload, revision }) });
}

await withTestServer(async (url) => {
baseUrl = url;
const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'Стек smoke', playerName: 'Хост', maxPlayers: 2, expansions: ['Base Game V2'] }) });
const joined = await request(`/api/rooms/${created.room.id}/join`, { method: 'POST', body: JSON.stringify({ playerName: 'Игрок 2' }) });
const roomId = created.room.id;
let state = (await action(roomId, created.playerId, 'start')).room;
const openingLoot = state.players.find((player) => player.id === created.playerId)?.hand?.[0];
if (!openingLoot) throw new Error('opening hand was not dealt');
state = (await action(roomId, created.playerId, 'playLoot', { index: 0 })).room;
if (state.game.stack.length < 2 || state.game.phase !== 'starting') throw new Error('loot could not respond to the opening Loot 1 effect');
while (state.game.stack.length) {
  state = (await action(roomId, state.game.priorityPlayerId, 'passPriority')).room;
}
state = (await action(roomId, created.playerId, 'attack', { target: 0 })).room;
if (state.game.stack.length !== 1 || state.game.priorityPlayerId !== created.playerId) throw new Error('attack declaration was not placed on the stack');
const activeView = state.players.find((player) => player.id === created.playerId);
const responseLoot = activeView?.lootPlayed < 1 + activeView.extraLoot
  ? activeView?.hand?.findIndex((card) => card.effectHint) ?? -1
  : -1;
if (responseLoot >= 0) {
  state = (await action(roomId, created.playerId, 'playLoot', { index: responseLoot })).room;
  if (state.game.stack.length < 2) throw new Error('loot response did not create a second LIFO effect');
}
let passes = 0;
while (state.game.stack.length) {
  if (++passes > 100) throw new Error('stack did not resolve');
  state = (await action(roomId, state.game.priorityPlayerId, 'passPriority')).room;
}
const log = state.game.log.map((entry) => entry.text).join(' | ');
if (!/начинает бой/.test(log)) throw new Error('combat did not start');
if (!/выбрасывает/.test(log)) throw new Error('combat roll did not resolve');
console.log(JSON.stringify({ passed: true, passes, log: state.game.log.slice(0, 8).map((entry) => entry.text) }, null, 2));
});
