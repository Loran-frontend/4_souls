import assert from 'node:assert/strict';
import {allCards, applyAction, basePlayer, serializeRoom, lootRule} from '../server.js';

const base = allCards.filter(card => card.set==='Base Game V2');
const find = key => base.find(card=>card.ocrKey.endsWith(' - b2-'+key+'.jpg'));
function table(count=2) {
  const players=Array.from({length:count},(_,i)=>basePlayer(String(i),'Test '+i,'#aaa'));
  const room={players,revision:0,expansions:['Base Game V2'],hostId:'0'};
  const act=(type,payload={},player=players[0])=>applyAction(room,player,{type,payload});
  act('start');
  const g=room.game;
  // Isolate each scenario from Eden's random passive and start triggers.
  if(g.choice?.kind==='eden') g.choice.cards[0]=find('mr_boom');
  if(g.choice) act('choose',{index:0},players[g.priorityPlayerIndex]);
  const pass=()=>act('passPriority',{},players[g.priorityPlayerIndex]);
  const resolve=()=>{ for(let i=0;i<count;i++) pass(); };
  resolve();
  return {players,room,g,act,resolve};
}
for(const card of base.filter(c=>c.category==='loot')) assert.notEqual(lootRule(card).kind,'manual',card.name);
{
  const {act,players,g,resolve}=table();
  const p=players[0];
  p.coins=10;
  const top=g.treasureDeck[0];
  act('buyDeck');
  resolve();
  assert.equal(p.coins,0);
  assert.equal(p.treasures.at(-1).id,top.id);
  assert.throws(()=>act('buyDeck'));
}
{
  const {act,players,g,resolve,room}=table();
  const [a,b]=players;
  a.hand=[find('xiii_death')];
  b.hand=[find('bomb'),find('a_penny'),find('a_nickel')];
  b.treasures=[{...find('the_d6'),eternal:true,charged:true}];
  act('playLoot',{index:0,target:{playerId:b.id}});
  resolve();
  resolve();
  assert.equal(g.choice.kind,'penalty');
  assert.equal(serializeRoom(room,a.id).game.choice.cards,undefined);
  assert.equal(serializeRoom(room,b.id).game.choice.cards.length,3);
  assert.throws(()=>act('choose',{index:0},a));
  act('choose',{index:1},b);
  assert.deepEqual(b.hand.map(c=>c.name),[find('bomb').name,find('a_nickel').name]);
  assert.equal(b.coins,2);
  assert.equal(b.treasures[0].charged,false);
  assert.equal(g.activePlayerIndex,0);
}
{
  const {act,players,g,resolve}=table();
  const p=players[0];
  p.treasures=[];
  p.hand=[find('i_the_magician')];
  g.monsterDeck=[find('fly'),find('big_spider')];
  g.activeMonsters=[{...find('fly'),hp:1,maxHp:1,evasion:2,attack:1,reward:1,souls:0}];
  assert.throws(()=>act('playLoot',{index:0,target:{value:6}}));
  act('attack',{target:0});
  resolve();
  g.stack.at(-1).roll=1;
  act('playLoot',{index:0,target:{value:6}});
  resolve();
  assert.equal(g.stack.at(-1).roll,6);
  resolve();
  resolve();
  assert.equal(p.coins,4);
  assert.equal(p.souls,0);
}
{
  const {act,players,g,resolve}=table();
  players[0].hand=[find('iv_the_emperor')];
  const cards=g.monsterDeck.slice(0,5);
  act('playLoot',{index:0});
  resolve();
  for(let i=4;i>0;i--) act('choose',{index:i});
  assert.deepEqual(g.monsterDeck.slice(0,5),cards.reverse());
}
{
  const {act,players,g,resolve}=table(1);
  const p=players[0];
  p.hand=[find('lost_soul')];
  p.souls=3;
  act('playLoot',{index:0});
  resolve();
  assert.equal(g.winner,p);
  assert.throws(()=>act('endTurn'));
}

{
  const players=Array.from({length:4},(_,i)=>basePlayer(String(i),'Test '+i,'#aaa'));
  const expansions=[...new Set(allCards.map(c=>c.set))];
  const key=card=>card.ocrKey.split(' - ').at(-1).replace(/^[^-]+-|\.jpg$/g,'').replace(/^eden_\d+$/,'eden');
  for(let i=0;i<32;i++){
    const room={players,revision:0,expansions,hostId:'0'};
    applyAction(room,players[0],{type:'start'});
    const game=room.game;
    if(game.choice?.kind==='eden'){
      const owner=players[game.priorityPlayerIndex];
      const other=players.find(p=>p!==owner);
      assert.equal(game.choice.kind,'eden');
      assert.equal(serializeRoom(room,other.id).game.choice.cards,undefined);
      assert.equal(game.choice.cards.length,3);
      const cards=[...game.choice.cards];
      applyAction(room,owner,{type:'choose',payload:{index:1}});
      assert.equal(owner.startingItem.id,cards[1].id);
      assert.deepEqual(game.treasureDeck.slice(-2),[cards[0],cards[2]]);
    }
    if(game.choice?.kind==='glitch'){
      const owner=players[game.priorityPlayerIndex];
      assert.equal(key(owner.character),'the_capricious');
      assert.deepEqual(game.choice.cards,game.shop);
      applyAction(room,owner,{type:'choose',payload:{index:0}});
      assert.equal(key(owner.startingItem),key(game.shop[0]));
    }
    assert.equal(new Set(players.map(p=>key(p.character))).size,4);
    for(const p of players){
      const k=key(p.character);
      if(k==='level_one_Isaac') assert.equal(p.startingItem,null);
      else assert.ok(p.startingItem?.eternal,k);
      if(k==='isaac') assert.equal(key(p.startingItem),'the_d6');
      if(k==='the_lost') assert.equal(p.maxHp-p.hpBonus,1);
    }
  }
}

const zone=name=>allCards.find(c=>c.ocrKey.endsWith(' - r-'+name+'.jpg'));
{
  const {act,players,g,resolve,room}=table();
  const p=players[0];
  p.coins=5;
  p.treasures=[];
  g.activeRoom=zone('blessing_of_steam');
  const view=serializeRoom(room,p.id);
  assert.equal(view.game.shopPrice,5);
  assert.equal(view.game.deckPrice,10);
  assert.throws(()=>act('buyDeck'));
  act('buy',{index:0});
  resolve();
  assert.equal(p.coins,0);
}
{
  const {act,players,g,resolve,room}=table();
  for(const p of players) p.treasures=p.treasures.filter(t=>t.category==='startingItems');
  const before=players.map(p=>p.maxHp-p.hpBonus);
  g.roomDeck=[zone('maggys_blessing'),zone('samsons_blessing')];
  g.activeRoom=zone('blessing_of_greed');
  for(const p of players) {
    g.monsterKilledThisTurn=true;
    assert.throws(()=>act('claimRoom',{},p));
    act('endTurn',{},p);
    assert.equal(g.stack.at(-1).kind,'endDeclaration');
    resolve();
    assert.equal(g.stack.at(-1).kind,'endPhase');
    resolve();
    assert.equal(g.choice.kind,'room');
    const other=players.find(q=>q!==p);
    assert.equal(serializeRoom(room,other.id).game.choice.cards,undefined);
    assert.throws(()=>act('choose',{index:1},other));
    assert.throws(()=>act('choose',{index:2},p));
    act('choose',{index:1},p);
    assert.equal(players[g.activePlayerIndex],other);
    if(p===players[0]) assert.deepEqual(players.map(p=>p.maxHp),before.map(h=>h+1));
    resolve();
  }
  assert.deepEqual(players.map(p=>p.maxHp),before);
  assert.ok(players.every(p=>p.attack>=2));
}
{
  const {act,players,g,resolve}=table();
  const [a,b]=players;
  a.treasures=[];
  a.hand=[find('xiii_death')];
  b.treasures=[{...find('dry_baby'),eternal:true}];
  b.damageProtection=4;
  b.preventDeath=true;
  act('playLoot',{index:0,target:{playerId:b.id}});
  resolve();
  assert.equal(g.stack.at(-1).kind,'playerDeath');
  resolve();
  assert.equal(b.preventDeath,false);
  assert.equal(b.hp,1);
  assert.equal(b.damageProtection,4);
  assert.equal(g.turn,1);
  assert.equal(g.activePlayerIndex,0);
  assert.equal(g.phase,'action');
}
{
  const {act,players,g,resolve}=table();
  const [a]=players;
  g.activeRoom=zone('bum_bo_is_loose');
  a.coins=12;
  a.treasures=[{...find('lazarus_rags'),eternal:true},find('dinner'),find('breakfast')];
  a.hand=[find('xiii_death'),find('bomb'),find('a_penny')];
  g.treasureDeck.unshift(find('mr_boom'));
  const reward=g.treasureDeck[0];
  act('buy',{index:0});
  act('playLoot',{index:0,target:{playerId:a.id}});
  resolve();
  resolve();
  assert.equal(g.stack.length,0);
  assert.equal(g.choice.kind,'destroy');
  assert.equal(g.treasureDeck[0],reward);
  act('choose',{index:1});
  assert.equal(g.choice.kind,'penalty');
  assert.equal(a.coins,12);
  act('choose',{index:0});
  assert.equal(a.treasures.at(-1).id,reward.id);
  assert.equal(a.coins,11);
  assert.equal(g.stack.at(-1).kind,'endPhase');
  resolve();
  assert.equal(a.coins,10);
  assert.equal(g.turn,2);
  assert.equal(a.dead,false);
  assert.equal(a.hp,a.maxHp);
}
{
  const {act,players,g,resolve}=table();
  const [a]=players;
  a.treasures=[];
  a.hand=g.lootDeck.splice(0,12);
  g.activeRoom=zone('butter_fingers');
  act('endTurn');
  resolve();
  resolve();
  assert.equal(g.choice.kind,'endDiscard');
  act('choose',{index:2});
  assert.equal(g.choice.kind,'discard');
  act('choose',{index:1});
  assert.equal(a.hand.length,10);
  assert.equal(g.turn,2);
}
{
  const {act,players,g,resolve}=table(1);
  const p=players[0];
  const item={...find('godhead'),itemKind:'active',charged:true};
  p.treasures=[item];
  g.monsterDeck=[find('fly'),find('big_spider')];
  g.activeMonsters=[{...find('fly'),hp:1,maxHp:1,evasion:2,attack:1,reward:1,souls:0}];
  act('attack',{target:0});
  resolve();
  const roll=g.stack.at(-1);
  assert.equal(roll.kind,'attackRoll');
  roll.roll=1;
  assert.throws(()=>act('activateItem',{cardId:item.id,target:{value:5}}));
  assert.equal(item.charged,true);
  act('activateItem',{cardId:item.id,target:{value:6}});
  assert.equal(g.stack.length,2);
  resolve();
  assert.equal(roll.roll,6);
  resolve();
  resolve();
  assert.equal(g.combat,null);
  assert.equal(p.coins,4);
}
for(const n of [7,8,9]){
  const {act,players,g,resolve}=table();
  const a=players[0];
  a.treasures=[find('starter_deck')];
  a.hand=g.lootDeck.splice(0,n);
  act('endTurn');resolve();resolve();
  assert.equal(a.hand.length,n+(n>=8?2:0));
  if(n===9) {
    assert.equal(g.choice.kind,'discard');
    act('choose',{index:1});
    assert.equal(a.hand.length,10);
  }
  assert.equal(g.turn,2);
}
{
  const {act,players,g,resolve,room}=table();
  const [a,b]=players;
  b.treasures=[]; // The following turn must not mill the newly ordered deck.
  a.treasures=['the_map','the_compass','the_blue_map'].map(find);
  act('endTurn');resolve();resolve();
  for(const deck of ['treasureDeck','monsterDeck','lootDeck']){
    if(g.choice.kind==='endOrder') act('choose',{index:deck==='treasureDeck'?2:0});
    const cards=g[deck].slice(0,4);
    assert.equal(g.choice.deck,deck);
    act('choose',{index:3});
    assert.equal(serializeRoom(room,a.id).game.choice.selected[0].id,cards[3].id);
    assert.deepEqual(Object.keys(serializeRoom(room,b.id).game.choice).sort(),['kind','playerId']);
    assert.throws(()=>act('choose',{index:0},b));
    act('choose',{index:2});
    act('choose',{index:1});
    assert.deepEqual(g[deck].slice(0,4),cards.reverse());
  }
  assert.equal(g.turn,2);
}
{
  const {act,players,g,resolve}=table();
  const a=players[0];
  players[1].treasures=[];
  a.treasures=[find('goat_head')];
  const old=[...a.hand], next=g.lootDeck[0];
  act('endTurn');resolve();resolve();
  assert.throws(()=>act('choose',{index:-3}));
  act('choose',{index:0});
  assert.deepEqual(a.hand,old);
  act('choose',{index:-1});
  assert.deepEqual(a.hand,[...old.slice(1),next]);
  assert.equal(g.lootDiscard.at(-1),old[0]);
  assert.equal(g.turn,2);
}
const wildcard=key=>allCards.find(c=>c.category==='loot' && c.ocrKey.endsWith('-'+key+'.jpg'));
for(const card of allCards.filter(c=>c.category==='loot')) assert.notEqual(lootRule(card).kind,'manual',card.name);
{
  const {act,players,g,resolve,room}=table();
  const [a]=players;
  a.treasures=[];
  a.hand=[find('a_penny'),wildcard('magic_marker')];
  a.extraLoot=1;
  act('playLoot',{index:0});
  const cardId=find('a_penny').id;
  assert.throws(()=>act('playLoot',{index:0,target:{cardId,value:-1}}));
  assert.equal(a.hand.length,1);
  act('playLoot',{index:0,target:{cardId,value:1}});
  resolve();
  assert.equal(serializeRoom(room,a.id).game.markerTargets.find(o=>o.card.id===cardId).amount,2);
  resolve();
  assert.equal(a.coins,5);
  assert.equal(lootRule(find('a_penny')).amount,1);
}
{
  const {act,players,g,resolve}=table();
  const [a,b]=players;
  const item={...find('sack_of_pennies'),itemKind:'active',charged:true};
  g.shop=g.shop.filter(t=>t.id!==item.id);
  g.treasureDeck=g.treasureDeck.filter(t=>t.id!==item.id);
  a.treasures=[];
  b.treasures=[item,{...find('the_d6'),eternal:true}];
  a.hand=[wildcard('cracked_key'),wildcard('magic_marker')];
  a.extraLoot=1;
  const cardId=item.id;
  assert.throws(()=>act('playLoot',{index:0,target:{cardId:find('the_d6').id}}));
  act('playLoot',{index:0,target:{cardId}});
  resolve();
  assert.equal(g.itemRooms[0],item);
  assert.ok(!b.treasures.includes(item));
  act('playLoot',{index:0,target:{cardId,value:1}});
  resolve();
  act('activateItem',{cardId});
  resolve();
  assert.equal(a.coins,5);
  act('endTurn');resolve();resolve();resolve();
  assert.equal(g.marked[cardId],undefined);
  assert.equal(item.charged,true);
  act('activateItem',{cardId},b);resolve();
  assert.equal(b.coins,4);
}
{
  const {act,players,g,resolve}=table();
  const [a]=players;
  a.treasures=[];
  a.coins=12;
  const removed=g.shop[0];
  a.hand=[wildcard('cracked_key')];
  act('buy',{index:0});
  act('playLoot',{index:0,target:{cardId:removed.id}});
  resolve();resolve();
  assert.equal(g.itemRooms[0],removed);
  assert.equal(g.shop.length,2);
  assert.equal(a.coins,12);
  assert.equal(a.treasures.length,0);
}
{
  const {act,players,g,resolve}=table();
  const [a]=players;
  a.treasures=[];
  const monsterCard=wildcard('monster_card');
  a.hand=[monsterCard];
  g.monsterDeck=[find('fly')];
  g.activeMonsters.length=g.monsterSlots=1;
  const covered=g.activeMonsters[0];
  act('playLoot',{index:0,target:{monsterId:covered.id}});
  resolve();
  assert.equal(g.stack.at(-1).kind,'attackDeclaration');
  resolve();
  assert.equal(g.combat.targetId,monsterCard.id);
  assert.equal(g.activeMonsters[0].name,find('fly').name);
  g.stack.at(-1).roll=6;
  resolve();resolve();
  assert.equal(a.attacksMade,0);
  assert.equal(g.activeMonsters[0],covered);
  assert.equal(g.monsterDeck[0],find('fly'));
  assert.equal(a.hand[0],monsterCard);
  assert.ok(!g.lootDiscard.includes(monsterCard));
  assert.ok(!g.monsterDiscard.includes(monsterCard));
}
{
  const {act,players,g,resolve}=table();
  const [a,b]=players;
  a.treasures=[find('the_compass')];
  b.treasures=[{...find('the_curse'),eternal:true,charged:true}];
  const cards=g.lootDeck.slice(0,4);
  act('endTurn');resolve();resolve();
  for(const index of [3,2,1]) act('choose',{index});
  assert.equal(g.lootDiscard.at(-1),cards[3]);
  assert.equal(g.lootDeck[0],cards[2]);
  resolve();
  assert.equal(b.hand.at(-1),cards[2]);
}
console.log('Rules and private choices passed');
