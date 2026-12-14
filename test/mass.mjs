import assert from 'node:assert/strict';
import { applyAction, botMove, basePlayer } from '../server.js';

const sets = ['Base Game V2','Alt Art','Anniversary','Four Souls+ V2','Gold Box V2',
  'Promos','Requiem','Summer of Isaac','The Unboxing of Isaac'];

for (let size = 1; size <= 4; size++) {
  for (let i = 0; i < 250; i++) {
    const players = Array.from({length:size}, (_, n) => basePlayer(String(n), 'Bot '+n, '#aaa'));
    const expansions = i < 125 ? [sets[0]] : i < 225 ? sets : [sets[0],sets[1 + i % (sets.length-1)]];
    const room = {players, revision:0, hostId:'0', expansions};
    applyAction(room, players[0], {type:'start'});
    const game = room.game;
    while (!game.winner && room.revision < 15000) {
      const player = players[game.priorityPlayerIndex];
      applyAction(room, player, botMove(room, player));
    }
    assert.ok(!game.choice && !game.combat && !game.stack.length && !game.decisions?.length, 'Unresolved effects after victory');
    assert.ok(game.winner?.souls >= 4, 'Game stalled: '+JSON.stringify(game.log.slice(0,4)));
  }
  console.log(size, 'players: 250 wins');
}
