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
  // Isolate each scenario from Eden's random passive and start triggers.
  if(g.choice?.kind==='eden') g.choice.cards[0]=get('b2-mr_boom');
  if(g.choice) choose(0,players[g.priorityPlayerIndex]);
  resolve();
  const item={...get(key),charged:true,itemKind:'active'};
  assert.ok(item.id,key);
  a.treasures=[item];
  g.activeMonsters=[{...get('b2-fly'),hp:1,maxHp:1,evasion:2,attack:1,souls:0,reward:1}];g.monsterSlots=1;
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


function reveal(key) {
  const ctx=setup('b2-the_bone');
  const {g,act,resolve}=ctx;
  const event=get('b2-'+key);
  assert.ok(event,key);
  g.monsterDeck=[event,...g.monsterDeck.filter(c=>c.id!==event.id)];
  act('attack',{target:'deck'});
  resolve();
  return ctx;
}
{
  const {view,act,g,resolve}=reveal('ambush');
  assert.equal(view().deckAttacks,2);
  assert.throws(()=>act('endTurn'),/обязательную/);
  assert.throws(()=>act('attack',{target:0}),/Засада/);
  g.monsterDeck.unshift(get('b2-chest'),get('b2-chest-2'));
  for(const n of [1,0]) {
    act('attack',{target:'deck'});
    resolve();
    assert.equal(view().deckAttacks,n);
  }
  act('endTurn');
}
{
  const {a,b,view,g,choose}=reveal('i_can_see_forever');
  const firstSix=g.lootDeck.slice(0,6);
  assert.equal(view().choice.cards.length,6);
  assert.equal(view(b).choice.cards,undefined);
  assert.throws(()=>choose(0,b));
  for(let i=5;i>0;i--) choose(i);
  assert.equal(a.hand.at(-1),firstSix[5]);
  assert.deepEqual(g.lootDeck.slice(0,5),firstSix.slice(0,5).reverse());
}
{
  const {a,b,choose,g}=reveal('curse_of_pain');
  choose(1);
  assert.equal(a.curses.length,0);
  assert.equal(b.curses[0],get('b2-curse_of_pain'));
  assert.equal(g.choice,null);
}
{
  const {a,b,view,g,choose}=reveal('devil_deal');
  const prize=g.treasureDeck[2];
  choose(2);
  assert.equal(view(b).choice.cards,undefined);
  choose(2);
  assert.equal(a.treasures.at(-1).id,prize.id);
  assert.ok(!g.treasureDeck.includes(prize));
  assert.ok(a.deathPending);
}
{
  const {a,b,choose,view}=reveal('greed_event');
  assert.equal(view().choice.event,'greed_event');
  assert.equal(view(b).choice.targets,undefined);
  choose(1);
  assert.equal(a.coins,3);
  assert.equal(b.coins,0);
}
{
  const {a,b,g,act,resolve,choose,view}=setup('b2-the_bone');
  a.treasures.push({...get('b2-trinity_shield')});
  g.activeMonsters[0]={...get('b2-fly'),hp:1,maxHp:1,evasion:2,attack:1,souls:0,reward:1};
  act('attack',{target:0});
  act('passPriority');
  assert.ok(view(b).trinity);
  assert.throws(()=>act('playLoot',{index:0},b),/Щит/);
  act('passPriority',{},b);
  assert.equal(g.stack.at(-1).kind,'attackRoll');
  a.treasures=[get('b2-charged_baby'),{...get('b2-the_d6'),itemKind:'active',charged:false}];
  b.treasures=[get('b2-charged_baby'),{...get('b2-book_of_belial'),itemKind:'active',charged:false}];
  g.stack.at(-1).roll=2;
  resolve();
  assert.equal(view().choice.cards.length,2);
  assert.equal(view(b).choice.cards,undefined);
  choose(0);
  assert.equal(view().choice.cards,undefined);
  assert.equal(view(b).choice.cards.length,1);
  choose(-1,b);
  assert.ok(a.treasures[1].charged);
  assert.equal(b.treasures[1].charged,false);
  assert.equal(g.priorityPlayerIndex,0);
  assert.equal(g.stack.at(-1).kind,'combatDamage');
}
{
  const {a,b,g,act,resolve,choose}=setup('b2-the_bone');
  g.monsterDeck.unshift(get('r-lust_for_blood'));
  b.treasures=[{...get('b2-breakfast'),eternal:false}];
  act('attack',{target:'deck'});
  resolve();
  choose(0);
  resolve();
  assert.equal(g.combat.duel,true);
  b.hp=1;
  g.stack.at(-1).roll=6;
  resolve();resolve();resolve();
  assert.equal(g.combat,null);
  assert.equal(a.treasures.at(-1).id,get('b2-breakfast').id);
  assert.equal(b.treasures.length,0);
}
{
  const {a,b,item,use,resolve}=setup('b2-contract_from_below');
  const another={...get('b2-breakfast')};
  const prize={...get('b2-dinner')};
  a.treasures.push(another);
  b.treasures.push(prize);
  assert.throws(()=>use('stealItem',[item.id,item.id]));
  assert.throws(()=>use('stealItem',[item.id,prize.id]));
  assert.equal(a.treasures.length,2);
  use('stealItem',[item.id,another.id]);
  assert.equal(a.treasures.length,0);
  resolve();
  assert.equal(a.treasures[0],prize);
  assert.equal(b.treasures.length,0);
}
{
  const {a,b,g,act,item,moves,resolve}=setup('b2-placebo');
  const source={...get('b2-sack_of_pennies'),itemKind:'active',charged:false};
  b.treasures.push(source);
  const move=moves().find(m=>JSON.parse(m.id)[1]===source.id);
  act('activateItem',{cardId:item.id,ability:move.id});
  resolve();
  assert.ok(a.coins>3);
  assert.equal(item.charged,false);
  assert.equal(source.charged,false);
  assert.equal(g.stack.length,0);
}
{
  const {a,b,g,act,resolve,view}=setup('b2-theres_options');
  a.coins=30;
  assert.equal(view().topTreasure.id,g.treasureDeck[0].id);
  assert.equal(view(b).topTreasure,undefined);
  for(let i=0;i<2;i++) {
    assert.ok(view().shop.length);
    act('buy',{index:0});
    resolve();
  }
  assert.throws(()=>act('buy',{index:0}),/Покупка/);
}
{
  const {a,b,g,act,resolve,view,choose}=setup('b2-mr_boom');
  b.treasures=[get('b2-shadow')];
  a.treasures.push({...get('b2-sack_of_pennies')});
  g.monsterDeck.unshift(get('b2-troll_bombs'));
  a.hp=1;
  act('attack',{target:'deck'});
  resolve();resolve();
  assert.equal(view(b).choice.kind,'shadow');
  assert.equal(view().choice.cards,undefined);
  choose(0,b);
  const lost=a.hand[0], cash=b.coins;
  choose(0);
  assert.equal(b.hand.at(-1),lost);
  assert.equal(b.coins,cash+1);
}
console.log('Ability costs, private choices, reactions and counters passed');

function battle(key, hp=3) {
  const ctx=setup('b2-mr_boom');
  const {a,g,act,resolve}=ctx;
  const monster={...get('b2-'+key),hp,maxHp:hp,evasion:4,attack:1,souls:0,reward:0};
  assert.ok(monster.id,key);
  g.activeMonsters=[monster];
  g.monsterDeck=[get('b2-fly')];
  a.hp=a.maxHp=2;
  act('attack',{target:0});
  resolve();
  const roll=n=>{
    assert.equal(g.stack.at(-1).kind,'attackRoll');
    g.stack.at(-1).roll=n;
    resolve();
  };
  return {...ctx,roll,monster};
}
{
  const {a,roll,resolve}=battle('keeper_head');
  a.damageProtection=1;
  roll(1);resolve();resolve();
  assert.equal(a.hp,2);
  assert.equal(a.coins,3);
  roll(1);resolve();resolve();
  assert.equal(a.hp,1);
  assert.equal(a.coins,1);
}
{
  const {monster,roll,resolve}=battle('war');
  monster.damageProtection=1;
  roll(6);resolve();
  assert.equal(monster.attack,1);
  assert.equal(monster.hp,3);
  roll(6);resolve();
  assert.equal(monster.attack,2);
  assert.equal(monster.hp,2);
}
{
  const {monster,roll,resolve}=battle('gemini',2);
  roll(6);resolve();
  assert.equal(monster.hp,1);
  assert.equal(monster.attack,2);
}
{
  const {a,b,roll,resolve}=battle('the_bloat');
  b.hp=b.maxHp=2;
  roll(1);resolve();resolve();
  assert.equal(a.hp,1);
  assert.equal(b.hp,1);
}
{
  const {g,roll,resolve,act}=battle('conquest',1);
  roll(6);resolve();
  assert.equal(g.combat,null);
  assert.throws(()=>act('endTurn'),/обязательную/);
  act('attack',{target:0});
  assert.equal(g.requiredCount,0);
}
{
  const {g,roll,resolve,monster}=battle('delirium',1);
  const below=['dip','fatty','pooter','spider','trite','monstro','leech'].map(k=>get('b2-'+k));
  g.monsterDeck=[get('b2-fly'),...below];
  roll(6);resolve();
  assert.equal(g.monsterDeck[5].id,monster.id);
  assert.ok(!g.monsterDiscard.some(t=>t.id===monster.id));
}
for(const split of [true,false]) {
  const {a,b,roll,resolve,choose,view}=battle('pestilence',1);
  a.hp=a.maxHp=b.hp=b.maxHp=3;
  roll(6);resolve();
  assert.equal(view().choice.event,'pestilence');
  choose(1);
  assert.equal(view().choice.firstTarget,b.id);
  assert.equal(view(b).choice.firstTarget,undefined);
  assert.equal(b.hp,3);
  assert.throws(()=>choose(2));
  choose(split?0:1);
  assert.equal(b.hp,split?2:1);
  assert.equal(a.hp,split?2:3);
}
{
  const {a,g,act,resolve,view}=setup('b2-the_chest');
  a.souls=3;
  a.hp=1;
  g.monsterDeck.unshift(get('b2-troll_bombs'));
  act('attack',{target:'deck'});
  resolve();resolve();
  assert.equal(view().winner.id,a.id);
  assert.equal(view().choice,null);
  assert.equal(view().combat,null);
  assert.deepEqual(view().stack,[]);
  assert.throws(()=>act('endTurn'),/завершена/);
}
{
  const {a,g,roll,resolve,monster}=battle('gemini',1);
  a.souls=3;
  monster.souls=1;
  g.monsterSlots=2;
  g.activeMonsters.push({...get('b2-fly'),hp:1,maxHp:1,evasion:2,attack:1,souls:0,reward:1});
  const rush=get('fsp2-boss_rush');
  g.monsterDeck=[rush,get('b2-war'),get('b2-famine'),get('b2-spider')];
  roll(6);resolve();
  assert.equal(g.winner,a);
  assert.equal(g.monsterDeck[0],rush);
  assert.equal(g.activeMonsters.length,1);
}
{
  const {a,b,g,act,resolve,view}=setup('b2-mr_boom');
  assert.equal(view().bonusSouls.length,0);
  assert.throws(()=>act('toggleBonus'));
  g.bonusSouls=['greed','gluttony','guppy'].map(k=>({...get('b2-soul_of_'+k),counters:0}));
  a.coins=25;
  b.hand.push(...g.lootDeck.splice(0,10-b.hand.length));
  a.treasures.push(get('b2-guppys_head'),get('b2-the_dead_cat'));
  act('activateCharacter');resolve();
  assert.equal(a.souls,2);
  assert.equal(b.souls,1);
  assert.equal(view().bonusSouls.length,0);
}
{
  const {a,b,g,act,resolve}=setup('b2-mr_boom');
  g.bonusSouls=['envy','sloth'].map(k=>({...get('r-soul_of_'+k),counters:0}));
  a.souls=3;
  a.treasures.push(...g.treasureDeck.splice(0,3));
  act('activateCharacter');resolve();
  assert.equal(b.souls,2);
  assert.equal(a.souls,3);
}
{
  const {a,g,roll,resolve,monster}=battle('fly',1);
  g.bonusSouls=['lust','pride'].map(k=>({...get('r-soul_of_'+k),counters:5}));
  monster.treasures=1;
  roll(6);resolve();
  assert.equal(a.souls,2);
  assert.ok(g.bonusSouls.every(c=>c.claimed && c.counters===6));
}
{
  const {a,g,act,resolve}=setup('b2-mr_boom');
  a.hp=1;
  g.bonusSouls=[{...get('r-soul_of_wrath'),counters:5}];
  g.monsterDeck.unshift(get('b2-troll_bombs'));
  act('attack',{target:'deck'});resolve();resolve();
  if(g.choice) act('choose',{index:0});
  assert.equal(a.souls,1);
}
{
  const {a,b,view,use,resolve,choose}=setup('r-keepers_bargain');
  assert.equal(view().shopPrice,7);
  assert.equal(view().deckPrice,10);
  const coins=[a.coins,b.coins];
  use('bargain');resolve();
  assert.equal(view().choice.cards,undefined);
  assert.throws(()=>choose(0));
  choose(0,b);
  assert.deepEqual([a.coins,b.coins],coins.map(n=>n+1));
}
{
  const {a,g,item,use,resolve,act,choose}=setup('r-lemegeton');
  item.eternal=true;
  g.treasureDeck.unshift(get('b2-mr_boom'));
  use('borrow');resolve();
  assert.equal(a.treasures.length,2);
  act('endTurn');resolve();resolve();
  assert.equal(g.choice.kind,'borrow');
  assert.equal(g.choice.cards.length,1);
  choose(0);
  assert.deepEqual(a.treasures,[item]);
}
{
  const {a,g,act,use,resolve}=setup('r-ibs');
  const coins=a.coins;
  use('threeCoins',0);resolve();
  assert.equal(a.coins,coins+3);
  const card={...get('b2-mr_boom'),charged:true,itemKind:'active'};
  a.treasures.push(card);
  g.stack.push({id:'target',kind:'item',card,playerId:a.id,itemId:card.id});
  const hand=[...a.hand];
  for(const payment of [[1,1],[0,9],[1],1]) assert.throws(()=>use('interrupt',payment));
  assert.deepEqual(a.hand,hand);
  use('interrupt',[0,1]);resolve();
  assert.equal(g.stack.length,0);
  assert.deepEqual(a.hand,hand.slice(2));
  act('attack',{target:0});resolve();
  use('stopOwn',0);resolve();
  assert.equal(g.combat,null);
  assert.equal(a.extraAttacks,0);
}
{
  const {a,b,g,use,choose,view,act,resolve}=setup('r-classic_roller');
  act('attack',{target:0});resolve();
  use('classic');resolve();
  assert.equal(view().choice.kind,'eventTarget');
  choose(0,a);
  assert.equal(view().choice.rolls,undefined);
  const rolls=view(b).choice.rolls;
  assert.equal(rolls.length,2);
  choose(1,b);
  assert.equal(g.stack.at(-1).roll,rolls[1]);
}
{
  const {g,act,use,resolve}=setup('r-gello');
  const [m]=g.activeMonsters;
  Object.assign(m,{maxHp:4,hp:2});
  const other={...get('b2-lust'),hp:3,maxHp:3};
  g.monsterSlots=2;
  g.activeMonsters.push(other);
  act('attack',{target:0});resolve();
  use('gello');resolve();
  assert.deepEqual([m.hp,other.hp],[4,1]);
  assert.ok(g.combat);
}
{
  const {a,g,roll,resolve}=battle('fly');
  a.treasures=[get('r-dead_weight')];
  roll(1);resolve();resolve();
  assert.equal(a.hp,2);
  assert.equal(g.stack.at(-1).kind,'attackRoll');
}
{
  const {a,b,g,roll,resolve,choose}=battle('fly');
  a.treasures=[{...get('r-soulbond'),eternal:true}];
  const hand=[...a.hand];
  a.hp=1;
  roll(1);resolve();resolve();resolve();
  assert.deepEqual(a.hand,hand);
  assert.equal(g.choice.deck.k,'soulbond');
  choose(0);
  assert.equal(b.deathPending,true);
}
{
  const {a,b,g,roll,resolve,choose}=battle('fly',1);
  a.treasures=[get('r-book_of_virtues')];
  const hands=[a.hand.length,b.hand.length];
  roll(6);resolve();
  assert.equal(g.choice.deck.k,'virtuesLoot');
  choose(0);
  assert.deepEqual([a.hand.length,b.hand.length],hands.map(n=>n+1));
}
{
  const {a,b,g,act,resolve,choose}=setup('r-glitch');
  b.treasures=a.treasures;
  a.treasures=[];
  g.shop=[{...get('b2-mr_boom'),itemKind:'active'},{...get('b2-the_d6'),itemKind:'active'}];
  act('endTurn');resolve();resolve();
  assert.equal(g.choice.kind,'glitch');
  choose(0,b);
  assert.equal(b.treasures[0].name,g.shop[0].name);
  resolve();act('endTurn',{},b);resolve();resolve();
  choose(1,b);
  assert.equal(b.treasures[0].name,g.shop[1].name);
  assert.equal(b.treasures[0].charged,true);
}
{
  const {a,g,act,resolve,choose}=setup('r-glitch');
  a.character=get('b2-isaac');
  assert.throws(()=>act('activateCharacter',{mode:'clearShop'}));
  assert.ok(a.characterCharged);
  a.character=get('r-the_capricious');
  const first=g.shop[0];
  act('activateCharacter',{mode:'clearShop'});resolve();
  choose(0);
  assert.ok(!g.shop.includes(first));
  assert.equal(g.shop.length,g.shopSlots);
  assert.equal(a.extraLoot,0);
}
for(const [souls,power] of [[0,1],[1,2],[2,2],[3,3]]) {
  const {a,act,resolve}=setup('r-soulbond');
  a.character=get('r-the_baleful');
  a.souls=souls;
  act('activateCharacter');resolve();
  assert.equal(a.attack,power);
}
{
  const {a,b,g,act,resolve,use}=setup('r-sibling_rivalry');
  const monster=g.activeMonsters[0];
  Object.assign(monster,{hp:2,maxHp:2,reward:4,souls:1});
  const coins=[a.coins,b.coins],hp=b.hp;
  use('rival');resolve();
  act('attack',{target:0});resolve();
  for(const [p,n] of [[a,6],[b,1],[a,6]]) {
    assert.equal(g.stack.at(-1).playerId,p.id);
    g.stack.at(-1).roll=n;
    resolve();resolve();
    if(n===1) resolve();
  }
  assert.equal(g.combat,null);
  assert.equal(b.hp,hp-1);
  assert.deepEqual([a.souls,b.souls],[1,0]);
  assert.deepEqual([a.coins,b.coins],coins.map(n=>n+4));
}
{
  const {a,g,act,resolve,use,item,view}=setup('r-dead_weight');
  g.activeMonsters[0]={...get('b2-cursed_keeper_head'),hp:2,maxHp:2,evasion:4,attack:1};
  const coins=a.coins;
  act('attack',{target:0});resolve();
  g.stack.at(-1).roll=1;
  resolve();
  assert.equal(view().stack.at(-1).kind,'trigger');
  assert.equal(view().stack.at(-1).run,undefined);
  use('interrupt');resolve();
  assert.equal(item.charged,false);
  assert.equal(a.coins,coins);
  assert.equal(g.stack.at(-1).kind,'combatDamage');
}
