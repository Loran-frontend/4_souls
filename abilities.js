// Choices are built from the live table twice: for the owner, and again on submit.
// The client only sends the option id. It never sets prices or counter balances.
export function abilities(room, player, item, key) {
  const g=room.game;
  const moves=[];
  const add=(mode,label,cost={},target={})=>{
    const id=JSON.stringify([mode,target.playerId,target.monsterId,target.deck,target.itemId,target.effectId]);
    const disabled=Boolean((cost.tap && item.charged===false) || (cost.coins>player.coins) ||
      (cost.tokens>(item.counters||0)) || (cost.discard && !player.hand.length));
    moves.push({id,label,cost,disabled,mode,target});
  };
  const tap={tap:true};
  const others=room.players.filter(p=>p!==player);
  const roll=g.stack.findLast(e=>e.kind==='attackRoll');
  const anyTarget=(mode,label,cost)=>{
    for(const p of room.players) if(!p.dead) add(mode,label+' · '+p.name,cost,{playerId:p.id});
    for(const m of g.activeMonsters) add(mode,label+' · '+m.name,cost,{monsterId:m.id});
  };
  const decks=[['loot','Добыча'],['treasure','Сокровища'],['monster','Монстры']];
  if(g.activeRoom) decks.push(['room','Комнаты']);
  switch(key) {
    case 'the_bone':
      add('charge','Положить жетон',tap);
      if(roll) add('boost','+1 к броску атаки',{tokens:1},{effectId:roll.id});
      anyTarget('hit','1 урон',{tokens:2});
      add('soul','Превратить в душу',{tokens:3});
      break;
    case 'hemoptysis':
      add('charge','Положить жетон',tap);
      for(const m of g.activeMonsters) add('guard','−1 к атаке · '+m.name,{tokens:1},{monsterId:m.id});
      anyTarget('hit','1 урон',{tokens:2});
      break;
    case 'sumptorium':
      for(const m of g.activeMonsters) add('dodge','−1 к уклонению · '+m.name,{tokens:2},{monsterId:m.id});
      break;
    case 'incubus':
      add('drawReturn','Взять карту, затем вернуть одну наверх',tap);
      for(const p of others) if(p.hand.length) add('swap','Посмотреть руку и предложить обмен · '+p.name,tap,{playerId:p.id});
      break;
    case 'forever_alone':
      for(const p of others) if(p.coins) add('stealCoin','Забрать 1¢ · '+p.name,tap,{playerId:p.id});
      for(const [deck,label] of decks) if(g[deck+'Deck'].length) add('peek','Взглянуть на верхнюю карту · '+label,tap,{deck});
      if(player.hand.length) add('recycle','Сбросить карту и взять одну',{tap:true,discard:true});
      break;
    case 'the_curse':
      for(const [deck,label] of decks) if(g[deck+'Discard'].length) add('restore','Вернуть из сброса · '+label,tap,{deck});
      break;
    case 'wooden_nickel':
      for(const p of room.players) add('nickel','Монеты по броску · '+p.name,tap,{playerId:p.id});
      break;
    case 'infestation': add('infest','Взять две карты и сбросить одну',tap); break;
    case 'bag_o_trash':
      add('extra','Дополнительный розыгрыш',{coins:3});
      add('draw','Взять карту',{coins:4});
      anyTarget('hit','1 урон',{coins:6});
      break;
    case 'bag_of_crafting':
      add('charge','Положить жетон',{discard:true});
      add('treasure','Получить сокровище',{tokens:4});
      break;
    case 'bag_o_holed':
    case 'ceremonial_blade': add('extra','Дополнительный розыгрыш',tap);break;
    case 'void':
      if(player.hand.length) add('redraw','Обменять всю руку',tap);
      for(const m of g.activeMonsters) if(m.id!==g.combat?.targetId) add('removeMonster','Сбросить · '+m.name,tap,{monsterId:m.id});
      for(const card of g.shop) add('removeShop','Сбросить · '+card.name,tap,{itemId:card.id});
      break;
    case 'lord_of_the_pit':
      if(g.combat || g.stack.some(e=>e.kind==='attackDeclaration')) add('cancelAttack','Отменить атаку и получить ещё одну',tap);
      break;
    case 'abyss':
      for(const t of player.treasures) if(!t.eternal && !player.protectedItems) add('sacrifice','Уничтожить · '+t.name,tap,{itemId:t.id});
      break;
    case 'golden_razor_blade': anyTarget('hit','1 урон',{coins:5});break;
    case 'smelter': add('smelt','Получить 3¢',{discard:true});break;
    case 'portable_slot_machine': add('slot','Бросить кубик',{coins:3});break;
    case 'the_poop': add('shield','Предотвратить следующий урон',{tokens:1});break;
    case 'the_battery':
    case 'battery_bum':
      for(const owner of room.players) for(const t of owner.treasures) {
        if(t===item || t.charged!==false || t.itemKind!=='active') continue;
        add('recharge',owner.name+' · '+t.name,key==='the_battery'?tap:{coins:4},{itemId:t.id});
      }
      break;
    case 'pay_to_play':
      for(const p of others) if(!p.protectedItems) for(const t of p.treasures) if(!t.eternal)
        add('stealItem',p.name+' · '+t.name,{coins:10},{playerId:p.id,itemId:t.id});
      break;
    default: return null;
  }
  return moves;
}

export function payAbility(game,player,item,moves,payload) {
  const move=moves.find(m=>m.id===payload.ability);
  if(!move || move.disabled) throw new Error('Способность недоступна или не хватает ресурсов');
  const cost=move.cost;
  if(cost.discard && (!Number.isInteger(payload.payment) || !player.hand[payload.payment]))
    throw new Error('Выберите карту для оплаты');
  if(cost.discard) game.lootDiscard.push(player.hand.splice(payload.payment,1)[0]);
  if(cost.tap) item.charged=false;
  if(cost.coins) player.coins-=cost.coins;
  if(cost.tokens) item.counters-=cost.tokens;
  return {mode:move.mode,...move.target};
}
