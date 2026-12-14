// Choices are built from the live table twice: for the owner, and again on submit.
// The client only sends the option id. It never sets prices or counter balances.
export function abilities(room, player, item, key, isMonsterEvent) {
  const g=room.game;
  const moves=[];
  const add=(mode,label,cost={},target={})=>{
    const id=JSON.stringify([mode,target.playerId,target.monsterId,target.deck,target.itemId??target.otherMonsterId,target.effectId,target.prediction]);
    const disabled=Boolean((cost.hp && player.hp<=cost.hp) || (cost.tap && item.charged===false) || (cost.coins>player.coins) ||
      (cost.tokens>(item.counters||0)) || (cost.discard && player.hand.length<Number(cost.discard)));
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
    case 'library_card': add('extra','Ещё один розыгрыш добычи',tap);break;
    case 'succubus': add('twoExtra','Два дополнительных розыгрыша',{coins:3});break;
    case 'fruitcake': add('fruit','Бросить кубик',tap);break;
    case 'the_butter_bean': add('bean','Бросить кубик · на 6 перезарядить',tap);break;
    case 'crooked_penny':
      for(const p of room.players) add('gamble','Удвоить или потерять монеты · '+p.name,tap,{playerId:p.id});
      break;
    case 'lemon_mishap': add('lemon','При бросках атаки 1 и 2 повредить всех монстров',tap);break;
    case 'dads_key':
      for(const m of g.activeMonsters) if(m.id!==g.combat?.targetId)
        add('cover','Накрыть верхней картой · '+m.name,{discard:1},{monsterId:m.id});
      break;
    case 'the_bible':
      if(g.combat?.playerId===player.id) add('stopOwn','Отменить свою атаку',tap,{monsterId:g.combat.targetId});
      for(const p of room.players) for(const c of p.curses)
        add('exorcise','Уничтожить · '+c.name+' · '+p.name,tap,{playerId:p.id,itemId:c.id});
      for(const m of g.activeMonsters) if(/-(mom|moms_heart|it_lives)\.jpg$/.test(m.ocrKey))
        add('slay','Убить · '+m.name,tap,{monsterId:m.id});
      break;
    case 'plan_c':
      if(!item.eternal && !player.protectedItems) for(const m of g.activeMonsters)
        add('planC','Убить · '+m.name+' · в конце хода погибнут все',tap,{monsterId:m.id});
      break;
    case 'ouija_board': add('ouija','Открыть четыре карты монстров',tap);break;
    case 'i_cant_believe_its_not_butter_bean':
      for(const e of g.stack) if(['loot','item'].includes(e.kind) &&
        (e.target?.itemId && player.treasures.some(t=>t.id===e.target.itemId) ||
         g.stack.some(t=>t.kind==='attackRoll' && t.id===e.target?.effectId && t.playerId===player.id)))
        add('interrupt','Отменить · '+e.card.name,tap,{effectId:e.id});
      break;
    case 'sibling_rivalry':
      for(const p of room.players) if(p!==room.players[g.activePlayerIndex] && !p.dead)
        add('rival','Совместная атака · '+p.name,tap,{playerId:p.id});
      break;
    case 'dead_weight':
      for(const e of g.stack) if(e.kind==='trigger' && !e.card.eternal)
        add('interrupt','Отменить срабатывание · '+e.card.name,tap,{effectId:e.id});
      break;
    case 'ibs':
      if(g.combat?.playerId===player.id && !g.combat.duel) add('stopOwn','Отменить свою атаку',{discard:1},{monsterId:g.combat.targetId});
      add('threeCoins','Получить 3¢',{discard:1});
      for(const effect of g.stack) if(['loot','item'].includes(effect.kind) && !effect.copy)
        add('interrupt','Отменить · '+effect.card.name,{discard:2},{effectId:effect.id});
      break;
    case 'classic_roller':
      if(roll && room.players.length>1) add('classic','Перебросить двумя кубиками',tap,{effectId:roll.id});
      break;
    case 'keepers_bargain': add('bargain','Предложить каждому сопернику 1¢',tap);break;
    case 'lemegeton': add('borrow','Взять сокровище · уничтожить предмет в конце своего хода',tap);break;
    case 'gello':
      if(g.combat && !g.combat.duel) {
        for(const m of g.activeMonsters) if(m.id!==g.combat.targetId) add('gello','Перенести урон · '+m.name,tap,{otherMonsterId:m.id,monsterId:g.combat.targetId});
      }
      break;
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
    case 'bum_friend': add('drawReturn','Взять карту, затем вернуть одну наверх',tap);break;
    case 'the_d20': case 'glass_cannon': case 'spindown_dice': case 'chaos_card':
    case 'diplopia': case 'modeling_clay': case 'decoy': {
      const mode={the_d20:'reroll',glass_cannon:'glass',spindown_dice:'spin',chaos_card:'breakItem',
        diplopia:'temporaryCopy',modeling_clay:'permanentCopy',decoy:'decoy'}[key];
      const label={reroll:'Заменить',glass:'Уничтожить',spin:'Уничтожить',breakItem:'Уничтожить',
        temporaryCopy:'Копировать',permanentCopy:'Стать копией',decoy:'Обменять'}[mode];
      if(key==='chaos_card') anyTarget('slay','Убить',tap);
      for(const owner of [...room.players,{name:'Магазин',treasures:g.shop}]) {
        if(owner.protectedItems || (key==='decoy' && (!owner.id || owner===player))) continue;
        for(const t of owner.treasures) {
          if(t.eternal || t===item || (key==='diplopia' && t.itemKind!=='passive')) continue;
          add(mode,label+' · '+owner.name+' · '+t.name,tap,{itemId:t.id});
        }
      }
      break;
    }
    case 'the_d4':
      for(const p of room.players) if(!p.protectedItems) add('rerollAll','Заменить предметы · '+p.name,tap,{playerId:p.id});
      break;
    case 'donation_machine':
      for(const p of others) for(const t of player.treasures)
        if(!player.protectedItems && !t.eternal) add('donate','Передать «'+t.name+'» игроку '+p.name+' за 8¢',{},{playerId:p.id,itemId:t.id});
      break;
    case 'boomerang': case 'guppys_head':
      for(const p of others) if(p.hand.length) add(key==='boomerang'?'randomLoot':'askLoot','Получить карту · '+p.name,tap,{playerId:p.id});
      break;
    case 'two_of_clubs':
      for(const p of room.players) add('doubleDraw','Удвоить добычу · '+p.name,tap,{playerId:p.id});
      break;
    case 'chaos': add('rotate','Передать руки по кругу',tap);break;
    case 'the_shovel':
      for(const m of g.monsterDiscard) if(m.category==='monsters' && !isMonsterEvent(m)) add('shovel','Наверх колоды · '+m.name,tap,{itemId:m.id});
      break;
    case 'potato_peeler': add('mill','Сбросить верхнюю карту каждой колоды',tap);break;
    case 'compost': add('compost','Следующая добыча из сброса',tap);break;
    case 'sack_head':
      for(const [deck,label] of decks) if(g[deck+'Deck'].length) add('scry','Посмотреть · '+label,tap,{deck});
      break;
    case 'moms_shovel':
      for(const p of others) if(p.souls) add('stealSoul','Забрать душу · '+p.name,tap,{playerId:p.id});
      break;
    case 'box': add('unlimited','Неограниченная добыча до конца хода',tap);break;
    case 'pandoras_box': add('pandora','Уничтожить и бросить кубик',tap);break;
    case 'flush':
      add('flushShop','Убрать товары под колоду',tap);
      add('flushMonsters','Убрать монстров вне боя под колоду',tap);break;
    case 'tech_x':
      add('charge','Положить жетон',tap);
      anyTarget('slay','Убить',{tokens:3});break;
    case 'guppys_paw':
      for(const p of room.players) if(!p.dead) add('protectTwo','Предотвратить 2 урона · '+p.name,{tap:true,hp:1},{playerId:p.id});
      break;
    case 'host_hat':
      for(const p of others) add('reflect','Отразить урон · '+p.name,tap,{playerId:p.id});
      break;
    case 'monster_manual':
      for(const m of g.activeMonsters) if(m.evasion && m.id!==g.combat?.targetId) add('force','Обязательная атака · '+m.name,tap,{monsterId:m.id});
      break;
    case 'crystal_ball':
      for(let n=1;n<=6;n++) add('predict','Предсказать '+n,tap,{prediction:n});
      break;
    case 'remote_detonator': add('vote','Голосование за уничтожение предмета',tap);break;
    case 'blank_card': add('duplicate','Скопировать следующую добычу',tap);break;
    default: return null;
  }
  return moves;
}

export function payAbility(game,player,item,moves,payload) {
  const move=moves.find(m=>m.id===payload.ability);
  if(!move || move.disabled) throw new Error('Способность недоступна или не хватает ресурсов');
  const cost=move.cost;
  if(cost.discard) {
    const indices=cost.discard===2 ? payload.payment : [payload.payment];
    if(!Array.isArray(indices) || indices.length!==Number(cost.discard) || new Set(indices).size!==indices.length ||
       indices.some(i=>!Number.isInteger(i) || !player.hand[i])) throw new Error('Выберите разные карты для оплаты');
    for(const i of [...indices].sort((a,b)=>b-a)) game.lootDiscard.push(player.hand.splice(i,1)[0]);
  }
  if(cost.hp) player.hp-=cost.hp;
  if(cost.tap) item.charged=false;
  if(cost.coins) player.coins-=cost.coins;
  if(cost.tokens) item.counters-=cost.tokens;
  return {mode:move.mode,...move.target};
}
