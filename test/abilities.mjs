import assert from 'node:assert/strict';
import {allCards,basePlayer,serializeRoom,applyAction} from '../server.js';
const get=key=>allCards.find(c=>c.ocrKey.endsWith(' - '+key+'.jpg'));
function setup(key) {
  const players=['0','1'].map(id=>basePlayer(id,'P'+id,'#333'));
  const [a,b]=players;
  const room={players,revision:0,expansions:['Base Game V2'],hostId:'0'};
  const act=(type,payload={},who=a)=>applyAction(room,who,{type,payload});
  act('start');
  const g=room.game;
  const choose=(index,who=a)=>act('choose',{index},who);
  const resolve=()=>{for(const p of players) act('passPriority',{},players[g.priorityPlayerIndex]);};
  if(g.choice) choose(0,players[g.priorityPlayerIndex]);
  resolve();
  const item={...get(key),charged:true,itemKind:'active'};
  assert.ok(item.id,key);
  a.treasures=[item];
  b.treasures=[];
  a.startingItem=b.startingItem=null;
  const view=(p=a)=>serializeRoom(room,p.id).game;
  const moves=()=>view().moves[item.id];
  const use=(mode,payment)=> {
    const move=moves().find(m=>JSON.parse(m.id)[0]===mode);
    assert.ok(move,mode);
    act('activateItem',{cardId:item.id,ability:move.id,payment});
  };
  return {a,b,g,act,resolve,item,choose,use,view,moves};
}
{
  const {a,b,item,use,resolve,view}=setup('b2-the_bone');
  a.startingItem=item;
  a.souls=3;
  item.counters=2;
  use('charge');resolve();
  assert.equal(item.counters,3);
  assert.equal(a.souls,3);
  assert.equal(view(b).moves[item.id],undefined);
  assert.throws(()=>use('charge'));
  use('soul');
  assert.equal(item.counters,0);
  assert.throws(()=>use('soul'));
  resolve();
  assert.equal(view().winner.id,a.id);
  assert.equal(a.startingItem,null);
}
{
  const {a,b,g,use,choose,view,resolve}=setup('b2-incubus');
  const original=a.hand[0], wanted=b.hand[1];
  use('swap');resolve();
  assert.equal(view(b).choice.cards,undefined);
  assert.throws(()=>choose(0,b));
  choose(1);choose(0);
  assert.equal(a.hand[0],wanted);
  assert.equal(b.hand[1],original);
  assert.equal(g.choice,null);
}
{
  const {a,g,use,choose,resolve}=setup('b2-incubus');
  const returned=a.hand[2];
  use('drawReturn');resolve();choose(2);
  assert.equal(g.lootDeck[0],returned);
}
{
  const {a,item,use,resolve}=setup('fsp2-bag_o_trash');
  a.coins=7;
  const n=a.hand.length;
  use('draw');
  assert.equal(a.coins,3);
  assert.throws(()=>use('draw'));
  resolve();
  assert.equal(a.hand.length,n+1);
  use('extra');resolve();
  assert.equal(a.coins,0);
  assert.equal(item.charged,true);
}
{
  const {a,g,item,use,resolve}=setup('r-bag_of_crafting');
  const old=a.hand[0];
  item.counters=3;
  assert.throws(()=>use('charge',-1));
  assert.equal(a.hand[0],old);
  use('charge',0);
  assert.equal(g.lootDiscard.at(-1),old);
  resolve();
  assert.equal(item.counters,4);
  use('treasure');resolve();
  assert.equal(a.treasures.length,2);
  assert.equal(item.counters,0);
}

{
  const {a,b,use,resolve,choose,view}=setup('b2-guppys_head');
  const loot=b.hand[0];
  use('askLoot');resolve();
  assert.equal(view(a).choice.cards,undefined);
  assert.throws(()=>choose(0));
  choose(0,b);
  assert.equal(a.hand.at(-1),loot);
  assert.ok(!b.hand.includes(loot));
}
{
  const {a,b,use,resolve}=setup('b2-chaos');
  const hands=[a.hand,b.hand];
  use('rotate');resolve();
  assert.equal(a.hand,hands[1]);
  assert.equal(b.hand,hands[0]);
}
{
  const {a,b,g,use,resolve,choose,view}=setup('b2-remote_detonator');
  const original=g.shop[0];
  use('vote');resolve();
  choose(0);
  assert.equal(view(a).choice.cards,undefined);
  choose(0,b);
  assert.equal(g.shop.length,2);
  assert.ok(!g.shop.includes(original));
}
{
  const {a,g,use,resolve,choose}=setup('b2-sack_head');
  const top=g.lootDeck[0];
  use('scry');resolve();
  choose(1);
  assert.equal(g.lootDeck.at(-1),top);
}
{
  const {a,g,use,act,resolve}=setup('b2-blank_card');
  g.lootDiscard=[];
  a.hand=[get('b2-a_penny')];
  use('duplicate');resolve();
  act('playLoot',{index:0});
  assert.equal(g.stack.length,2);
  resolve();resolve();
  assert.equal(a.coins,5);
  assert.equal(g.lootDiscard.filter(c=>c.id===get('b2-a_penny').id).length,1);
}

console.log('Ability costs, private choices and counters passed');
