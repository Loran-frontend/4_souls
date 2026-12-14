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
if (state.game.choice) {
  const who=state.game.priorityPlayerId;
  const {room:privateView}=await request(`/api/rooms/${roomId}?playerId=${encodeURIComponent(who)}`);
  const index=privateView.game.choice.cards.findIndex(c=>!['bobs_brain','restock','dark_bum'].includes(c.key));
  state=(await action(roomId,who,'choose',{index:index<0?privateView.game.choice.cards.findIndex(c=>c.key==='restock'):index})).room;
  if(state.game.choice?.kind==='restock') state=(await action(roomId,who,'choose',{index:-1})).room;
}
state = (await request(`/api/rooms/${roomId}?playerId=${encodeURIComponent(created.playerId)}`)).room;
const initialLoot=state.players[0].extraLoot;
const openingLoot = state.players.find((player) => player.id === created.playerId)?.hand?.[0];
if (!openingLoot) throw new Error('opening hand was not dealt');
state = (await action(roomId, created.playerId, 'activateCharacter')).room;
if (state.game.stack.length !== 2 || state.game.stack[1].kind !== 'character') throw new Error('Expected character response over loot draw');
while (state.game.stack.length || state.game.choice) {
  state = (await action(roomId, state.game.priorityPlayerId, state.game.choice?'choose':'passPriority',{index:0})).room;
}
if (state.players[0].extraLoot !== initialLoot+1) throw new Error('Character response lost');
const target = state.game.activeMonsters.findIndex(m=>m.attackable);
state = (await action(roomId, created.playerId, 'attack', { target })).room;
if (state.game.stack.length !== 1 || state.game.priorityPlayerId !== created.playerId) throw new Error('attack declaration was not placed on the stack');
let passes = 0;
let sawRoll=false, sawCombat=false;
while (state.game.stack.length || state.game.choice) {
  sawRoll ||= state.game.stack.some(e=>e.kind==='attackRoll');
  sawCombat ||= !!state.game.combat;
  if (++passes > 250) throw new Error('stack did not resolve');
  state = (await action(roomId, state.game.priorityPlayerId, state.game.choice?'choose':'passPriority',{index:0})).room;
}
if(!sawCombat || !sawRoll || state.game.combat) throw new Error('Combat did not start, roll and finish');
console.log(JSON.stringify({ passed: true, passes, log: state.game.log.slice(0, 8).map((entry) => entry.text) }, null, 2));
});
