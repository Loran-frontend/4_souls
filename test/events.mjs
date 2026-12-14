import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {allCards,basePlayer,applyAction,botMove,serializeRoom} from '../server.js';

const catalog=JSON.parse(readFileSync(new URL('../data/monsters.json',import.meta.url)));
const events=Object.keys(catalog).filter(key=>catalog[key].event);
for(const key of events) {
  const event=allCards.find(c=>c.ocrKey.endsWith(' - '+key+'.jpg'));
  assert.ok(event,key);
  const players=['0','1','2'].map(id=>basePlayer(id,'P'+id,'#333'));
  const room={players,revision:0,expansions:['Base Game V2'],hostId:'0'};
  const a=players[0];
  applyAction(room,a,{type:'start'});
  const g=room.game;
  function settle() {
    for(let i=0;!g.winner && (g.choice || g.stack.length);i++) {
      assert.ok(i<500,key);
      const p=players[g.priorityPlayerIndex];
      if(g.choice) {
        const view=serializeRoom(room,p.id).game.choice;
        assert.ok(view.cards?.length,key);
        assert.equal(serializeRoom(room,players[(g.priorityPlayerIndex+1)%3].id).game.choice.cards,undefined,key);
      }
      applyAction(room,p,botMove(room,p));
    }
  }
  settle();
  for(const p of players) {p.treasures=[];p.startingItem=null;}
  g.monsterDeck=[event,...g.monsterDeck.filter(c=>c.id!==event.id)];
  applyAction(room,a,{type:'attack',payload:{target:'deck'}});
  settle();
  assert.ok(!g.log.some(l=>/Неизвестное событие|вручную/.test(l.text)),key);
  assert.ok(!g.combat && !g.choice && !g.decisions?.length || g.winner,key);
}
console.log(events.length,'events resolved with private decisions');
