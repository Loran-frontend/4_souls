import assert from 'node:assert/strict';
import { applyAction, botMove, basePlayer } from '../server.js';

const sets=['Base Game V2','Four Souls+ V2','Requiem','Gold Box V2'];
const allSets=[...sets,'Alt Art','Anniversary','Promos','Summer of Isaac','The Unboxing of Isaac'];
const combinations=Array.from({length:8},(_,mask)=>sets.filter((_,i)=>!i || (mask & (1<<(i-1)))));

for (let size = 1; size <= 4; size++) {
  for (let i = 0; i < 300; i++) {
    const seed=Number(process.env.SIM_SEED||0)+size*1000+i;
    let state=seed;
    Math.random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
    const players = Array.from({length:size}, (_, n) => basePlayer(String(n), 'Bot '+n, '#aaa'));
    const expansions=i>=250?allSets:combinations[(i+2*(size-1))%8];
    const room = {players, bonusEnabled:!!(i & 8), revision:0, hostId:'0', expansions};
    applyAction(room, players[0], {type:'start'});
    const game = room.game;
    while (!game.winner && room.revision < 15000) {
      const player = players[game.priorityPlayerIndex];
      try { applyAction(room, player, botMove(room, player)); }
      catch(error) {console.error({seed,turn:game.turn});throw error;}
    }
    assert.ok(game.winner?.souls >= 4, 'Game stalled '+JSON.stringify({seed,turn:game.turn,choice:game.choice?.kind,monsters:game.activeMonsters.map(m=>m.name),log:game.log.slice(0,7).map(e=>e.text)}));
    assert.ok(!game.choice && !game.combat && !game.stack.length && !game.decisions?.length, 'Unresolved effects after victory '+seed);
  }
  console.log(size, 'players: 250 priority games + 50 full catalog wins');
}
