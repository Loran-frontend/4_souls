import {abilities as itemAbilities,payAbility} from './abilities.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 10000);
const CARD_ROOT = path.join(__dirname, 'Four_Souls_RU');
const PUBLIC_ROOT = path.join(__dirname, 'public');
const OCR_PATH = path.join(__dirname, 'data', 'card-ocr.json');
const rooms = new Map();
const streams = new Map();

let cardOcr = {};
try { cardOcr = JSON.parse(fs.readFileSync(OCR_PATH, 'utf8')).cards || {}; } catch { cardOcr = {}; }

const expansionLabels = {
  'Base Game V2': { label: 'Base Game V2', note: 'обязательное ядро' },
  'Requiem': { label: 'Requiem', note: 'новые персонажи и комнаты' },
  'Four Souls+ V2': { label: 'Four Souls+ V2', note: 'дополнительные карты' },
  'Gold Box V2': { label: 'Gold Box V2', note: 'золотой набор' },
  'Summer of Isaac': { label: 'Summer of Isaac', note: 'Edmund и Alt Art' },
  'Anniversary': { label: 'Anniversary', note: '10-летие' },
  'Promos': { label: 'Promos', note: 'промо-карты' },
  'The Unboxing of Isaac': { label: 'The Unboxing of Isaac', note: 'анбоксинг' },
  'Alt Art': { label: 'Alt Art', note: 'альтернативные арты' },
};

const categoryMap = {
  'Персонажи': 'characters',
  'Стартовые предметы': 'startingItems',
  'Добыча': 'loot',
  'Сокровища': 'treasures',
  'Монстры и события': 'monsters',
  'Комнаты': 'rooms',
  'Бонусные души': 'souls'
};

function safeId(prefix = '') {
  return `${prefix}${crypto.randomBytes(4).toString('hex')}`;
}

function uniqueRoomId() {
  let roomId = '';
  do roomId = Math.random().toString(36).slice(2, 6).toUpperCase(); while (rooms.has(roomId));
  return roomId;
}

function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function readCards(root = CARD_ROOT) {
  const cards = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jpg')) continue;
      const rel = path.relative(root, full).split(path.sep);
      const [set, categoryName] = rel;
      const category = categoryMap[categoryName];
      if (!category || !Object.hasOwn(expansionLabels, set)) continue;
      const withoutExt = entry.name.replace(/\.jpg$/i, '');
      const split = withoutExt.lastIndexOf(' - ');
      const name = split > -1 ? withoutExt.slice(0, split) : withoutExt;
      const asset = '/cards/' + rel.map(encodeURIComponent).join('/');
      cards.push({ id: `${set}:${category}:${entry.name}`, name, set, category, asset, ocrKey: rel.join('/') });
    }
  };
  walk(root);
  return cards;
}

const allCards = readCards();
const monsterData = JSON.parse(fs.readFileSync(path.join(__dirname, 'data/monsters.json'), 'utf8'));
const code = card => card?.ocrKey?.split(' - ').at(-1).replace(/\.jpg$/i, '') || '';
for (const card of allCards) {
  if (card.category === 'monsters' && !monsterData[code(card)]) throw new Error('Нет характеристик: ' + card.name);
}
const preferredSets=['Four Souls+ V2','Requiem','Base Game V2','Gold Box V2'];
const setRank=id=>preferredSets.includes(id)?preferredSets.indexOf(id):preferredSets.length;
const availableSets = [...new Set(allCards.map((card) => card.set))]
  .filter((set) => set === 'Base Game V2' || allCards.filter((card) => card.set === set).length >= 20)
  .sort((a,b)=>setRank(a)-setRank(b) || a.localeCompare(b));

function cardsForSets(sets, category) {
  return allCards.filter((card) => sets.includes(card.set) && (!category || card.category === category));
}

function cardText(card) {
  return String(cardOcr[card?.ocrKey] || '').replace(/\s+/g, ' ').trim();
}

function nameIncludes(card, fragment) {
  return String(card?.name || '').toLowerCase().replace(/ё/g, 'е').includes(fragment.replace(/ё/g, 'е'));
}

function statValuesFromText(card) {
  const text = cardText(card).slice(0, 520);
  const values = [...text.matchAll(/:\s*([0-9]{1,2})/g)].map((match) => Number(match[1]));
  return values.length >= 3 ? values.slice(0, 3) : null;
}

function cardStats(card) {
  const stats = monsterData[code(card)];
  return {...stats, hp:stats.maxHp, ruleSource:'card'};
}

function abilities(room,player,item,key) {
  if(key==='contract_from_below') {
    const disabled=player.protectedItems || player.treasures.filter(t=>!t.eternal).length<2;
    return room.players.filter(p=>p!==player && !p.protectedItems).flatMap(p=>p.treasures.filter(t=>!t.eternal).map(t=>({
      mode:'stealItem',id:JSON.stringify(['stealItem',p.id,t.id]),label:'Забрать «'+t.name+'» · '+p.name,
      target:{playerId:p.id,itemId:t.id},cost:{sacrifice:2},disabled:!!disabled
    })));
  }
  if(key==='placebo') {
    const moves=[];
    const add=(source,label,target,cost={})=>moves.push({
      id:JSON.stringify(['placebo',source.id,target]),mode:'mimic',target:{sourceId:source.id,bound:target},
      cost:{tap:true,...cost},disabled:item.charged===false || !!(cost.hp && player.hp<=cost.hp),
      label:source.name+(label?' · '+label:'')
    });
    const roll=dieEffect(room.game);
    for(const source of room.players.flatMap(p=>p.treasures).concat(room.game.shop)) {
      const k=slug(source);
      if(source.eternal || source.itemKind!=='active' || ['placebo','contract_from_below'].includes(k)) continue;
      const options=itemAbilities(room,player,source,k,isMonsterEvent);
      if(options) {
        for(const m of options) if(m.cost.tap) add(source,m.label,{mode:m.mode,...m.target},m.cost);
      } else if(['razor_blade','jawbone','moms_bra','mr_boom'].includes(k)) {
        if(k!=='mr_boom') for(const p of room.players) if(!p.dead && !(k==='jawbone' && player===p)) add(source,p.name,{playerId:p.id});
        if(['mr_boom','moms_bra'].includes(k)) for(const m of room.game.activeMonsters) add(source,m.name,{monsterId:m.id});
      } else if(['godhead','mini_mush','lucky_foot','spoon_bender'].includes(k)) {
        if(roll) for(const value of ({godhead:[1,6],mini_mush:[-2,-1],lucky_foot:[1,2],spoon_bender:[1]})[k]) add(source,value,{value,effectId:roll.id});
      } else if(k==='no') {
        const effect=room.game.stack.findLast(e=>e.kind==='item');
        if(effect) add(source,effect.card?.name,{effectId:effect.id});
      } else add(source,'',{});
    }
    return moves;
  }
  return itemAbilities(room,player,item,key,isMonsterEvent);
}
function isMonsterEvent(card) {
  return Boolean(monsterData[code(card)]?.event);
}

const lootEffects = {
  magic_marker:['marker','Изменить число в эффекте на 1 в пределах от 1 до 6 до конца хода'],
  cracked_key:['roomItem','Превратить невечный предмет в комнату для активного игрока'],
  monster_card:['ambush','Накрыть монстра и дополнительно атаковать копию верхней карты колоды монстров'],
  ansuz:['order','Изменить порядок 4 верхних карт добычи'],
  gold_key:['goldKey','Неограниченные атаки колоды монстров до конца хода'],
  get_out_of_jail_card:['silence','Другие игроки не разыгрывают добычу и предметы до конца хода'],
  black_rune:['blackRune','Кубик определяет урон монстрам, замену предмета или сброс руки'],
  joker:['joker','Посмотреть руку другого игрока и забрать одну карту'],
  jera:['jera','Взять столько добычи, сколько осталось в руке'],
  credit_card:['credit','Следующая первая покупка этого хода бесплатна'],
  holy_card:['holy','Защитить игрока от следующей смерти до конца хода'],
  algiz:['eternal','Сделать предметы игрока вечными до конца хода'],
  two_of_spades:['spades','Взять столько добычи, сколько у другого игрока'],
  key:['key','Дополнительная атака для активного игрока'],
  ace_of_diamonds:['diamonds','Монеты за слоты комнаты, монстров и карты добычи'],
  black_heart:['blackHeart','Защитить от 1 урона и нанести остальным по 1 урону'],
  emergency_contact:['escape','Остановить атаку и убрать монстра под колоду'],
  perthro:['rerollItem','Заменить невечный предмет верхней картой сокровищ'],
  questionmark_card:['copy','Скопировать эффект активного предмета'],
  berkano:['destroy','Уничтожить невечный предмет и компенсировать его владельцу товаром'],
  dads_note:['recover','Вернуть монстра из сброса в свободный от боя слот'],
  hagalaz:['order','Упорядочить верхние карты монстров'],

  a_penny:['coins','Получить 1¢',1], two_cents:['coins','Получить 2¢',2],
  three_cents:['coins','Получить 3¢',3],four_cents:['coins','Получить 4¢',4],
  a_nickel:['coins','Получить 5¢',5],a_dime:['coins','Получить 10¢',10],
  bomb:['bomb','1 урон игроку или монстру',1],gold_bomb:['bomb','3 урона игроку или монстру',3],
  soul_heart:['shield','Защитить игрока от 1 урона',1],
  v_the_hierophant:['shield','Защитить игрока или монстра от 2 урона',2],
  lost_soul:['soul','Получить душу'], xvii_the_stars:['treasure','Получить сокровище'],
  xiii_death:['death','Убить выбранного игрока'],
  vii_the_chariot:['chariot','+1 к атаке и здоровью до конца хода'],
  vi_the_lovers:['health','+2 здоровья до конца хода'],
  xi_strength:['strength','+1 к атаке и дополнительная атака'],
  iii_the_empress:['empress','+1 к атаке и броскам атаки до конца хода'],
  ii_the_high_priestess:['priestess','Урон игроку или монстру по броску кубика'],
  viii_justice:['justice','Добрать добычу и монеты до количества у выбранного игрока'],
  dice_shard:['reroll','Перебросить кубик атаки'],
  i_the_magician:['setRoll','Изменить значение кубика атаки'],
  butter_bean:['cancel','Отменить последнее применение предмета или карты добычи'],
  mega_battery:['chargeAll','Перезарядить предметы выбранного игрока'],
  lil_battery:['chargeOne','Перезарядить разряженный предмет'],
  pills:['pills-base','Бросить кубик для эффекта добычи'],
  pills_2:['pills-coins','Бросить кубик для эффекта монет'],
  pills_3:['boost','Бросить кубик для временного усиления или урона'],
  xvi_the_tower:['tower','Урон всем игрокам или монстрам по броску кубика'],
  xiv_temperance:['temperance','Получить 1 или 2 урона и соответственно 4¢ или 8¢'],
  xix_the_sun:['sun','Дополнительный ход, если сейчас ваш ход'],
  xx_judgement:['judgement','Игрок с наибольшим количеством душ теряет одну'],
  o_the_fool:['end','Отменить стек и завершить ход'],
  iv_the_emperor:['order','Упорядочить верхние карты монстров'],
  ix_the_hermit:['order','Упорядочить верхние карты сокровищ'],
  xviii_the_moon:['order','Упорядочить верхние карты добычи'],
  xii_the_hanged_man:['peek','Посмотреть верхние карты колод и взять 2 карты добычи'],
  xxi_the_world:['peek','Посмотреть руки игроков и взять 2 карты добычи'],
  ehwaz:['replace','Сменить монстров вне боя'],
  dagaz:['dagaz','Снять проклятие или защитить от 1 урона'],
  xv_the_devil:['trade','Обменять свой невечный предмет на невечный предмет или товар'],
};
const trinkets = new Set(['the_left_hand','left_hand','tape_worm','poker_chip','pink_eye','cancer','short_fuse','golden_trinket','tick','wishbone','callus','bag_lunch','rib_of_greed','broken_remote','lucky_toe','broken_ankh','bloody_penny','cains_eye','counterfeit_penny','curved_horn','golden_horseshoe','guppys_hairball','purple_heart','swallowed_penny']);
const keys = new Map(allCards.map(card=>[card.ocrKey,code(card).replace(/^[^-]+-/,'')]));
const slug = card => keys.get(card?.ocrKey) ?? code(card).replace(/^[^-]+-/,'');
const die = () => 1 + Math.floor(Math.random()*6);
const has = (player, key) => player.treasures.some(card=>slug(card)===key) ||
  !!player.roomItems?.some(card=>slug(card)===key);
const roomCandidates=room=>room.game.shop.concat(room.players.flatMap(p=>
  p.protectedItems ? [] : p.treasures.filter(t=>!t.eternal)));
const ambushSlots=g=>g.activeMonsters.filter(m=>m.id!==g.combat?.targetId);

const markerLabels={mr_boom:'Урон',razor_blade:'Урон',sack_of_pennies:'Монеты',jawbone:'Кража монет',moms_bra:'Защита',
  the_map:'Карты монстров',the_blue_map:'Карты сокровищ',the_compass:'Карты добычи',starter_deck:'Добор',the_polaroid:'Добор'};
const editableItems={mr_boom:1,razor_blade:1,sack_of_pennies:1,jawbone:3,moms_bra:1,
  the_map:4,the_blue_map:4,the_compass:4,starter_deck:2,the_polaroid:2};
function markerTargets(room) {
  const g=room.game;
  const options=[];
  for(const e of g.stack) {
    if(e.kind!=='loot') continue;
    const rule=lootRule(e.card);
    if(!['coins','bomb','damage','shield','draw','heal'].includes(rule.kind)) continue;
    const amount=e.modifiedAmount??rule.amount;
    if(amount>=1 && amount<=6) options.push({card:e.card,amount,effect:e});
  }
  for(const item of [...room.players.flatMap(p=>p.treasures),...g.itemRooms,...g.shop]) {
    const amount=g.marked[item.id]??editableItems[slug(item)];
    if(amount) options.push({card:item,amount});
  }
  return options;
}
function itemAmount(game,item) {
  return game.marked[item.id]??editableItems[slug(item)];
}
function resolveWildcard(room,player,card,kind,target) {
  const g=room.game;
  if(kind==='marker') {
    const match=markerTargets(room).find(o=>o.card.id===target.cardId && o.effect?.id===target.effectId);
    if(!match) return;
    const amount=match.amount+target.value;
    if(amount<1 || amount>6) return;
    if(match.effect) match.effect.modifiedAmount=amount;
    else g.marked[match.card.id]=amount;
    addLog(room,`«${match.card.name}» · ${match.amount} → ${amount} до конца хода.`);
  } else if(kind==='roomItem') {
    const item=roomCandidates(room).find(t=>t.id===target.cardId);
    if(!item) return;
    const source=[g.shop,...room.players.map(p=>p.treasures)].find(cards=>cards.includes(item));
    source.splice(source.indexOf(item),1);
    g.itemRooms.push(item);
    refill(room);
    addLog(room,`«${item.name}» становится комнатой для активного игрока.`);
  } else {
    const slot=ambushSlots(g).find(m=>m.id===target.monsterId);
    if(!slot) {g.lootDiscard.push(card);return;}
    g.activeMonsters[g.activeMonsters.indexOf(slot)]={...card,covered:slot,ambushCard:card,
      hp:6,maxHp:6,evasion:6,attack:6,souls:0,reward:0};
    g.pendingAmbush=card.id;
    addLog(room,'Засада · предстоит дополнительная атака.');
  }
}

const dieEffect = game => game.stack.findLast(effect=>effect.kind==='attackRoll');
const cancellable = game => game.stack.findLast(effect=>['loot','item'].includes(effect.kind));
const bumLevel=p=>p.treasures.find(t=>slug(t)==='bum-bo')?.counters||0;
const purchaseLimit=p=>1+Number(has(p,'theres_options'));
const canPurchase=p=>(p.purchases??Number(p.purchaseMade))<purchaseLimit(p);
function grantCoins(player,amount) {
  if (amount<=0) return;
  if (has(player,'poker_chip')) amount=die()<=3 ? 1 : amount*2;
  amount+=Number(has(player,'counterfeit_penny'));
  const bum=player.treasures.find(t=>slug(t)==='bum-bo');
  if(bum) bum.counters=(bum.counters||0)+amount;
  else player.coins+=amount;
}

function addHealth(player,n) {
  player.temporaryHp = (player.temporaryHp || 0)+n;
  player.maxHp+=n;
  player.hp+=n;
}
function countBonus(room,key) {
  const card=room.game.bonusSouls?.find(t=>slug(t)==='soul_of_'+key);
  if(card && !card.claimed) card.counters++;
}

function claimBonus(room,card,p) {
  if(card.claimed || room.game.winner) return;
  card.claimed=true;
  addLog(room,p.name+' получает «'+card.name+'».','good');
  gainSoul(room,p);
}

function checkBonuses(room) {
  const g=room.game;
  if(!g?.bonusSouls?.length || g.winner || g.choice) return;
  const players=room.players.slice(g.activePlayerIndex).concat(room.players.slice(0,g.activePlayerIndex));
  for(const card of g.bonusSouls) {
    if(card.claimed || g.winner) continue;
    const k=slug(card);
    let winner;
    if(k==='soul_of_greed') winner=players.find(p=>p.coins>=25);
    if(k==='soul_of_gluttony') winner=players.find(p=>p.hand.length>=10);
    if(k==='soul_of_guppy') winner=players.find(p=>p.treasures.filter(t=>slug(t).startsWith('guppys_')||slug(t)==='the_dead_cat').length>=2);
    if(['soul_of_lust','soul_of_wrath','soul_of_pride'].includes(k) && card.counters>=6) winner=players[0];
    if(k==='soul_of_envy'||k==='soul_of_sloth') {
      const envy=k==='soul_of_envy';
      const count=p=>envy?p.souls:p.treasures.length;
      const values=players.map(count);
      if(Math.max(...values)<(envy?3:4)) continue;
      const candidates=players.filter(p=>count(p)===Math.min(...values));
      if(candidates.length>1) return pickTarget(room,players[0],k,candidates,{bonus:card});
      winner=candidates[0];
    }
    if(winner) claimBonus(room,card,winner);
  }
}

function grantTreasure(room,player) {
  const item=drawTreasureCard(room);
  if(item) {
    player.treasures.push({...item,itemKind:itemKind(item),charged:true});
    countBonus(room,'pride');
  }
}
function bindTarget(room, player, card, supplied) {
  const game=room.game;
  const target={};
  if (supplied?.playerId) target.playerId=supplied.playerId;
  if (supplied?.monsterId) target.monsterId=supplied.monsterId;
  if (Number.isInteger(supplied?.value)) target.value=supplied.value;
  const key=slug(card);
  const kind=card.category==='loot' ? lootRule(card).kind : key;
  if(kind==='marker') {
    const option=markerTargets(room).find(o=>o.card.id===supplied?.cardId);
    if(!option || ![-1,1].includes(target.value) || option.amount+target.value<1 || option.amount+target.value>6)
      throw new Error('Выберите доступный эффект и число от 1 до 6');
    target.cardId=option.card.id;
    target.effectId=option.effect?.id;
  }
  if(kind==='roomItem') {
    const item=roomCandidates(room).find(t=>t.id===supplied?.cardId);
    if(!item) throw new Error('Выберите невечный предмет');
    target.cardId=item.id;
  }
  if(kind==='ambush' && !ambushSlots(game).some(m=>m.id===target.monsterId))
    throw new Error('Выберите слот вне боя');
  if (['godhead','mini_mush','spoon_bender','lucky_foot'].includes(kind)) {
    const effect=dieEffect(game);
    if(!effect) throw new Error('В стеке нет броска атаки');
    target.effectId=effect.id;
    if(kind==='godhead' && ![1,6].includes(target.value)) throw new Error('Выберите 1 или 6');
    if(kind==='mini_mush' && ![-1,-2].includes(target.value)) throw new Error('Выберите −1 или −2');
    if(kind==='lucky_foot' && ![1,2].includes(target.value)) throw new Error('Выберите +1 или +2');
  }
  if(kind==='no') {
    const effect=game.stack.findLast(e=>e.kind==='item');
    if(!effect) throw new Error('В стеке нет активации предмета');
    target.effectId=effect.id;
  }
  if(kind==='razor_blade' && !target.playerId) throw new Error('Выберите игрока в поле «Цель»');
  if(kind==='jawbone' && (!target.playerId || target.playerId===player.id)) throw new Error('Выберите другого игрока');
  if (['the_d6','reroll','book_of_belial','setRoll'].includes(kind)) {
    const effect=dieEffect(game);
    if (!effect) throw new Error('Дождитесь броска атаки в стеке');
    target.effectId=effect.id;
    if (kind==='setRoll' && (![1,2,3,4,5,6].includes(target.value))) throw new Error('Выберите число от 1 до 6');
    if (kind==='book_of_belial' && ![-1,1].includes(target.value)) throw new Error('Выберите +1 или −1');
  }
  if (kind==='cancel') {
    const effect=cancellable(game);
    if (!effect) throw new Error('Нет предмета или добычи для отмены');
    target.effectId=effect.id;
  }
  if (kind==='temperance' && ![1,2].includes(target.value)) throw new Error('Укажите 1 или 2 урона');
  if (kind==='escape' && !game.combat) throw new Error('Сначала дождитесь начала боя');
  if (['spades','joker'].includes(kind) && !room.players.some(p=>p!==player)) throw new Error('Нет другого игрока');
  if (kind==='trade' && !player.treasures.some(item=>!item.eternal)) throw new Error('Требуется невечный предмет');
  if (kind==='death' && !target.playerId) throw new Error('Выберите игрока в поле «Цель»');
  if (kind==='judgement') {
    const max=Math.max(...room.players.map(p=>p.souls));
    if (!max) throw new Error('Ни у кого нет душ');
    const leaders=room.players.filter(p=>p.souls===max);
    if (target.playerId && !leaders.some(p=>p.id===target.playerId)) throw new Error('Выберите лидера по душам');
    target.playerId ||= leaders[0].id;
  }
  if (['bomb','damage','priestess'].includes(kind) && !target.playerId && !target.monsterId) {
    target.monsterId=game.combat?.targetId || game.activeMonsters[0]?.id;
    if (!target.monsterId) throw new Error('Укажите цель');
  }
  return target;
}
function changeRoll(room, target, type) {
  const effect=room.game.stack.find(item=>item.id===target.effectId && item.kind==='attackRoll');
  if (!effect) return;
  const old=effect.roll;
  effect.roll=type==='setRoll' ? target.value : type==='book_of_belial' ? Math.min(6,Math.max(1,old+target.value)) : die();
  addLog(room,`Кубик атаки · ${old} → ${effect.roll}`,'system');
}
function specialLoot(room,player,card,rule,target) {
  const game=room.game;
  const receiver=selectedPlayer(room,player,target);
  const monster=selectedMonster(game,target);
  const roll=()=>game.lastRoll=die();
  switch(rule.kind) {
    case 'marker': case 'roomItem': case 'ambush': resolveWildcard(room,player,card,rule.kind,target);return true;
    case 'goldKey': activePlayer(room).goldKey=true;break;
    case 'silence': game.silence=player.id;break;
    case 'holy': receiver.preventDeath=true;break;
    case 'eternal': receiver.protectedItems=true;break;
    case 'key':activePlayer(room).extraAttacks++;break;
    case 'credit':game.freeShop=true;break;
    case 'diamonds': grantCoins(player,game.monsterSlots+Number(Boolean(game.activeRoom))+player.hand.length);break;
    case 'jera': drawLoot(room,player,player.hand.length);break;
    case 'blackHeart':
      receiver.damageProtection++;
      for (const p of room.players) if(p!==receiver) applyPlayerDamage(room,p,1);
      break;
    case 'escape': {
      const victim=topMonster(room,game.combat);
      if(victim) {
        const i=game.activeMonsters.indexOf(victim);
        if(victim.covered) game.activeMonsters[i]=victim.covered;
        else game.activeMonsters.splice(i,1);
        if(victim.copied) activePlayer(room).hand.push(victim.ambushCard);
        else game.monsterDeck.push(allCards.find(c=>c.id===victim.id));
        game.combat=null;
        game.stack=game.stack.filter(e=>!['combatDamage','playerDamage','attackRoll'].includes(e.kind));
        refill(room);
      }
      break;
    }
    case 'blackRune': {
      const n=roll();
      if(n<=2) for(const m of [...game.activeMonsters]) damageMonster(room,m,1,card.name);
      else if(n<=4) openChoice(room,player,'rerollItem',room.players.flatMap(p=>p.protectedItems?[]:p.treasures.filter(item=>!item.eternal)));
      else { game.lootDiscard.push(...player.hand.splice(0)); drawLoot(room,player,3); }
      break;
    }
    case 'spades': case 'joker': {
      const other=receiver!==player?receiver:room.players.find(p=>p!==player);
      if(!other) break;
      if(rule.kind==='spades') drawLoot(room,player,other.hand.length);
      else openChoice(room,player,'joker',[...other.hand],other.id);
      break;
    }
    case 'copy': case 'destroy': case 'rerollItem': {
      const options=room.players.flatMap(p=>p.treasures.filter(item=>rule.kind==='copy' ? item.itemKind==='active' : !p.protectedItems && !item.eternal));
      openChoice(room,player,rule.kind==='destroy'?'berkano':rule.kind,options);
      break;
    }
    case 'recover':
      openChoice(room,player,'recover',game.monsterDiscard.filter(c=>!isMonsterEvent(c)));
      break;
    case 'coins': grantCoins(player,rule.amount);break;
    case 'soul':
      gainSoul(room,player);
      break;
    case 'treasure': grantTreasure(room,player);break;
    case 'trinket': {
      const item={...card,itemKind:'passive'};
      player.treasures.push(item);
      if (slug(item)==='bag_lunch') {item.token=true;player.maxHp++;player.hp++;}
      if (slug(item)==='golden_trinket') openChoice(room,player,'golden',player.treasures.filter(c=>!c.eternal && c!==item));
      break;
    }
    case 'cancel': {
      const canceled=game.stack.find(e=>e.id===target.effectId);
      if (canceled?.kind==='loot' && !canceled.copy) game.lootDiscard.push(canceled.card);
      game.stack=game.stack.filter(e=>e.id!==target.effectId);
      break;
    }
    case 'reroll': case 'setRoll': changeRoll(room,target,rule.kind);break;
    case 'chargeAll': case 'chargeOne':
      for(const item of receiver.treasures) if(item.charged===false) {
        item.charged=true;
        if(rule.kind==='chargeOne') break;
      }
      break;
    case 'death': queueDeath(room,receiver,receiver.hp);break;
    case 'dagaz':
      if (receiver.curses.length) game.monsterDiscard.push(receiver.curses.pop());
      else receiver.damageProtection++;
      break;
    case 'shield':
      if (target?.monsterId && monster && slug(card)==='v_the_hierophant') monster.damageProtection=(monster.damageProtection||0)+rule.amount;
      else receiver.damageProtection+=rule.amount;
      break;
    case 'damage': case 'bomb': case 'priestess': {
      const amount=rule.kind==='priestess'?roll():rule.amount;
      if (target?.playerId) applyPlayerDamage(room,receiver,amount);
      else if(monster) damageMonster(room,monster,amount,card.name);
      break;
    }
    case 'health': addHealth(receiver,2);break;
    case 'chariot': addHealth(receiver,1);receiver.attack++;break;
    case 'strength': receiver.extraAttacks++;receiver.attack++;break;
    case 'empress': receiver.rollBonus=(receiver.rollBonus||0)+1;receiver.attack++;break;
    case 'justice':
      grantCoins(player,receiver.coins-player.coins);
      drawLoot(room,player,Math.max(0,receiver.hand.length-player.hand.length));
      break;
    case 'boost': {
      const n=roll();
      if (n<=2) player.attack++;
      else if (n<=4) addHealth(player,1);
      else applyPlayerDamage(room,player,1);
      break;
    }
    case 'tower': {
      const n=roll();
      if (n===3 || n===4) for(const m of [...game.activeMonsters]) damageMonster(room,m,1,card.name);
      else for(const p of room.players) applyPlayerDamage(room,p,n<=2?1:2);
      break;
    }
    case 'temperance': grantCoins(player,4*target.value);applyPlayerDamage(room,player,target.value);break;
    case 'judgement': receiver.souls=Math.max(0,receiver.souls-1);break;
    case 'sun':
      if (activePlayer(room)===player && !game.sunTurn) game.extraTurn=true;
      game.lootDeck.push(card);
      break;
    case 'end': cancelAndEnd(room);break;
    case 'replace':
      for(const m of [...game.activeMonsters]) if(m.id!==game.combat?.targetId) {
        const i=game.activeMonsters.indexOf(m);
        if(m.covered) game.activeMonsters[i]=m.covered;
        else game.activeMonsters.splice(i,1);
        if(m.copied) activePlayer(room).hand.push(m.ambushCard);
        else if(m.ambushCard) game.lootDiscard.push(m.ambushCard);
        else game.monsterDiscard.push(allCards.find(c=>c.id===m.id));
      }
      refill(room);break;
    case 'order': {
      const deck={ansuz:'lootDeck',hagalaz:'monsterDeck',iv_the_emperor:'monsterDeck',ix_the_hermit:'treasureDeck',xviii_the_moon:'lootDeck'}[slug(card)];
      openChoice(room,player,'order',game[deck].slice(0,slug(card)==='ansuz'?4:5),deck);
      break;
    }
    case 'peek': {
      const cards=slug(card)==='xxi_the_world' ? room.players.flatMap(p=>p.hand) :
        [game.monsterDeck[0],game.lootDeck[0],game.treasureDeck[0]].filter(Boolean);
      openChoice(room,player,'peek',cards);
      drawLoot(room,player,2);break;
    }
    case 'trade': {
      const items=player.treasures.filter(item=>!item.eternal);
      if (items.length) openChoice(room,player,'sell',items);
      break;
    }
    default:return false;
  }
  addLog(room,`${player.name} разыгрывает «${card.name}».`);
  return true;
}

// Build follow-up choices only when the previous decision has settled.
function afterChoice(room,run) {
  (room.game.decisions??=[]).push(run);
}
function resumeDecisions(room) {
  const g=room.game;
  while(!g.winner && !g.choice && g.decisions?.length) g.decisions.shift()();
  if(g.choice) g.priorityPlayerIndex=playerIndex(room,g.choice.playerId);
}
function pickTarget(room,player,k,targets,extra={}) {
  openChoice(room,player,'eventTarget',targets.map(t=>t.character||t),{targets,k,...extra});
}
function openChoice(room,player,kind,cards,deck) {
  if(room.game.winner || !cards.length) return;
  const game=room.game;
  game.choice={kind,cards,deck,playerId:player.id,order:[]};
  game.priorityPlayerIndex=playerIndex(room,player.id);
}
function discardItem(game,item) {
  if (item) (item.category==='loot'?game.lootDiscard:game.treasureDiscard).push(originalCard(item));
}
function answerChoice(room,player,index) {
  const g=room.game, c=g.choice;
  if (!c || player.id!==c.playerId || !Number.isInteger(index)) throw new Error('Недоступный выбор');
  if(c.kind==='scry' && (index===0 || index===1)) {
    if(index===1 && g[c.deck][0]===c.cards[0]) g[c.deck].push(g[c.deck].shift());
    g.choice=null;
    g.priorityPlayerIndex=g.activePlayerIndex;
    return advanceEnd(room);
  }
  if(c.kind==='scry') throw new Error('Недоступный выбор');
  if(c.kind==='restock' && index===-1) {g.choice=null;g.priorityPlayerIndex=g.activePlayerIndex;refill(room);return advanceEnd(room);}
  if(['deadBird','momsBox','razor','swapMine','spider','coverSlot'].includes(c.kind) && index===-1) {
    g.choice=null;
    g.priorityPlayerIndex=g.activePlayerIndex;
    return advanceEnd(room);
  }
  if(['shopGift','swapFrom'].includes(c.kind) && index===-1) {
    g.choice=null;
    g.priorityPlayerIndex=g.activePlayerIndex;
    return advanceEnd(room);
  }
  if((['recharge','stealPrize'].includes(c.kind) || (c.kind==='eventTarget' && ['moms_eye','the_lamb'].includes(c.deck.k))) && index===-1) {
    g.choice=null;
    g.priorityPlayerIndex=g.activePlayerIndex;
    return advanceEnd(room);
  }
  if(c.kind==='dress' && index===-1) {
    g.choice=null;
    for(const t of c.order) replaceItem(room,t);
    return advanceEnd(room);
  }
  if(c.kind==='deeper') {
    if(index!==-1) {
      if(!c.cards[index]) throw new Error('Недоступный выбор');
      c.order.push(c.cards.splice(index,1)[0]);
      if(c.cards.length) return;
    }
    const selected=new Set(c.order);
    g.monsterDiscard=g.monsterDiscard.filter(card=>!selected.has(card));
    g.monsterDeck.unshift(...c.order);
    g.choice=null;
    return advanceEnd(room);
  }
  if(c.kind==='exchange') {
    // Defer both discard and draw until confirmation, so new cards cannot be exchanged again.
    if(index!==-1) {
      if(!c.cards[index]) throw new Error('Недоступный выбор');
      c.order.push(c.cards.splice(index,1)[0]);
      if(c.cards.length) return;
    }
    player.hand=c.cards;
    g.lootDiscard.push(...c.order);
    drawLoot(room,player,c.order.length);
    g.choice=null;
    return advanceEnd(room);
  }
  if(c.kind==='room' ? index!==0 && index!==1 : !c.cards[index]) throw new Error('Недоступный выбор');
  if(c.kind==='room') {
    g.choice=null;
    if(index===1) {
      const next=drawRoomCard(room);
      if(next) {
        g.roomDiscard.push(g.activeRoom);
        g.activeRoom=next;
        addLog(room,`${player.name} открывает комнату «${next.name}».`);
      }
    }
    passTurn(room);
    return;
  }
  const card=c.cards.splice(index,1)[0];
  if (c.kind==='order') {
    c.order.push(card);
    if(c.cards.length>1) return;
    const ordered=c.order.concat(c.cards);
    g[c.deck].splice(0,ordered.length,...ordered);
  }
  g.choice=null;
  g.priorityPlayerIndex=g.activePlayerIndex;
  if(c.kind==='dress') {
    c.order.push(card);
    if(c.cards.length) {g.choice=c;return;}
    for(const t of c.order) replaceItem(room,t);
  }
  if(c.kind==='eventDiscard') {
    g.lootDiscard.push(player.hand.splice(player.hand.indexOf(card),1)[0]);
    if(c.deck>1) eventDiscard(room,player,c.deck-1);
  }
  if(c.kind==='clearShop' && g.shop.includes(card)) {
    discardItem(g,g.shop.splice(g.shop.indexOf(card),1)[0]);
    refill(room);
  }
  if(c.kind==='glitch') {
    const item=c.deck;
    if(player.treasures.includes(item) && g.shop.includes(card)) {
      item.glitchBase??={...item};
      Object.assign(item,{ocrKey:card.ocrKey,name:card.name,asset:card.asset,itemKind:card.itemKind,charged:true,counters:0});
    }
  }
  if(c.kind==='bargain' && index===0) {grantCoins(player,1);grantCoins(c.deck,1);}
  if(c.kind==='classic') {
    const e=g.stack.find(t=>t.id===c.deck.effectId);
    if(e) e.roll=c.deck.rolls[index];
  }
  if(c.kind==='borrow') destroyItem(room,player,card);
  if(c.kind==='fatigue' || c.kind==='recharge') card.charged=true;
  if(c.kind==='restock') {
    const i=g.shop.indexOf(card);
    if(i>=0) discardItem(g,g.shop.splice(i,1)[0]);
    if(c.cards.length) {g.choice=c;return;}
    refill(room);
  }
  if(c.kind==='lostCoin') {
    const effect=c.deck;
    if(index===1) putOnStack(room,{kind:'attackRoll',playerId:effect.playerId,sourceName:effect.sourceName,roll:die()});
    else {g.stack.push(effect);resolveEffect(room);}
  }
  if(c.kind==='momsBox') {drawLoot(room,player,1);eventDiscard(room,player,1);}
  if(c.kind==='razor') applyPlayerDamage(room,c.deck,1);
  if(c.kind==='swapMine') openChoice(room,player,'swapTheirs',c.deck.treasures.filter(t=>!t.eternal),{other:c.deck,mine:card});
  if(c.kind==='swapTheirs') {
    const {mine,other}=c.deck;
    const i=player.treasures.indexOf(mine),j=other.treasures.indexOf(card);
    if(i>=0 && j>=0) [player.treasures[i],other.treasures[j]]=[card,mine];
  }
  if(c.kind==='cheese') {
    if(g.lootDeck[0]===c.deck && index===1) g.lootDiscard.push(g.lootDeck.shift());
  }
  if(c.kind==='coverSlot') {
    const slot=g.activeMonsters.indexOf(card);
    if(slot>=0) {
      const m=drawMonsterCard(room,true);
      if(m) g.activeMonsters[slot]={...m,covered:card};
    }
  }
  if(c.kind==='spider') {
    const slot=g.activeMonsters.indexOf(card);
    if(slot>=0) {
      if(card.covered) g.activeMonsters[slot]=card.covered;
      else g.activeMonsters.splice(slot,1);
      if(card.ambushCard) g.lootDiscard.push(card.ambushCard);
      else g.monsterDiscard.push(originalCard(card));
      refill(room);
    }
  }
  if(c.kind==='heart') {
    if(index===1) c.deck.roll=6;
    g.stack.push(c.deck);
    resolveEffect(room);
  }
  if(c.kind==='smash') consumeItem(room,player,card);
  if(c.kind==='patch') card.badges=[...(card.badges||[]),c.deck];
  if(c.kind==='keeper') {
    c.order.push(card);
    if(c.cards.length) {g.choice=c;return;}
    g.monsterDeck.splice(0,c.order.length,...c.order);
  }
  if(c.kind==='bossRush') {
    const m=g.activeMonsters.find(t=>t.id===card.id);
    if(m) {g.forcedMonster=m.id;player.extraAttacks++;}
  }
  if(c.kind==='eventTarget') {
    const {targets,k}=c.deck;
    const victim=targets[index];
    if(k==='classicJudge') openChoice(room,victim,'classic',[card,card],c.deck);
    if(k==='soulbond') queueDeath(room,victim,victim.hp);
    if(k==='virtuesLoot') {drawLoot(room,player,1);drawLoot(room,victim,1);}
    if(k==='virtuesDamage') {
      if(room.players.includes(victim)) applyPlayerDamage(room,victim,1);
      else damageMonster(room,victim,1,'Книга добродетелей');
    }
    if(c.deck.bonus) claimBonus(room,c.deck.bonus,victim);
    if(k==='pestilence') {
      // Select both points before resolving damage. Assigning both to the same
      // target produces one damage event, including for prevention effects.
      const first=c.deck.first;
      if(!first) return pickTarget(room,player,k,targets,{first:victim});
      for(const t of new Set([first,victim])) {
        const amount=first===victim?2:1;
        if(room.players.includes(t)) applyPlayerDamage(room,t,amount);
        else if(g.activeMonsters.includes(t)) damageMonster(room,t,amount,'Мор');
      }
    }
    if(k==='lust_for_blood') {
      (g.duelTargets??=[]).push(victim.id);
      (g.duels??=[]).push(victim.id);
    }
    if(k==='greed_event') victim.coins=0;
    if(k==='soulRecipient') awardSoul(room,victim,c.deck.amount);
    if(k==='towerMonster'||k==='brainMonster') damageMonster(room,victim,1,'Эффект предмета');
    if(k==='greedling') victim.coins=Math.max(0,victim.coins-7);
    if(k==='dank_globin'||k==='pride') eventDiscard(room,victim,2);
    if(k==='wizoob') victim.souls=Math.max(0,victim.souls-1);
    if(k==='the_lamb' && victim.souls) {victim.souls--;gainSoul(room,player);}
    if(k==='moms_eye') openChoice(room,player,'peek',[...victim.hand]);
    if(k==='satan') queueDeath(room,victim,victim.hp);
    if(k==='ring_of_flies' && victim.hand.length) player.hand.push(victim.hand.splice(Math.floor(Math.random()*victim.hand.length),1)[0]);
    if(k==='brainPlayer') applyPlayerDamage(room,victim,1);
    if(k==='wrathVote') {
      const votes=c.deck.votes;
      votes.push(victim);
      if(votes.length<room.players.length) {
        const voter=room.players[(g.activePlayerIndex+votes.length)%room.players.length];
        return pickTarget(room,voter,k,room.players.filter(p=>p!==voter),{votes});
      }
      const totals=room.players.map(p=>votes.filter(v=>v===p).length);
      const leaders=room.players.filter((p,i)=>totals[i]===Math.max(...totals));
      return pickTarget(room,activePlayer(room),'wrathWinner',leaders);
    }
    if(k==='wrathWinner') {
      const options=room.players.filter(p=>p!==victim && p.souls>0);
      if(options.length) return pickTarget(room,victim,'wrathTake',options);
    }
    if(k==='wrathTake') {victim.souls--;gainSoul(room,player);}
    if(k==='policePick') return pickTarget(room,activePlayer(room),'policeGuess',targets,{thief:victim});
    if(k==='policeGuess') {
      if(victim===c.deck.thief) {grantTreasure(room,player);queueDeath(room,victim,victim.hp);}
      else {grantTreasure(room,c.deck.thief);player.skipTurns=(player.skipTurns||0)+1;}
      addLog(room,'Вором оказался '+c.deck.thief.name+'.');
    }
    if(k==='double_treasure') {grantTreasure(room,player);grantTreasure(room,victim);}
    if(k==='golden_troll_bomb') applyPlayerDamage(room,victim,2);
    if(k==='tnt_barrel'||k==='betrayal') {
      const n=g.lastRoll=die();
      addLog(room,victim.name+' · бросок '+n);
      if(k==='tnt_barrel') {
        if(n<=4) applyPlayerDamage(room,player,2);
        if(room.players.includes(victim)) applyPlayerDamage(room,victim,n<=4?2:4);
        else damageMonster(room,victim,n<=4?2:4,'Бочка');
      } else if(n<=2) {
        const amount=Math.min(5,victim.coins);player.coins+=amount;victim.coins-=amount;
      } else if(n<=4) {
        if(victim.hand.length) player.hand.push(victim.hand.splice(Math.floor(Math.random()*victim.hand.length),1)[0]);
      } else if(n===5) openChoice(room,player,'take',victim.treasures.filter(t=>!t.eternal));
      else if(victim.souls) {victim.souls--;gainSoul(room,player);}
    }
  }
  if(c.drawAfter) drawLoot(room,player,1);
  if(c.kind==='curse') {
    const recipient=room.players[index];
    recipient.curses.push(card);
    addLog(room,recipient.name+' получает «'+card.name+'».','bad');
  }
  if(c.kind==='deal') {
    if(index===1) {drawLoot(room,player,2);applyPlayerDamage(room,player,1);}
    if(index===2) {
      applyPlayerDamage(room,player,2);
      openChoice(room,player,'findTreasure',[...g.treasureDeck]);
    }
  }
  if(c.kind==='findTreasure') {
    player.treasures.push({...card,itemKind:itemKind(card),charged:true});
    g.treasureDeck=shuffle(c.cards);
    addLog(room,player.name+' получает «'+card.name+'».');
  }
  if(c.kind==='endOrder') resolveEndItem(room,player,card);
  if(c.kind==='eden') {
    player.startingItem={...card,itemKind:itemKind(card),charged:true,eternal:true};
    player.treasures.push(player.startingItem);
    g.treasureDeck.push(...c.cards);
    addLog(room,`${player.name} выбирает вечный предмет «${card.name}».`);
    beginTurn(room);
    return;
  }
  if(c.kind==='returnTop') g.lootDeck.unshift(player.hand.splice(player.hand.indexOf(card),1)[0]);
  if(c.kind==='discardOne') g.lootDiscard.push(player.hand.splice(player.hand.indexOf(card),1)[0]);
  if(c.kind==='swapFrom' && player.hand.length) openChoice(room,player,'swapGive',[...player.hand],{owner:c.deck,card});
  if(c.kind==='swapGive') {
    const owner=room.players.find(p=>p.id===c.deck.owner);
    const i=owner?.hand.indexOf(c.deck.card), j=player.hand.indexOf(card);
    if(i>=0 && j>=0) [owner.hand[i],player.hand[j]]=[card,c.deck.card];
  }
  if(c.kind==='giveLoot') {
    const recipient=room.players.find(p=>p.id===c.deck);
    if(recipient && player.hand.includes(card)) recipient.hand.push(player.hand.splice(player.hand.indexOf(card),1)[0]);
  }
  if(c.kind==='shopGift' && g.shop.includes(card)) {
    player.treasures.push(g.shop.splice(g.shop.indexOf(card),1)[0]);refill(room);
  }
  if(c.kind==='vote') {
    const {votes,cards}=c.deck;
    votes.push(card);
    if(votes.length<room.players.length) {
      const voter=room.players[(g.activePlayerIndex+votes.length)%room.players.length];
      return openChoice(room,voter,'vote',[...cards],c.deck);
    }
    const counts=cards.map(t=>votes.filter(v=>v===t).length);
    const winners=cards.filter((t,i)=>counts[i]===Math.max(...counts));
    if(winners.length===1) {
      const t=winners[0];
      const owner=room.players.find(p=>p.treasures.includes(t));
      if(owner) consumeItem(room,owner,t);
      else if(g.shop.includes(t)) {discardItem(g,g.shop.splice(g.shop.indexOf(t),1)[0]);refill(room);}
      addLog(room,`Голосование · уничтожен предмет «${t.name}».`);
    } else addLog(room,'Голосование · ничья, предметы остаются на месте.');
  }
  if(c.kind==='golden') card.eternal=true;
  if(c.kind==='joker'||c.kind==='deadBird') {
    const owner=room.players.find(p=>p.id===c.deck);
    if(owner?.hand.includes(card)) player.hand.push(owner.hand.splice(owner.hand.indexOf(card),1)[0]);
  }
  if(c.kind==='recover') {
    const i=g.activeMonsters.findIndex(m=>m.id!==g.combat?.targetId);
    if(i>=0 && g.monsterDiscard.includes(card)){
      g.monsterDiscard.splice(g.monsterDiscard.indexOf(card),1);
      g.activeMonsters[i]={...card,...cardStats(card),covered:g.activeMonsters[i]};
    }
  }
  if(c.kind==='copy') resolveItemEffect(room,player,card,{effectId:dieEffect(g)?.id,value:1});
  if(['rerollItem','berkano'].includes(c.kind)) {
    const owner=room.players.find(p=>p.treasures.includes(card));
    if(owner) {
      destroyItem(room,owner,card);
      if(c.kind==='rerollItem') grantTreasure(room,owner);
      else if(g.shop.length) {owner.treasures.push(g.shop.shift());refill(room);}
    }
  }
  if(c.kind==='sell') {
    discardItem(g,player.treasures.splice(player.treasures.indexOf(card),1)[0]);
    const options=g.shop.concat(room.players.flatMap(p=>p.treasures.filter(item=>!item.eternal)));
    openChoice(room,player,'take',options);
  }
  if(c.kind==='take'||c.kind==='stealPrize') {
    const source=[g.shop,...room.players.map(p=>p.treasures)].find(cards=>cards.includes(card));
    if(source) player.treasures.push(source.splice(source.indexOf(card),1)[0]);
    refill(room);
  }
  if(['discard','endDiscard','penalty'].includes(c.kind)) {
    const recipient=c.kind==='penalty' && room.players.find(p=>p!==player && has(p,'shadow'));
    (recipient?recipient.hand:g.lootDiscard).push(player.hand.splice(player.hand.indexOf(card),1)[0]);
    if(c.kind==='penalty') completePenalty(room,player);
    if(c.kind==='endDiscard') g.endDiscards--;
  }
  if(c.kind==='shadow') {
    deathItem(room,c.deck,card);
    payLootPenalty(room,c.deck);
  }
  if(c.kind==='destroy') {
    deathItem(room,player,card);
    payLootPenalty(room,player);
  }
  advanceEnd(room);
}
function destroyItem(room,player,card) {
  if(!player.treasures.includes(card)) return;
  const key=slug(card);
  if(key==='the_chest') {player.treasures.splice(player.treasures.indexOf(card),1);gainSoul(room,player);return;}
  if(key==='bag_lunch' && card.token) {
    card.token=false;
    player.maxHp=Math.max(1,player.maxHp-1);
    player.hp=Math.min(player.hp,player.maxHp);
    return;
  }
  discardItem(room.game,player.treasures.splice(player.treasures.indexOf(card),1)[0]);
  if(key==='wishbone') grantTreasure(room,player);
  if(key==='short_fuse' && room.game.activeMonsters.length) damageMonster(room,room.game.activeMonsters[0],2,card.name);
}
function deathItem(room,player,card) {
  if(!room.game.duelTargets?.includes(player.id)) return destroyItem(room,player,card);
  const i=player.treasures.indexOf(card);
  if(i>=0) activePlayer(room).treasures.push(player.treasures.splice(i,1)[0]);
}
function loseTreasure(room,player) {
  if(player.protectedItems) return;
  const items=player.treasures.filter(item=>!item.eternal);
  const shadow=room.players.find(p=>p!==player && has(p,'shadow'));
  if(items.length>1 && shadow) openChoice(room,shadow,'shadow',items,player);
  else if(items.length>1) openChoice(room,player,'destroy',items);
  else if(items.length) deathItem(room,player,items[0]);
}

function lootRule(card) {
  const key=slug(card);
  if (trinkets.has(key)) return {kind:'trinket',text:'Остаётся на поле как пассивный предмет'};
  if (lootEffects[key]) {
    const [kind,text,amount]=lootEffects[key];
    return {kind,text,amount};
  }
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, '');
  const text = cardText(card).toLowerCase().replace(/ё/g, '');
  const cents = name.match(/(\d+)\s*цент/);
  if (cents) return { kind: 'coins', amount: Number(cents[1]), text: `получить ${cents[1]}¢` };
  if (name.includes('пенни') || name.includes('penny')) return { kind: 'coins', amount: 1, text: 'получить 1¢' };
  if (name.includes('пятак') || name.includes('nickel')) return { kind: 'coins', amount: 5, text: 'получить 5¢' };
  if (name.includes('дайм') || name.includes('dime') || name.includes('доллар') || name.includes('dollar')) return { kind: 'coins', amount: 10, text: 'получить 10¢' };
  if (name.includes('пилюл') || name.includes('pills')) {
    if (text.includes('возьми 1 добычу') && text.includes('возьми 3 добычи')) return { kind: 'pills-base', text: 'd6: 1–2 взять 1 добычу, 3–4 взять 3, 5–6 сбросить 1' };
    if (/получи\D{0,5}4\s*[сcч¢$]/.test(text) && /получи\D{0,5}7\s*[сcч¢$]/.test(text)) return { kind: 'pills-coins', text: 'd6: 1–2 получить 4¢, 3–4 получить 7¢, 5–6 сбросить 4¢' };
    if (text.includes('перезаряди') && text.includes('предмет')) return { kind: 'pills-recharge', text: 'd6: перезарядить предметы или изменить модификатор монстров' };
    if (text.includes('нанеси') && text.includes('монстру')) return { kind: 'pills-damage', text: 'd6: нанести урон монстру или получить урон' };
    if (text.includes('перемешай') || text.includes('перемграй')) return { kind: 'pills-reroll', text: 'd6: перебросить или заменить предмет' };
    return { kind: 'pills', text: 'бросить d6 и разрешить указанный на карте результат' };
  }
  if (name.includes('золотая бомб') || name.includes('gold bomb')) return { kind: 'bomb', amount: 3, text: 'нанести 3 урона монстру или игроку' };
  if (name.includes('мега-бомб') || name.includes('mega bomb')) return { kind: 'bomb', amount: 2, text: 'нанести 2 урона монстру или игроку' };
  if (name.includes('бомб') || name.includes('bomb')) return { kind: 'bomb', amount: 1, text: 'нанести 1 урон монстру или игроку' };
  if (name.includes('сердце души') || name.includes('soul heart')) return { kind: 'shield', amount: 2, text: 'предотвратить следующие 2 урона любому игроку' };
  if (name.includes('смерть') && !name.includes('потерян')) return { kind: 'kill', text: 'уничтожить выбранного монстра' };
  if (name.includes('мешочек') || name.includes('sack')) return { kind: 'draw', amount: 3, text: 'взять 3 добычи' };
  if (name.includes('батарей') || name.includes('battery')) return { kind: 'recharge', text: 'перезарядить предмет' };
  if (name.includes('секретная комната')) return { kind: 'secret-room', text: 'd6: 1 получить 3 урона; 2–3 сбросить 2 добычи; 4–5 получить 7¢; 6 получить сокровище' };
  if (name.includes('золотой сундук') || name === 'сундук' || name.includes('тёмный сундук') || name.includes('темный сундук')) return { kind: 'chest', text: 'бросить d6 и разрешить результат сундука' };
  if (name.includes('колесо фортуны')) return { kind: 'wheel', text: 'd6: 1 получить 1¢; 2 получить 2 урона; 3 взять 3 добычи; 4 сбросить 4¢; 5 получить 5¢; 6 получить сокровище' };
  if (name.includes('пустая руна')) return { kind: 'blank-rune', text: 'd6: массовый эффект для монстров или игроков' };
  const draw = text.match(/(?:возьми|получи)[^.!?]{0,20}(\d+)\s*добыч/);
  if (draw) return { kind: 'draw', amount: Number(draw[1]), text: `взять ${draw[1]} добычи` };
  const damage = text.match(/нанеси[^.!?]{0,20}(\d+)\s*урон/);
  if (damage) return { kind: 'damage', amount: Number(damage[1]), text: `нанести ${damage[1]} урона по цели` };
  return { kind: 'manual', text: 'прочитать распознанный текст карты и разрешить уникальный эффект вручную' };
}

function monsterRule(card) {
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, '');
  if (name === 'хорф') return { kind: 'horf', text: 'его боевой урон при броске атаки 2 увеличен на 1' };
  if (name === 'зевака') return { kind: 'gaper', text: 'если погибает на броске 6, активный игрок атакует колоду монстров ещё раз' };
  if (name === 'алчность' || name === 'жадность') return { kind: 'greed', text: 'при нанесении урона каждый игрок сбрасывает 4¢' };
  const stats = monsterData[code(card)];
  if (!stats || stats.event) return {kind:'event'};
  const rewards = [[stats.reward,'¢'],[stats.loot,'добыча'],[stats.treasures,'сокровища'],[stats.souls,'души']]
    .filter(([value])=>value).map(([value,label])=>label+' × '+(value==='roll'?'🎲':value));
  return {kind:'monster',text:rewards.length ? 'Награда · '+rewards.join(' · ') : undefined};
}

const passiveItems = new Set(('bobs_brain baby_haunt belly_button breakfast brimstone bum-bo cambion_conception champion_belt charged_baby cheese_grater curse_of_the_tower daddy_haunt dads_lost_coin dark_bum dead_bird dinner dry_baby edens_blessing empty_vessel eye_of_greed fanny_pack finger goat_head greeds_gullet guppys_collar ipecac meat moms_box moms_coin_purse moms_purse moms_razor monstros_tooth polydactyly restock sacred_heart shadow shiny_rock spider_mod starter_deck steamy_sale suicide_king synthoil tarot_cloth the_blue_map the_chest the_compass the_d10 the_dead_cat the_habit the_map the_midas_touch the_polaroid the_relic theres_options trinity_shield').split(' '));
const priceOf = (game,player,source) => game.freeShop ? 0 : source==='deck' ? 10 :
  Math.max(0,10-3*Number(has(player,'keepers_bargain'))-5*Number(has(player,'steamy_sale'))-5*Number(slug(game.activeRoom)==='blessing_of_steam'));

// Apply only the change in each continuous bonus, preserving damage and temporary buffs.
function syncBonuses(room) {
  const game=room.game;
  const zone=slug(game.activeRoom);
  for (const p of room.players) {
    const badge=key=>p.treasures.filter(t=>t.badges?.includes(key)).length;
    p.badgeRoll=badge('die');
    const hp=badge('heart')+(p.treasures.find(t=>slug(t)==='hypercoagulation')?.counters||0)+Number(zone==='maggys_blessing')+Number(has(p,'breakfast'))+Number(has(p,'dinner'));
    p.maxHp+=hp-(p.hpBonus||0);
    if (!p.dead && !p.deathPending) p.hp=Math.max(1,p.hp+hp-(p.hpBonus||0));
    p.hpBonus=hp;
    const baleful=slug(p.character)==='the_baleful'?Number(p.souls>=1)+Number(p.souls>=3):0;
    const power=baleful+Number(bumLevel(p)>=10)+badge('sword')+Number(!p.hand.length && has(p,'empty_vessel'))+Math.floor((p.treasures.find(t=>slug(t)==='abyss')?.counters||0)/2)+Number(zone==='samsons_blessing')+Number(has(p,'brimstone'))+Number(has(p,'ipecac'));
    p.attack+=power-(p.powerBonus||0);
    p.powerBonus=power;
  }
  for(const m of game.activeMonsters) {
    const hp=Number(zone==='red_champions');
    m.maxHp+=hp-(m.hpBonus||0);
    m.hp=Math.max(1,m.hp+hp-(m.hpBonus||0));
    m.hpBonus=hp;
    const power=Number(slug(m)==='gemini' && m.hp===1)+Number(cursed(activePlayer(room),'the_hunted'))+Number(zone==='black_champions');
    m.attack+=power-(m.powerBonus||0);
    m.powerBonus=power;
    const dodge=Number(cursed(activePlayer(room),'the_blind'))+Number(zone==='white_champions')+Number(has(activePlayer(room),'baby_haunt'));
    m.printedEvasion??=m.evasion;
    m.evasion=m.printedEvasion ? Math.max(1,Math.min(6,m.printedEvasion+dodge+Number(slug(m)==='larry_jr' && m.hp<=2)
      +2*Number(slug(m)==='mask_of_infamy' && m.hp===1)+(m.extraEvasion||0)
      +game.activeMonsters.filter(t=>t!==m && ['delirium','stoney'].includes(slug(t))).length-(m.dodgePenalty||0))) : 0;
  }
}

function itemKind(card) {
  if (!card || !['treasures', 'startingItems'].includes(card.category)) return null;
  if (code(card).startsWith('b2-') && card.category==='treasures') return passiveItems.has(slug(card))?'passive':'active';
  if (card.category === 'startingItems') return ['lazarus_rags','berserk','dark_arts','gimpy','hypercoagulation','soulbond','unstable_dna','book_of_virtues','game_squid','glitch'].includes(slug(card))?'passive':'active';
  const text = cardText(card).toLowerCase().replace(/ё/g, 'е');
  const activeHints = /d6|куб|брось|бросить|активируй|активировать|перезаряди|перезарядить|потрать|бомб|книга|нож|меч|сера|бримстоун|тело|дубин|кост|батар|карта|перо|корона|перчат|пульт|магнит|телефон|машин/i;
  return activeHints.test(`${card.name} ${text}`) ? 'active' : 'passive';
}

function publicCard(card) {
  if (!card) return null;
  return { key:slug(card), kind:card.category==='loot'?lootRule(card).kind:undefined, id: card.id, badges:card.badges, eternal:!!card.eternal, name: card.name, set: card.set, category: card.category, asset: card.asset, itemKind: card.itemKind || itemKind(card), charged: card.charged, counters:card.counters??(slug(card)==='the_dead_cat'?9:0), effectHint: card.category === 'loot' ? lootRule(card).text : card.category === 'monsters' ? monsterRule(card).text : undefined };
}

function publicMonster(monster) {
  if (!monster) return null;
  return { ...publicCard(monster), attackable:monsterCanBeAttacked(monster), maxHp: monster.maxHp, hp: monster.hp, evasion: monster.evasion, attack: monster.attack, reward: monster.reward, souls: monster.souls, treasures: monster.treasures || 0, ruleSource: monster.ruleSource || 'fallback' };
}

function basePlayer(id, name, color) {
  return { id, name, color, character: null, startingItem: null, hand: [], treasures: [], curses: [], coins: 3, souls: 0, hp: 2, maxHp: 2, attack: 1, dead: false, deathPending: false, diedThisTurn: false, characterCharged: false, itemCharged: true, extraLoot: 0, lootPlayed: 0, attackMade: false, purchaseMade: false, connected: true };
}

const startingKeys = {
  blue_baby:'forever_alone', cain:'sleight_of_hand', eve:'the_curse', isaac:'the_d6',
  judas:'book_of_belial', lazarus:'lazarus_rags', lilith:'incubus', maggy:'yum_heart',
  samson:'blood_lust', the_forgotten:'the_bone', azazel:'lord_of_the_pit', apollyon:'void',
  the_lost:'holy_mantle', the_keeper:'wooden_nickel', bum_bo:'bag_o_trash', guppy:'infestation',
  dark_judas:'dark_arts', whore_of_babylony:'gimpy', flash_isaac:'classic_roller',
  the_hoarder:'bag_of_crafting', the_dauntless:'hypercoagulation', the_harlot:'gello',
  bethany:'book_of_virtues', the_baleful:'soulbond', the_soiled:'ibs', the_savage:'berserk',
  jacob_and_esau:'sibling_rivalry', the_benighted:'hemoptysis', the_capricious:'glitch',
  the_deceiver:'ceremonial_blade', the_empty:'abyss', the_curdled:'sumptorium',
  the_fettered:'dead_weight', the_miser:'keepers_bargain', the_broken:'spindown_dice',
  the_zealot:'lemegeton', gish:'ball_of_tar-updated', stacy:'unstable_dna',
  clubby_the_seal:'club', bumbo_the_stout:'bag_o_holed', florian:'game_squid'
};
const characterKey = card => slug(card).replace(/^eden_\d+$/, 'eden');
function characterStats(character) {
  const fragile = ['the_lost','the_baleful'].includes(characterKey(character));
  return { maxHp: fragile ? 1 : 2, attack: 1, ruleSource: 'character' };
}

function setupGame(room) {
  const sets = room.expansions;
  const items = new Map(cardsForSets(sets,'startingItems').map(card=>[slug(card),card]));
  // Alternate art shares a character slot. Require its companion item in the selected sets.
  const pool = new Map();
  for (const card of shuffle(cardsForSets(sets,'characters'))) {
    const key = characterKey(card);
    if (items.has(startingKeys[key]) || key==='eden' || key==='level_one_Isaac') pool.set(key,card);
  }
  const characters = shuffle([...pool.values()]);
  const loot = shuffle(cardsForSets(sets, 'loot'));
  const treasures = shuffle(cardsForSets(sets, 'treasures'));
  const monsters = shuffle(cardsForSets(sets, 'monsters'));
  const roomsDeck = shuffle(cardsForSets(sets, 'rooms'));
  room.game = {
    bonusSouls:room.bonusEnabled?shuffle(cardsForSets(sets,'souls')).slice(0,3).map(t=>({...t,counters:0})):[],
    phase: 'starting',
    turn: 1,
    activePlayerIndex: 0,
    lootDeck: loot,
    treasureDeck: treasures,
    monsterDeck: monsters,
    roomDeck: roomsDeck,
    lootDiscard: [],
    treasureDiscard: [],
    monsterDiscard: [],
    roomDiscard: [],
    shop: [treasures.shift(), treasures.shift()].filter(Boolean).map((card) => ({ ...card, itemKind: itemKind(card), charged: true })),
    shopSlots: 2,
    monsterSlots: 2,
    activeMonsters: [],
    itemRooms: [], marked:{},
    activeRoom: roomsDeck.shift() || null,
    lastRoll: null,
    combat: null,
    monsterKilledThisTurn: false,
    stack: [],
    priorityPlayerIndex: 0,
    passedPlayers: [],
    endTurnRequested: false,
    winner: null,
    log: [],
    startedAt: Date.now()
  };

  room.players.forEach((player, index) => {
    const character = characters[index % Math.max(characters.length, 1)];
    player.character = character || null;
    const key = characterKey(character);
    const startingItem = items.get(startingKeys[key]);
    player.startingItem = startingItem ? { ...startingItem, itemKind:itemKind(startingItem), charged:true, eternal:true } : null;
    player.hand = loot.splice(0, key==='level_one_Isaac' ? 5 : 3);
    player.treasures = player.startingItem ? [player.startingItem] : [];
    player.coins = 3;
    player.souls = 0;
    const stats = characterStats(character);
    player.hp = stats.maxHp;
    player.maxHp = stats.maxHp;
    player.attack = stats.attack;
    player.baseAttack = stats.attack;
    player.powerBonus=player.hpBonus=0;
    player.dead = false;
    player.deathPending = false;
    player.diedThisTurn = false;
    player.characterCharged = true;
    player.itemCharged = true;
    player.damageProtection = 0;
    player.attacksMade = 0;
    player.extraAttacks = 0;
    player.extraLoot = 0;
    player.lootPlayed = 0;
    player.attackMade = false;
    player.purchaseMade = false;
  });
  // Opening slots contain monsters only. Shuffle set-aside events back into the deck.
  for (let i=0; i<room.game.monsterSlots; i++) {
    const index = monsters.findIndex(card => !isMonsterEvent(card));
    if (index < 0) break;
    const [card] = monsters.splice(index,1);
    room.game.activeMonsters.push({...card,...cardStats(card)});
  }
  room.game.monsterDeck = shuffle(monsters);
  refill(room);
  const eden=room.players.find(p=>characterKey(p.character)==='eden');
  if(eden) openChoice(room,eden,'eden',treasures.splice(0,3));
  else beginTurn(room);
  room.game.log.unshift({ id: safeId('log-'), tone: 'system', text: `Игра началась. Ход игрока ${room.players[0]?.name || ''}.` });
}

function refill(room) {
  const game = room.game;
  if(game.winner) return;
  while (game.shop.length < game.shopSlots) {
    const card = drawTreasureCard(room);
    if (!card) break;
    if (card) game.shop.push({ ...card, itemKind: itemKind(card), charged: true });
  }
  while (!game.winner && !game.choice && game.activeMonsters.length < game.monsterSlots) {
    const card = drawMonsterCard(room);
    if (card) game.activeMonsters.push(card);
    else break;
  }
}

const cursed=(p,key)=>p.curses.some(c=>slug(c).toLowerCase()==='curse_of_'+key);
const handLimit=p=>cursed(p,'tiny_hands')?2:10;
function requireDeckAttack(room,n=1) {
  const g=room.game;
  g.deckAttacks=(g.deckAttacks||0)+n;
  activePlayer(room).extraAttacks+=n;
}
function eventDiscard(room,player,count) {
  if(!player.hand.length || has(player,'rib_of_greed')) return;
  if(player.hand.length<=count) room.game.lootDiscard.push(...player.hand.splice(0));
  else openChoice(room,player,'eventDiscard',[...player.hand],count);
}
function resolveMonsterEvent(room, card, copy=false) {
  const game = room.game;
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, '');
  const key = code(card).replace(/^aa-/,'b2-');
  const current = activePlayer(room);
  const discard=()=>{if(!copy) game.monsterDiscard.push(card);};
  if(key==='b2-i_can_see_forever') {
    discard();
    openChoice(room,current,'order',game.lootDeck.slice(0,6),'lootDeck');
    if(game.choice) game.choice.drawAfter=true;
    else drawLoot(room,current,1);
    return;
  }
  if(key==='b2-we_need_to_go_deeper') {
    current.extraAttacks++;
    discard();
    return openChoice(room,current,'deeper',game.monsterDiscard.filter(c=>!isMonsterEvent(c)));
  }
  if(key==='b2-devil_deal') {
    discard();
    return openChoice(room,current,'deal',[card,card,card]);
  }
  if(key==='b2-ambush') {
    requireDeckAttack(room,2);
    discard();
    addLog(room,'Засада · нужно дважды атаковать колоду монстров.');
    return;
  }
  const roll = () => game.lastRoll = 1 + Math.floor(Math.random()*6);
  const gain=()=>grantTreasure(room,current);
  const k=slug(card);
  if(['angel_room','spiked_chest','holy_chest','trap_door','i_am_error'].includes(k)) {
    const n=roll();
    addLog(room,'«'+card.name+'» · бросок '+n);
    if(k==='holy_chest' && n===6) return gainSoul(room,current);
    discard();
    if(k==='angel_room') {
      if(n>=4) drawLoot(room,current,2);
      else {gain();if(n===1) gain();}
    }
    if(k==='spiked_chest') {
      applyPlayerDamage(room,current,1);
      if(n>=5) gain();
      else if(n>=3) drawLoot(room,current,1);
    }
    if(k==='holy_chest') {
      if(n<=2) {current.damageProtection=(current.damageProtection||0)+2;current.extraAttacks++;}
      else grantCoins(current,5);
    }
    if(k==='trap_door') {
      if(n<=3) {current.extraAttacks++;openChoice(room,current,'order',game.monsterDeck.slice(0,3),'monsterDeck');}
      else applyPlayerDamage(room,current,1);
    }
    if(k==='i_am_error') {
      if(n<=2) requireDeckAttack(room);
      else if(n<=4) drawLoot(room,current,3);
      else gain();
    }
    return;
  }
  if(k==='lust_for_blood') {
    discard();
    return pickTarget(room,current,k,room.players.filter(p=>p!==current && !p.dead && !p.deathPending));
  }
  if(k==='greed_event') {
    discard();
    const max=Math.max(...room.players.map(p=>p.coins));
    const leaders=room.players.filter(p=>p.coins===max);
    if(leaders.length===1) leaders[0].coins=0;
    else pickTarget(room,current,k,leaders);
    return;
  }
  if(k==='wrath_of_the_lamb'||k==='police_lineup') {
    discard();
    const others=room.players.filter(p=>p!==current);
    if(k==='wrath_of_the_lamb') return pickTarget(room,current,'wrathVote',others,{votes:[]});
    if(others.length) return pickTarget(room,others[0],'policePick',others);
    return;
  }
  if(k==='patch_notes') {
    discard();
    shuffle(room.players).slice(0,3).forEach((p,i)=>afterChoice(room,()=>openChoice(room,p,'patch',
      p.treasures.filter(t=>!t.eternal),['heart','sword','die'][i])));
    return;
  }
  if(k.includes('resting_place')) {
    if(game.restingTurn===game.turn) {gainSoul(room,current);return;}
    game.restingTurn=game.turn;
    if(!copy) game.monsterDeck.unshift(card);
    return openChoice(room,current,'keeper',game.monsterDeck.slice(0,3));
  }
  if(k==='boss_rush') {
    const bosses=[];
    while(game.monsterDeck.length && bosses.length<2) {
      const m=game.monsterDeck.shift();
      if(!isMonsterEvent(m) && monsterData[code(m)].souls>0) bosses.push({...m,...cardStats(m)});
      else game.monsterDiscard.push(m);
    }
    discard();
    bosses.forEach((m,i)=>{
      if(game.activeMonsters[i]) m.covered=game.activeMonsters[i];
      game.activeMonsters[i]=m;
    });
    return openChoice(room,current,'bossRush',bosses.filter(monsterCanBeAttacked));
  }
  if(k==='corrupted_data') {
    discard();
    const before=room.players.map(p=>({hand:p.hand,character:p.character,items:p.treasures.filter(t=>t.eternal),start:p.startingItem}));
    room.players.forEach((p,i)=>{
      p.hand=before[(i+before.length-1)%before.length].hand;
      const right=before[(i+1)%before.length];
      p.character=right.character;p.startingItem=right.start;
      p.treasures=p.treasures.filter(t=>!t.eternal).concat(right.items);
      p.characterCharged=true;
      for(const item of right.items) item.charged=true;
    });
    return;
  }
  if(k==='head_trauma') {discard();return eventDiscard(room,current,2);}
  if(k==='troll_bombs') {discard();applyPlayerDamage(room,current,key==='r-troll_bombs'?1:2);return;}
  if(k==='pitfall') {discard();cancelAndEnd(room);return;}
  if(k==='overflow') {
    for(const p of room.players) {
      const n=roll();
      if(n<=2) p.skipTurns=(p.skipTurns||0)+1;
      addLog(room,p.name+' · бросок '+n+(n<=2?' · пропуск следующего хода':''));
    }
    return discard();
  }
  if(k==='mothers_shadow') {
    const size=p=>p.treasures.length;
    const max=Math.max(...room.players.map(size));
    for(const p of room.players) if(size(p)===max) queueDeath(room,p,p.hp);
    if(!copy) game.monsterDeck.splice(6,0,card);
    return;
  }
  if(k==='dressing_table') {
    discard();
    return openChoice(room,current,'dress',current.treasures.filter(t=>!t.eternal));
  }
  if(['double_treasure','betrayal','golden_troll_bomb','tnt_barrel'].includes(k)) {
    if(k!=='golden_troll_bomb') discard();
    else if(!copy) game.monsterDeck.splice(4,0,card);
    const targets=room.players.filter(p=>p!==current || k==='golden_troll_bomb'||k==='tnt_barrel');
    if(k==='tnt_barrel') targets.push(...game.activeMonsters);
    return openChoice(room,current,'eventTarget',targets.map(t=>t.character||t),{targets,k});
  }
  if(k==='tv_static'||k==='game_crash') {
    discard();
    if(k==='tv_static') {game.monsterSlots++;current.extraAttacks++;}
    for(const m of game.activeMonsters.splice(0)) for(let t=m;t;t=t.covered) {
      if(t.ambushCard) game.lootDiscard.push(t.ambushCard);
      else game.monsterDiscard.push(originalCard(t));
    }
    game.combat=null;
    if(k==='game_crash') {
      if(game.activeRoom) {game.roomDiscard.push(game.activeRoom);game.activeRoom=drawRoomCard(room);}
      for(const p of room.players) for(const t of [...p.treasures]) if(!t.eternal) consumeItem(room,p,t);
    }
    return;
  }
  if (['b2-chest','b2-chest-2','b2-dark_chest','b2-dark_chest-2','b2-gold_chest','b2-gold_chest-2','b2-cursed_chest','b2-secret_room'].includes(key)) {
    const die = roll();
    const tier = Math.ceil(die/2);
    if (key === 'b2-chest') grantCoins(current,[1,3,6][tier-1]);
    if (key === 'b2-chest-2') drawLoot(room,current,tier);
    if (key.includes('dark_chest')) {
      if (tier===3) applyPlayerDamage(room,current,2);
      else if ((tier===1) === key.endsWith('-2')) grantCoins(current,tier===1 ? 1 : 3);
      else drawLoot(room,current,tier);
    }
    if (key.includes('gold_chest')) {
      if (tier===1) gain();
      else if (key.endsWith('-2')) grantCoins(current,tier===2 ? 5 : 7);
      else drawLoot(room,current,tier-1);
    }
    if (key==='b2-cursed_chest') {
      if (die<6) applyPlayerDamage(room,current,die<=3 ? 1 : 2);
      else gain();
    }
    if (key==='b2-secret_room') {
      if (die===1) applyPlayerDamage(room,current,3);
      else if (die<=3) eventDiscard(room,current,2);
      else if (die<=5) grantCoins(current,7);
      else gain();
    }
    addLog(room, `«${card.name}» · бросок ${die}`);
    if(!copy) game.monsterDiscard.push(card);
    return;
  }
  if (['b2-mega_troll_bomb','b2-shop_upgrade','b2-xl_fLoor'].includes(key)) {
    if (key==='b2-mega_troll_bomb') for (const p of room.players) applyPlayerDamage(room,p,2);
    if (key==='b2-shop_upgrade') game.shopSlots+=2;
    if (key==='b2-xl_fLoor') game.monsterSlots++;
    if (!key.includes('troll')) current.extraAttacks++;
    addLog(room, `Событие «${card.name}»`);
    if(!copy) game.monsterDiscard.push(card);
    return;
  }
  if (slug(card).startsWith('curse_of_') || name.startsWith('проклятие')) {
    const player = activePlayer(room);
    if(copy) return;
    if(room.players.length>1) return openChoice(room,current,'curse',room.players.map(()=>card));
    player.curses.push(card);
    addLog(room, `Проклятие «${card.name}» получает ${player.name}.`, 'bad');
    return;
  }
  // The catalog test enumerates every event enabled by the deck builder.
  discard();
  addLog(room,'Неизвестное событие «'+card.name+'».','bad');
}

function drawMonsterCard(room, attack = false) {
  const game = room.game;
  const budget = game.monsterDeck.length + game.monsterDiscard.length;
  for (let i=0; i<budget; i++) {
    if (!game.monsterDeck.length) game.monsterDeck = shuffle(game.monsterDiscard.splice(0));
    const card = game.monsterDeck.shift();
    if (!card) break;
    if (!isMonsterEvent(card)) return {...card, ...cardStats(card)};
    resolveMonsterEvent(room,card);
    // Events can fill the vacant slots directly, including both bosses in Boss Rush.
    if (attack || game.choice || game.winner || game.activeMonsters.length>=game.monsterSlots) break;
  }
  return null;
}

function drawTreasureCard(room) {
  const game = room.game;
  if (!game.treasureDeck.length && game.treasureDiscard.length) game.treasureDeck = shuffle(game.treasureDiscard.splice(0));
  return game.treasureDeck.shift() || null;
}

function drawRoomCard(room) {
  const game = room.game;
  if (!game.roomDeck.length && game.roomDiscard.length) game.roomDeck = shuffle(game.roomDiscard.splice(0));
  return game.roomDeck.shift() || null;
}

function monsterAttackDamage(monster, roll) {
  const name = String(monster?.name || '').toLowerCase().replace(/ё/g, 'е');
  const bonus = monsterRule(monster).kind === 'horf' && roll === 2 ? 1 : 0;
  if ((name === 'мама!' || name === 'мама') && roll === 1) return monster.attack * 2;
  if (code(monster)==='b2-leaper' && roll===1) return monster.attack+1;
  if (code(monster)==='b2-chub' && roll===1) return monster.attack+2;
  return monster.attack + bonus;
}

function monsterCanBeAttacked(monster) {
  if (monster.evasion === 0) return false;
  const text = cardText(monster).toLowerCase().replace(/ё/g, 'е');
  return !/не может быть атакован|не может быть атаковано|нельзя атаковать/.test(text);
}

function enqueueRecharge(room,p) {
  afterChoice(room,()=>openChoice(room,p,'recharge',room.players.flatMap(owner=>owner.treasures.filter(t=>t.charged===false && t.itemKind==='active'))));
}
function applyPlayerDamage(room, player, amount, reason = 'получает урон',combat=false) {
  if(player && !combat && has(player,'callus')) return 0;
  if (!player || amount <= 0 || player.dead || player.deathPending || room.game.winner) return 0;
  if(has(player,'daddy_haunt')) amount++;
  if (has(player,'dry_baby')) amount=Math.min(1,amount);
  if (has(player,'guppys_hairball') && die()===6) amount--;
  const cat=player.treasures.find(t=>slug(t)==='the_dead_cat');
  if(cat && (cat.counters??9)>=amount) {cat.counters=(cat.counters??9)-amount;return 0;}
  if(player.reflectTo && amount>0) {
    const victim=room.players.find(p=>p.id===player.reflectTo);
    player.reflectTo=null;
    amount--;
    if(victim) applyPlayerDamage(room,victim,1);
  }
  const blocked = Math.min(player.damageProtection || 0, amount);
  if (blocked) player.damageProtection -= blocked;
  const damage = amount - blocked;
  const previousHp = player.hp;
  player.hp = Math.max(0, player.hp - damage);
  if (blocked) addLog(room, `${player.name} предотвращает ${blocked} урона эффектом защиты.`, 'good');
  if(damage && !player.damagedThisTurn && has(player,'the_habit')) enqueueRecharge(room,player);
  if(damage) player.damagedThisTurn=true;
  if(damage && has(player,'curse_of_the_tower')) afterChoice(room,()=>{
    if(die()<=3) {
      for(const p of room.players) if(p!==player) applyPlayerDamage(room,p,1);
    } else pickTarget(room,player,'towerMonster',[...room.game.activeMonsters]);
  });
  if(damage) for(const item of player.treasures) if(['the_poop','sumptorium'].includes(slug(item))) item.counters=(item.counters||0)+1;
  const cambion=player.treasures.find(t=>slug(t)==='cambion_conception');
  if(damage && cambion) {
    cambion.counters=(cambion.counters||0)+damage;
    while(cambion.counters>=6) {cambion.counters-=6;grantTreasure(room,player);}
  }
  if (damage && has(player,'fanny_pack')) drawLoot(room,player,1);
  if (damage && has(player,'swallowed_penny')) grantCoins(player,1);
  if (damage && slug(player.startingItem)==='forever_alone') player.startingItem.charged=true;
  if (damage) addLog(room, `${player.name} ${reason}: −${damage} HP.`, 'bad');
  if (player.hp<=0) queueDeath(room,player,previousHp);
  return damage;
}

// An instruction to kill does not deal damage or consume damage prevention.
function queueDeath(room,player,previousHp) {
  if(player.dead || player.deathPending || player.diedThisTurn) return;
  player.hp=0;
  player.deathPending=true;
  player.pendingDeathHp=previousHp;
  putOnStack(room,{kind:'playerDeath',playerId:player.id,sourceName:player.name,previousHp});
  addLog(room,`Смерть игрока ${player.name} помещена в стек.`,'bad');
}

function neighbour(room,delta) {
  const count=room.players.length;
  return count>1?room.players[(room.game.activePlayerIndex+delta+count)%count]:null;
}
function increaseAttack(monster) {
  monster.attack++;
  monster.bonusAttack=(monster.bonusAttack||0)+1;
}
function damageMonster(room, monster, amount, sourceName = 'эффект', combatRoll=null) {
  if (!monster || amount <= 0) return;
  const key=slug(monster);
  if(key==='the_duke_of_flies' && die()===1) {
    addLog(room,'«'+monster.name+'» предотвращает урон.');
    return;
  }
  const blocked=Math.min(amount,monster.damageProtection||0);
  monster.damageProtection=(monster.damageProtection||0)-blocked;
  amount-=blocked;
  if(!amount) return;
  monster.hp = Math.max(0, monster.hp - amount);
  monster.hitsTaken=(monster.hitsTaken||0)+1;
  if(['war','dark_one'].includes(key)) increaseAttack(monster);
  if(key==='the_haunt' && monster.hitsTaken%2===0) monster.extraEvasion=(monster.extraEvasion||0)+1;
  if(key==='dople'||key==='evil_twin') applyPlayerDamage(room,neighbour(room,key==='dople'?-1:1),amount);
  if(combatRoll!==null && key==='lust') applyPlayerDamage(room,activePlayer(room),1);
  if(combatRoll===6 && key==='gluttony') applyPlayerDamage(room,neighbour(room,1),1);
  addLog(room, `${sourceName} наносит «${monster.name}» ${amount} урона.`, 'good');
  if (monster.hp <= 0) resolveMonsterDeath(room, monster,combatRoll);
}

const originals=new Map(allCards.map(card=>[card.id,card]));
const originalCard=card=>originals.get(card.id)||card;
function gainSoul(room,p,amount=1) {
  if(!amount) return;
  if(cursed(p,'the_souless') && room.players.length>1) {
    afterChoice(room,()=>pickTarget(room,p,'soulRecipient',room.players.filter(t=>t!==p),{amount}));
    return;
  }
  awardSoul(room,p,amount);
}
function finishGame(room,winner) {
  const g=room.game;
  g.winner??=winner;
  g.combat=g.choice=g.pendingAmbush=null;
  g.decisions=[];
  g.endTurnRequested=false;
  clearStack(room);
}
function awardSoul(room,p,amount) {
  if(room.game.winner) return;
  p.souls+=amount;
  if(p.souls>=4) finishGame(room,p);
}
function consumeItem(room,p,t) {
  if(!t || t.eternal || p.protectedItems || !p.treasures.includes(t)) return false;
  destroyItem(room,p,t);
  return !p.treasures.includes(t);
}
function replaceItem(room,t) {
  const owner=room.players.find(p=>p.treasures.includes(t));
  if(owner && consumeItem(room,owner,t)) grantTreasure(room,owner);
  const i=room.game.shop.indexOf(t);
  if(i>=0) {
    discardItem(room.game,room.game.shop.splice(i,1)[0]);
    refill(room);
  }
}
function stopCombat(game) {
  game.combat=null;
  game.stack=game.stack.filter(e=>!['attackDeclaration','attackRoll','combatDamage','playerDamage'].includes(e.kind));
}
function resolveAbility(room,player,item,target) {
  const game=room.game;
  const other=room.players.find(p=>p.id===target.playerId);
  const monster=game.activeMonsters.find(m=>m.id===target.monsterId);
  const discard=()=>openChoice(room,player,'discardOne',[...player.hand]);
  switch(target.mode) {
    case 'classic': {
      const e=game.stack.find(t=>t.id===target.effectId);
      if(!e) break;
      const roller=room.players.find(p=>p.id===e.playerId);
      const rolls=[die(),die()];
      addLog(room,roller.name+' бросает два кубика · '+rolls.join(' и '));
      pickTarget(room,roller,'classicJudge',room.players.filter(p=>p!==roller),{rolls,effectId:e.id});
      break;
    }
    case 'threeCoins': grantCoins(player,3);break;
    case 'interrupt': {
      const e=game.stack.find(t=>t.id===target.effectId);
      if(e?.kind==='loot' && !e.copy) game.lootDiscard.push(e.card);
      game.stack=game.stack.filter(t=>t!==e);
      break;
    }
    case 'stopOwn':
      if(game.combat?.playerId===player.id && game.combat.targetId===target.monsterId) stopCombat(game);
      break;
    case 'gello': {
      if(!monster || game.combat?.targetId!==monster.id) break;
      const amount=monster.maxHp-monster.hp;
      monster.hp=monster.maxHp;
      const victim=game.activeMonsters.find(m=>m.id===target.otherMonsterId);
      if(amount>0 && victim) damageMonster(room,victim,amount,item.name);
      if(player!==activePlayer(room)) {stopCombat(game);activePlayer(room).extraAttacks++;}
      break;
    }
    case 'bargain':
      for(const p of room.players) if(p!==player) afterChoice(room,()=>openChoice(room,p,'bargain',[item,item],player));
      break;
    case 'borrow':
      grantTreasure(room,player);
      (player.borrowed??=[]).push(item);
      break;
    case 'donate': {
      const t=player.treasures.find(c=>c.id===target.itemId && !c.eternal);
      if(other && t && !player.protectedItems) {
        other.treasures.push(player.treasures.splice(player.treasures.indexOf(t),1)[0]);
        grantCoins(player,8);
      }
      break;
    }
    case 'randomLoot':
      if(other?.hand.length) player.hand.push(other.hand.splice(Math.floor(Math.random()*other.hand.length),1)[0]);
      break;
    case 'askLoot': if(other) openChoice(room,other,'giveLoot',[...other.hand],player.id);break;
    case 'doubleDraw': if(other) other.doubleDraw=true;break;
    case 'rotate': {
      const hands=room.players.map(p=>p.hand);
      room.players.forEach((p,i)=>{p.hand=hands[(i+hands.length-1)%hands.length];});
      break;
    }
    case 'shovel': {
      const i=game.monsterDiscard.findIndex(m=>m.id===target.itemId && !isMonsterEvent(m));
      if(i>=0) game.monsterDeck.unshift(game.monsterDiscard.splice(i,1)[0]);
      break;
    }
    case 'mill':
      for(const d of ['loot','treasure','monster','room']) if(game[d+'Deck'].length)
        game[d+'Discard'].push(game[d+'Deck'].shift());
      break;
    case 'compost': game.compost=true;break;
    case 'scry': openChoice(room,player,'scry',game[target.deck+'Deck'].slice(0,1),target.deck+'Deck');break;
    case 'stealSoul':
      if(other?.souls && consumeItem(room,player,item)) {other.souls--;gainSoul(room,player);}
      break;
    case 'unlimited': if(consumeItem(room,player,item)) player.unlimitedLoot=true;break;
    case 'pandora': {
      if(!consumeItem(room,player,item)) break;
      const n=game.lastRoll=die();
      if(n===6) {
        const i=game.treasureDiscard.indexOf(item);
        if(i>=0) game.treasureDiscard.splice(i,1);
        gainSoul(room,player);
      } else if(n===3) for(const p of room.players) drawLoot(room,p,2);
      else if(n===4) drawLoot(room,player,3);
      else grantCoins(player,n===1?1:n===2?6:9);
      break;
    }
    case 'flushShop':
      game.treasureDeck.push(...game.shop.splice(0).map(originalCard));
      refill(room);break;
    case 'flushMonsters':
      for(const m of [...game.activeMonsters]) if(m.id!==game.combat?.targetId) {
        const i=game.activeMonsters.indexOf(m);
        if(m.covered) game.activeMonsters[i]=m.covered;
        else game.activeMonsters.splice(i,1);
        if(m.copied) activePlayer(room).hand.push(m.ambushCard);
        else if(m.ambushCard) game.lootDeck.push(m.ambushCard);
        else game.monsterDeck.push(originalCard(m));
      }
      refill(room);break;
    case 'slay':
      if(slug(item)==='chaos_card' && !consumeItem(room,player,item)) break;
      if(other) queueDeath(room,other,other.hp);
      if(monster) resolveMonsterDeath(room,monster);
      break;
    case 'protectTwo': if(other) other.damageProtection+=2;break;
    case 'reflect': player.reflectTo=target.playerId;break;
    case 'force': if(monster && monsterCanBeAttacked(monster)) game.forcedMonster=monster.id;break;
    case 'predict': player.prediction=target.prediction;break;
    case 'duplicate': player.duplicateLoot=true;break;
    case 'vote': {
      const cards=roomCandidates(room);
      if(cards.length) openChoice(room,activePlayer(room),'vote',[...cards],{votes:[],cards});
      break;
    }
    case 'rerollAll':
      if(other && consumeItem(room,player,item)) for(const t of [...other.treasures]) replaceItem(room,t);
      break;
    case 'reroll': case 'glass': case 'spin': case 'breakItem': case 'decoy':
    case 'permanentCopy': case 'temporaryCopy': {
      const victim=roomCandidates(room).find(t=>t.id===target.itemId);
      if(!victim) break;
      const owner=room.players.find(p=>p.treasures.includes(victim));
      if(target.mode==='decoy') {
        if(owner && player.treasures.includes(item) && !item.eternal) {
          owner.treasures[owner.treasures.indexOf(victim)]=item;
          player.treasures[player.treasures.indexOf(item)]=victim;
        }
        break;
      }
      if(target.mode==='permanentCopy' || target.mode==='temporaryCopy') {
        const revert=target.mode==='temporaryCopy'?{...item}:null;
        Object.assign(item,{ocrKey:victim.ocrKey,name:victim.name,asset:victim.asset,itemKind:victim.itemKind,revert});
        break;
      }
      if(target.mode==='breakItem' && !consumeItem(room,player,item)) break;
      if(target.mode==='reroll') replaceItem(room,victim);
      else {
        if(owner) destroyItem(room,owner,victim);
        else {discardItem(game,game.shop.splice(game.shop.indexOf(victim),1)[0]);refill(room);}
        if(target.mode==='spin' && owner) openChoice(room,owner,'shopGift',[...game.shop]);
        if(target.mode==='glass') {
          if((game.lastRoll=die())===6) item.charged=true;
          else if(consumeItem(room,player,item)) drawLoot(room,player,2);
        }
      }
      break;
    }
    case 'charge': item.counters=(item.counters||0)+1;break;
    case 'boost': changeRoll(room,{...target,value:1},'book_of_belial');break;
    case 'hit':
      if(other) applyPlayerDamage(room,other,1);
      if(monster) damageMonster(room,monster,1,item.name);
      break;
    case 'soul':
      if(!player.treasures.includes(item)) return;
      player.treasures.splice(player.treasures.indexOf(item),1);
      if(player.startingItem===item) player.startingItem=null;
      gainSoul(room,player);
      break;
    case 'guard':
      if(monster && monster.attack>0) {monster.attack--;monster.bonusAttack=(monster.bonusAttack||0)-1;}
      break;
    case 'dodge': if(monster) monster.dodgePenalty=(monster.dodgePenalty||0)+1;break;
    case 'drawReturn':
      drawLoot(room,player,1);
      openChoice(room,player,'returnTop',[...player.hand]);
      break;
    case 'swap':
      if(other) openChoice(room,player,'swapFrom',[...other.hand],other.id);
      break;
    case 'stealCoin':
      if(other?.coins>0) {other.coins--;player.coins++;}
      break;
    case 'peek': openChoice(room,player,'peek',game[target.deck+'Deck'].slice(0,1));break;
    case 'restore': {
      const card=game[target.deck+'Discard'].pop();
      if(card) game[target.deck+'Deck'].unshift(card);
      break;
    }
    case 'nickel':
      game.lastRoll=die();
      if(other) grantCoins(other,game.lastRoll);
      break;
    case 'infest': drawLoot(room,player,2);discard();break;
    case 'extra': player.extraLoot++;break;
    case 'draw': case 'recycle': drawLoot(room,player,1);break;
    case 'treasure': grantTreasure(room,player);break;
    case 'redraw': {
      const count=player.hand.length;
      game.lootDiscard.push(...player.hand.splice(0));
      drawLoot(room,player,count);
      break;
    }
    case 'removeMonster':
      if(monster && game.combat?.targetId!==monster.id) {
        const i=game.activeMonsters.indexOf(monster);
        if(monster.covered) game.activeMonsters[i]=monster.covered;
        else game.activeMonsters.splice(i,1);
        if(monster.copied) activePlayer(room).hand.push(monster.ambushCard);
        else if(monster.ambushCard) game.lootDiscard.push(monster.ambushCard);
        else game.monsterDiscard.push(allCards.find(c=>c.id===monster.id));
        refill(room);
      }
      break;
    case 'removeShop': {
      const i=game.shop.findIndex(t=>t.id===target.itemId);
      if(i>=0) {discardItem(game,game.shop.splice(i,1)[0]);refill(room);}
      break;
    }
    case 'cancelAttack':
      if(game.combat || game.stack.some(e=>e.kind==='attackDeclaration')) {
        stopCombat(game);
        activePlayer(room).extraAttacks++;
      }
      break;
    case 'sacrifice': {
      const t=player.treasures.find(c=>c.id===target.itemId && !c.eternal);
      if(t && !player.protectedItems) {
        destroyItem(room,player,t);
        if(!player.treasures.includes(t)) item.counters=(item.counters||0)+1;
      }
      break;
    }
    case 'smelt': grantCoins(player,3);break;
    case 'slot':
      game.lastRoll=die();
      if(game.lastRoll<=2) drawLoot(room,player,1);
      else if(game.lastRoll<=4) grantCoins(player,4);
      break;
    case 'shield': player.damageProtection++;break;
    case 'recharge': {
      const t=room.players.flatMap(p=>p.treasures).find(c=>c.id===target.itemId);
      if(t) t.charged=true;
      break;
    }
    case 'mimic': {
      const source=room.players.flatMap(p=>p.treasures).concat(game.shop).find(t=>t.id===target.sourceId);
      if(source && !source.eternal && slug(source)!=='placebo') {
        // Self-references belong to the item that copied the ability.
        if(target.bound.mode) resolveAbility(room,player,item,target.bound);
        else resolveItemEffect(room,player,source,target.bound);
      }
      break;
    }
    case 'stealItem': {
      const t=other?.treasures.find(c=>c.id===target.itemId && !c.eternal);
      if(t && !other.protectedItems) player.treasures.push(other.treasures.splice(other.treasures.indexOf(t),1)[0]);
      break;
    }
  }
  addLog(room,`${player.name} применяет «${item.name}».`);
}

function resolveItemEffect(room, player, item, target = null) {
  const game = room.game;
  const key=slug(item);
  if(target?.mode) return resolveAbility(room,player,item,target);
  if(key==='holy_mantle') { selectedPlayer(room,player,target).preventDeath=true; return; }
  if(key==='no') {
    game.stack=game.stack.filter(e=>e.id!==target.effectId);
    return;
  }
  if(key==='godhead') return changeRoll(room,target,'setRoll');
  if(['mini_mush','spoon_bender','lucky_foot'].includes(key)) {
    const value=key==='spoon_bender'?1:target.value;
    return changeRoll(room,{...target,value},'book_of_belial');
  }
  if(key==='jawbone') {
    const victim=selectedPlayer(room,player,target);
    const amount=Math.min(victim.coins,itemAmount(game,item));
    victim.coins-=amount;
    player.coins+=amount;
    return;
  }
  if(key==='mr_boom') {
    const m=selectedMonster(game,target);
    if(m) damageMonster(room,m,itemAmount(game,item),item.name);
    return;
  }
  if(key==='razor_blade') return applyPlayerDamage(room,selectedPlayer(room,player,target),itemAmount(game,item));
  if(key==='sack_of_pennies') return grantCoins(player,itemAmount(game,item));
  if(key==='moms_bra') {
    const chosen=key==='moms_bra' && target.monsterId ? selectedMonster(game,target) : selectedPlayer(room,player,target);
    if(chosen) chosen.damageProtection=(chosen.damageProtection||0)+itemAmount(game,item);
    return;
  }
  if(key==='book_of_sin' || key==='mystery_sack' || key==='the_d100') {
    const roll=game.lastRoll=die();
    if(key==='the_d100') {
      if(roll===1) drawLoot(room,player,1);
      if(roll===2) drawLoot(room,player,2);
      if(roll===3 || roll===4) grantCoins(player,roll);
      if(roll===5) addHealth(player,1);
      if(roll===6) player.attack++;
    } else if(key==='book_of_sin') {
      if(roll<=2) grantCoins(player,1);
      else if(roll<=4) drawLoot(room,player,1);
      else addHealth(player,1);
    } else {
      if(roll<=2) drawLoot(room,player,1);
      else if(roll<=4) grantCoins(player,4);

    }
    addLog(room,`«${item.name}» · бросок ${roll}`);
    return;
  }
  if (key==='the_d6' || key==='book_of_belial') return changeRoll(room,target,key);
  if (key==='sleight_of_hand') return openChoice(room,player,'order',game.lootDeck.slice(0,5),'lootDeck');
  if (key==='blood_lust' || key==='yum_heart') {
    const chosen=target?.monsterId ? selectedMonster(game,target) : selectedPlayer(room,player,target);
    if (!chosen) return;
    if (key==='blood_lust') { chosen.attack++; chosen.bonusAttack=(chosen.bonusAttack||0)+1; }
    else chosen.damageProtection=(chosen.damageProtection||0)+1;
    return;
  }
  // Copied abilities don't pay a second activation cost.
  const copied=abilities(room,player,item,key);
  if(copied) {
    const move=copied.find(m=>m.cost.tap && !m.cost.discard);
    if(move) return resolveAbility(room,player,item,{...move.target,mode:move.mode});
    return;
  }
  const name = String(item?.name || '').toLowerCase().replace(/ё/g, '');
  const text = cardText(item).toLowerCase().replace(/ё/g, '');
  if (name.includes('батаре') || text.includes('перезаряди')) {
    player.characterCharged = true;
    const active = player.treasures.find((card) => card.id !== item.id && (card.itemKind || itemKind(card)) === 'active');
    if (active) active.charged = true;
    addLog(room, `${player.name} перезаряжает предметы картой «${item.name}».`, 'good');
  } else if (name === 'd6' || name.includes('кубик') || text.includes('переброс')) {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    addLog(room, `${player.name} активирует «${item.name}» и получает новый бросок: ${roll}.`, 'good');
  } else {
    const draw = text.match(/(?:возьми|получи)[^.!?]{0,20}(\d+)\s*добыч/);
    const coins = text.match(/(?:получи|получает)[^.!?]{0,12}(\d+)\s*[сc¢]/);
    const damage = text.match(/(?:нанеси|наносит|нанести)[^.!?]{0,24}(\d+)\s*урон/);
    const heal = text.match(/(?:исцели|восстанови|получи)[^.!?]{0,20}(\d+)\s*(?:здоров|серде|hp)/);
    if (draw) drawLoot(room, player, Number(draw[1]));
    if (coins) grantCoins(player,Number(coins[1]));
    if (damage) {
      const monster = selectedMonster(game, target);
      if (monster) damageMonster(room, monster, Number(damage[1]), `${player.name} применяет «${item.name}»`);
    }
    if (heal) player.hp = Math.min(player.maxHp, player.hp + Number(heal[1]));
    addLog(room, `${player.name} активирует «${item.name}».${draw || coins || damage || heal ? '' : ' Уникальный текст эффекта требует выбора цели.'}`, draw || coins || damage || heal ? 'good' : 'system');
  }
}

function resolveMonsterDamageTrigger(room, monster, player, amount) {
  if(code(monster).startsWith('b2-')) {
    switch(slug(monster)) {
      case 'greed': for(const p of room.players) p.coins=Math.max(0,p.coins-4);break;
      case 'keeper_head': player.coins=Math.max(0,player.coins-2);break;
      case 'scolex': afterChoice(room,()=>eventDiscard(room,player,1));break;
      case 'the_bloat': for(const p of room.players) if(p!==player) applyPlayerDamage(room,p,1);break;
      case 'rage_creep': applyPlayerDamage(room,neighbour(room,1),amount);break;
      case 'mega_fatty': monster.hp=Math.min(monster.maxHp,monster.hp+1);break;
    }
    return;
  }
  const text = cardText(monster).toLowerCase().replace(/ё/g, '');
  const name = String(monster.name || '').toLowerCase().replace(/ё/g, '');
  if (name === 'алчность' || name === 'жадность' || text.includes('каждым игрок') && text.includes('сбрасывает') && text.includes('4')) {
    room.players.forEach((other) => { other.coins = Math.max(0, other.coins - 4); });
    addLog(room, `«${monster.name}» наносит урон: все игроки сбрасывают 4¢.`, 'bad');
  }
  const discard = text.match(/сбрасывает\s*(\d+)\s*карт/);
  if (discard && player.hand.length) {
    player.hand.splice(0, Number(discard[1])).forEach((card) => room.game.lootDiscard.push(card));
    addLog(room, `${player.name} сбрасывает карты из-за «${monster.name}».`, 'bad');
  }
  if (text.includes('каждому не-активному игроку')) {
    room.players.filter((other) => other.id !== player.id).forEach((other) => applyPlayerDamage(room, other, 1, 'получает урон от монстра'));
  }
  return amount;
}

function selectedMonster(game, target) {
  if (target?.monsterId) return game.activeMonsters.find((monster) => monster.id === target.monsterId) || null;
  return game.activeMonsters[0] || null;
}

function selectedPlayer(room, fallback, target) {
  return target?.playerId ? room.players.find((player) => player.id === target.playerId) || fallback : fallback;
}

function resolveLootEffect(room, player, card, target = null, modifiedAmount) {
  const game = room.game;
  const rule = lootRule(card);
  if(modifiedAmount) rule.amount=modifiedAmount;
  if (specialLoot(room,player,card,rule,target)) return;
  if (rule.kind === 'heal') player.hp = Math.min(player.maxHp, player.hp + rule.amount);
  else if (rule.kind === 'draw') drawLoot(room, player, rule.amount);
  else if (rule.kind === 'recharge') { player.itemCharged = true; player.characterCharged = true; }
  else if (rule.kind === 'kill') {
    const monster = selectedMonster(game, target);
    if (monster) resolveMonsterDeath(room, monster);
    else addLog(room, `${player.name} не находит монстра для «${card.name}».`, 'bad');
  } else if (rule.kind === 'damage') {
    const monster = selectedMonster(game, target);
    if (monster) {
      damageMonster(room, monster, rule.amount, `${player.name} применяет «${card.name}»`);
    }
  } else if (rule.kind === 'pills-base' || rule.kind === 'pills') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 2) drawLoot(room, player, 1);
    else if (roll <= 4) drawLoot(room, player, 3);
    else if (player.hand.length) game.lootDiscard.push(player.hand.shift());
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll <= 4 ? 'good' : 'bad');
  } else if (rule.kind === 'pills-coins') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 2) grantCoins(player,4);
    else if (roll <= 4) grantCoins(player,7);
    else player.coins = Math.max(0, player.coins - 4);
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll <= 4 ? 'good' : 'bad');
  } else if (rule.kind === 'pills-damage') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 4 && selectedMonster(game, target)) {
      const monster = selectedMonster(game, target);
      damageMonster(room, monster, 1, `${player.name} бросает «${card.name}»`);
    } else {
      applyPlayerDamage(room, player, 1, 'получает урон от пилюли');
    }
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll <= 4 ? 'good' : 'bad');
  } else if (rule.kind === 'pills-recharge') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 2) player.itemCharged = true;
    else if (roll <= 4) player.attack += 1;
    else player.attack = Math.max(0, player.attack - 1);
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, 'system');
  } else if (rule.kind === 'secret-room') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll === 1) applyPlayerDamage(room, player, 3, 'получает урон от тайной комнаты');
    else if (roll <= 3) player.hand.splice(0, Math.min(2, player.hand.length)).forEach((loot) => game.lootDiscard.push(loot));
    else if (roll <= 5) grantCoins(player,7);
    else {
      grantTreasure(room,player);
    }
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll === 1 ? 'bad' : 'good');
  } else if (rule.kind === 'chest') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 2) drawLoot(room, player, nameIncludes(card, 'золотой') ? 0 : 1);
    else if (roll <= 4) {
      if (nameIncludes(card, 'золотой')) grantCoins(player,5);
      else drawLoot(room, player, 2);
    } else if (nameIncludes(card, 'тёмный') || nameIncludes(card, 'темный')) applyPlayerDamage(room, player, 2, 'получает урон от сундука');
    else if (nameIncludes(card, 'золотой')) grantCoins(player,7);
    else grantCoins(player,6);
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, 'good');
  } else if (rule.kind === 'wheel') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll === 1) grantCoins(player,1);
    else if (roll === 2) applyPlayerDamage(room, player, 2, 'получает урон от колеса фортуны');
    else if (roll === 3) drawLoot(room, player, 3);
    else if (roll === 4) player.coins = Math.max(0, player.coins - 4);
    else if (roll === 5) grantCoins(player,5);
    else if (game.treasureDeck.length || game.treasureDiscard.length) {
      grantTreasure(room,player);
    }
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll === 2 || roll === 4 ? 'bad' : 'good');
  } else if (rule.kind === 'blank-rune') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll === 1) room.players.forEach(p=>grantCoins(p,1));
    else if (roll === 2) room.players.forEach((other) => drawLoot(room, other, 2));
    else if (roll === 3) room.players.forEach(p=>applyPlayerDamage(room,p,3));
    else if (roll === 4) room.players.forEach((other) => { grantCoins(other,4); });
    else if (roll === 5) room.players.forEach((other) => drawLoot(room, other, 1));
    else room.players.forEach(p=>grantCoins(p,6));
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, 'system');
  } else if (rule.kind === 'bomb') {
    const monster = selectedMonster(game, target);
    if (monster) {
      damageMonster(room, monster, rule.amount, `${player.name} применяет «${card.name}»`);
    } else addLog(room, `${player.name} применяет «${card.name}», но подходящей цели нет.`, 'bad');
  }
  addLog(room, `${player.name} разыгрывает «${card.name}».`);
}

function drawLoot(room, player, count = 1) {
  const game = room.game;
  if(has(player,'bag_o_holed')) count*=2;
  if(player.doubleDraw) count*=2;
  if(game.compost && count>0) {
    game.compost=false;
    player.hand.push(...game.lootDiscard.splice(-count).reverse());
    return;
  }
  for (let i = 0; i < count; i++) {
    if (!game.lootDeck.length && game.lootDiscard.length) game.lootDeck = shuffle(game.lootDiscard.splice(0));
    const card = game.lootDeck.shift();
    if (card) player.hand.push(card);
  }
}

function activePlayer(room) { return room.players[room.game?.activePlayerIndex || 0]; }
function addLog(room, text, tone = 'normal') {
  room.game.log.unshift({ id: safeId('log-'), tone, text });
  room.game.log = room.game.log.slice(0, 60);
}

function playerIndex(room, playerId) {
  return room.players.findIndex((player) => player.id === playerId);
}

function validateRoomState(room) {
  const game = room.game;
  if (!game) return;
  if (!room.players.length || game.activePlayerIndex < 0 || game.activePlayerIndex >= room.players.length) throw new Error('Некорректный активный игрок');
  if (game.priorityPlayerIndex < 0 || game.priorityPlayerIndex >= room.players.length) throw new Error('Некорректный приоритет стека');
  if (game.shop.length > game.shopSlots || game.activeMonsters.length > game.monsterSlots) throw new Error('Переполнены слоты стола');
  if (game.stack.some((effect, index) => !effect.id || game.stack.findIndex((item) => item.id === effect.id) !== index)) throw new Error('В стеке есть дублирующийся эффект');
  for (const player of room.players) {
    if (player.coins < 0 || player.souls < 0 || player.hp < 0 || player.hp > player.maxHp) throw new Error(`Некорректные ресурсы игрока ${player.name}`);
    if (player.hand.some((card) => !card?.id) || player.treasures.some((card) => !card?.id)) throw new Error(`Повреждены карты игрока ${player.name}`);
  }
}

function validateTarget(room, target) {
  if (target == null) return;
  if (typeof target !== 'object' || Array.isArray(target) || (target.monsterId && target.playerId)) throw new Error('Неверная цель');
  if (target.monsterId && !room.game.activeMonsters.some((monster) => monster.id === target.monsterId)) throw new Error('Цель-монстр больше не находится на столе');
  if (target.playerId && !room.players.some((player) => player.id === target.playerId && !player.dead)) throw new Error('Цель-игрок не найдена');
}

function stackLabel(effect) {
  if (effect.kind === 'endDeclaration') return `${effect.sourceName} объявляет конец хода`;
  if (effect.kind === 'endPhase') return 'Конец хода · последняя возможность ответить';
  if (effect.kind === 'attackDeclaration') return `Атака: ${effect.targetName}`;
  if (effect.kind === 'attackRoll') return `Бросок атаки: ${effect.roll}`;
  if (effect.kind === 'combatDamage') return `Боевой урон: ${effect.amount}`;
  if (effect.kind === 'playerDamage') return `Урон игроку: ${effect.amount}`;
  if (effect.kind === 'playerDeath') return `Смерть: ${effect.sourceName}`;
  if (effect.kind === 'lootDraw') return `Добыча · ${effect.sourceName} × ${effect.amount}`;
  if (effect.kind === 'loot') return `Добыча: ${effect.card?.name || 'карта'}${effect.modifiedAmount ? ' · ✎ '+effect.modifiedAmount : ''}`;
  if (effect.kind === 'character') return 'Активация персонажа';
  if (effect.kind === 'item') return `Предмет: ${effect.card?.name || 'карта'}`;
  if (effect.kind === 'purchase') return `Покупка: ${effect.cardName || 'верх колоды'}`;
  return 'Эффект';
}

function publicStackEffect(effect) {
  return { id: effect.id, kind: effect.kind, label: stackLabel(effect), sourceName: effect.sourceName, card: publicCard(effect.card), roll: effect.roll, amount: effect.amount, target: effect.target };
}

function putOnStack(room, effect, priorityIndex = room.game.activePlayerIndex) {
  const game = room.game;
  const item = { ...effect, id: safeId('stack-') };
  game.stack.push(item);
  game.priorityPlayerIndex = priorityIndex;
  game.passedPlayers = [];
  return item;
}

function clearStack(room) {
  room.game.stack = [];
  room.game.passedPlayers = [];
  room.game.priorityPlayerIndex = room.game.activePlayerIndex;
}

function topMonster(room, combat) {
  if(combat?.duel) {
    const defender=room.players.find(p=>'player:'+p.id===combat.targetId);
    if(!defender || defender.dead) return null;
    return {id:combat.targetId,name:defender.name,attack:defender.attack,evasion:4,defender};
  }
  return room.game.activeMonsters.find((monster) => monster.id === combat?.targetId);
}

function chooseGlitch(room,player,item) {
  if(item.glitchBase) {
    const original=item.glitchBase;
    for(const k of Object.keys(item)) delete item[k];
    Object.assign(item,original);
  }
  openChoice(room,player,'glitch',[...room.game.shop],item);
}
function beginTurn(room) {
  const game = room.game;
  const player = activePlayer(room);
  if (!player) return;
  for(const p of room.players) p.roomItems=p===player?game.itemRooms:null;
  for(const item of game.itemRooms) if(item.itemKind==='active') item.charged=true;
  game.phase = 'starting';
  game.requiredCount=0;game.deckAttacks=0;game.duelTargets=[];game.duels=[];
  game.pendingAmbush=null;
  game.endTurnRequested = false;
  game.endDiscards = 0;
  game.endItems = null;
  game.combat = null;
  room.players.forEach((other) => {
    other.damagedThisTurn=false;other.tickUsed=false;other.rolled=false;
    other.unlimitedLoot=false;other.lootPlayed = 0;
    other.extraLoot = 0;
    other.attackMade = false;
    other.attacksMade = 0;
    other.purchaseMade = false;other.purchases=0;
    other.diedThisTurn = false;
  });
  player.characterCharged = true;
  player.itemCharged = true;
  const recharge=player.treasures.filter(t=>(t.itemKind||itemKind(t))==='active' && t.charged===false);
  const fatigue=cursed(player,'fatigue') && recharge.length>1;
  if(!fatigue) for(const t of recharge) t.charged=true;
  if(has(player,'the_curse') && game.lootDeck.length) game.lootDiscard.push(game.lootDeck.shift());
  if(has(player,'bag_o_holed')) game.lootDiscard.push(...player.hand.splice(0));
  for(const item of player.treasures) if(slug(item)==='hypercoagulation') item.counters=(item.counters||0)+1;
  const zone=slug(game.activeRoom);
  if(zone==='blessing_of_greed') grantCoins(player,3);
  player.extraLoot+=Number(has(player,'belly_button'))+Number(has(player,'polydactyly'));
  player.extraAttacks+=Number(has(player,'champion_belt'))+Number(has(player,'berserk'));
  const amount=1+Number(zone==='blessing_of_gluttony')+Number(has(player,'moms_coin_purse'))+Number(has(player,'moms_purse'));
  syncBonuses(room);
  putOnStack(room, { kind: 'lootDraw', playerId: player.id, sourceName: player.name, amount }, game.activePlayerIndex);
  for(const curse of player.curses) if(slug(curse)==='curse_of_pain') applyPlayerDamage(room,player,1);
  for(const t of player.treasures) if(t.glitchBase || slug(t)==='glitch') afterChoice(room,()=>chooseGlitch(room,player,t));
  if(has(player,'restock')) afterChoice(room,()=>openChoice(room,player,'restock',[...game.shop]));
  if(has(player,'dark_bum')) afterChoice(room,()=>{
    const n=game.lastRoll=die();
    addLog(room,'Тёмный попрошайка · бросок '+n);
    if(n<=2) grantCoins(player,3);
    else if(n<=4) drawLoot(room,player,1);
    else applyPlayerDamage(room,player,1);
  });
  if(has(player,'monstros_tooth')) {
    const victim=shuffle(room.players)[0];
    afterChoice(room,()=>openChoice(room,victim,'smash',victim.treasures.filter(t=>!t.eternal)));
  }
  if(fatigue) openChoice(room,player,'fatigue',recharge);
}

// The end declaration and end-phase effects each allow responses. Cleanup
// resumes after a private choice without triggering the end effects again.
function advanceEnd(room) {
  const g=room.game;
  resumeDecisions(room);
  checkBonuses(room);
  if(g.stack.length || g.choice || g.winner) return;
  if(g.activeMonsters.length<g.monsterSlots) refill(room);
  if(g.stack.length || g.choice || g.winner) return;
  if(g.duels?.length && !g.combat && !activePlayer(room).dead) {
    const attacker=activePlayer(room);
    while(g.duels.length) {
      const id=g.duels.shift();
      const p=room.players.find(v=>v.id===id);
      if(!p.dead) return putOnStack(room,{kind:'attackDeclaration',playerId:attacker.id,sourceName:attacker.name,
        target:'duel',targetId:p.id,targetName:p.name});
    }
  }
  if(g.pendingAmbush && !g.combat && !activePlayer(room).dead) {
    const monster=g.activeMonsters.find(m=>m.id===g.pendingAmbush);
    g.pendingAmbush=null;
    const attacker=activePlayer(room);
    if(monster) return putOnStack(room,{kind:'attackDeclaration',playerId:attacker.id,sourceName:attacker.name,
      target:'active',targetId:monster.id,targetName:monster.name});
  }
  if(!g.endTurnRequested) return;
  const player=activePlayer(room);
  if(g.phase!=='ending') {
    g.phase='ending';
    putOnStack(room,{kind:'endPhase',playerId:player.id,sourceName:player.name});
    return;
  }
  if(!g.endItems) resolveEndEffects(room,player);
  while(player.borrowed?.length) {
    player.borrowed.shift();
    if(!player.protectedItems) openChoice(room,player,'borrow',player.treasures.filter(t=>!t.eternal));
    if(g.choice) return;
  }
  if(g.endGlitch) {
    const item=g.endGlitch;
    g.endGlitch=null;
    chooseGlitch(room,player,item);
    if(g.choice) return;
  }
  while(g.endItems.length) {
    if(g.endItems.length>1) return openChoice(room,player,'endOrder',g.endItems);
    resolveEndItem(room,player,g.endItems.pop());
    if(g.choice) return;
  }
  if(g.endDiscards && player.hand.length) return openChoice(room,player,'endDiscard',[...player.hand]);
  if(player.hand.length>handLimit(player)) return openChoice(room,player,'discard',[...player.hand]);
  if(g.activeRoom && g.monsterKilledThisTurn && (g.roomDeck.length || g.roomDiscard.length)) {
    // Both actions refer to the current room. Never expose the next card.
    return openChoice(room,player,'room',[g.activeRoom]);
  }
  passTurn(room);
}

function resolveEndEffects(room,player) {
  const game=room.game;
  game.endGlitch=player.treasures.find(t=>t.glitchBase || slug(t)==='glitch');
  game.endItems=player.treasures.concat(game.itemRooms).filter(item=>endItemKeys.has(slug(item)));
  const zone=slug(game.activeRoom);
  for(const item of player.treasures) if(slug(item)==='hypercoagulation' && item.counters>=3) {
    item.counters=0;
    drawLoot(room,player,3);
  }
  if(zone==='bum_bo_is_loose') player.coins=Math.max(0,player.coins-1);
  if(zone==='butter_fingers') game.endDiscards++;
  if(zone==='greed_looms' && !player.purchaseMade && !has(player,'rib_of_greed')) game.lootDiscard.push(...player.hand.splice(0));
  if(zone==='spider_webs') player.characterCharged=false;
  if(player.curses.some(c=>slug(c)==='curse_of_amnesia')) game.endDiscards+=2;
  if(player.curses.some(c=>slug(c)==='curse_of_greed')) player.coins=Math.max(0,player.coins-4);
  if(cursed(player,'impulse')) {
    player.characterCharged=false;
    for(const t of player.treasures) t.charged=false;
  }
  if(cursed(player,'the_hollow')) {
    game.endDiscards+=player.souls;
    player.coins=Math.max(0,player.coins-player.souls);
  }
  if(has(player,'rib_of_greed')) game.endDiscards=0;
}

const inspectionDecks=new Map([
  ['the_map','monsterDeck'], ['the_blue_map','treasureDeck'], ['the_compass','lootDeck']
]);
const endItemKeys=new Set([...inspectionDecks.keys(),'ceremonial_blade','goat_head','starter_deck','the_polaroid','edens_blessing']);

function resolveEndItem(room,player,item) {
  const g=room.game;
  const key=slug(item);
  const deck=inspectionDecks.get(key);
  if(deck) return openChoice(room,player,'order',g[deck].slice(0,itemAmount(g,item)),deck);
  if(key==='goat_head') return openChoice(room,player,'exchange',[...player.hand]);
  if(key==='starter_deck' && player.hand.length>=8) drawLoot(room,player,itemAmount(g,item));
  if(key==='ceremonial_blade') { drawLoot(room,player,1);openChoice(room,player,'discardOne',[...player.hand]); }
  if(key==='the_polaroid' && !player.hand.length) drawLoot(room,player,itemAmount(g,item));
  if(key==='edens_blessing' && !player.coins) grantCoins(player,6);
}

function passTurn(room) {
  const game=room.game;
  const player=activePlayer(room);
  for(const other of room.players) other.dead=false;
  for (const monster of game.activeMonsters) monster.hp = monster.maxHp;
  for (const p of room.players) {
    p.maxHp-=p.temporaryHp||0;
    p.temporaryHp=0;
    p.hp=p.maxHp;
    p.rollBonus=0;
    p.doubleDraw=p.duplicateLoot=false;
    p.reflectTo=p.prediction=null;
    for(const t of p.treasures) if(t.revert) Object.assign(t,t.revert,{revert:null});
    p.preventDeath=p.goldKey=p.protectedItems=false;
    if (p===player && !cursed(p,'impulse') && ['the_d6','yum_heart','book_of_belial','blood_lust','holy_mantle','classic_roller','dead_weight'].includes(slug(p.startingItem))) p.startingItem.charged=true;
  }
  for(const m of game.activeMonsters) {
    m.attack-=m.bonusAttack||0;
    m.bonusAttack=0;
    m.dodgePenalty=0;m.extraEvasion=0;m.hitsTaken=0;
    m.damageProtection=0;
  }
  room.players.forEach((other) => {
    other.damageProtection = 0;
    other.attack = (other.baseAttack || 1)+(other.powerBonus||0);
    other.deathPending = false;
    other.pendingDeathHp = null;
    other.diedThisTurn = false;
  });

  refill(room);
  if (!game.extraTurn) game.activePlayerIndex = (game.activePlayerIndex + 1) % room.players.length;
  while(activePlayer(room).skipTurns>0) {
    const skipped=activePlayer(room);
    skipped.skipTurns--;
    addLog(room,skipped.name+' пропускает ход.');
    game.activePlayerIndex=(game.activePlayerIndex+1)%room.players.length;
    game.extraTurn=false;
  }
  game.forcedMonster=null;
  game.marked={};
  game.sunTurn=Boolean(game.extraTurn);
  game.extraTurn=false;
  game.turn += 1;
  game.monsterKilledThisTurn = false;
  game.silence=null;game.freeShop=false;
  room.players.forEach((other) => { other.extraAttacks = 0; });
  clearStack(room);
  beginTurn(room);
  const next = activePlayer(room);
  addLog(room, `Ход переходит к ${next.name}.`);
}

function resolvePlayerDeath(room, player) {
  const game = room.game;
  if (!player || player.dead || !player.deathPending) return;
  player.pendingDeathHp=null;
  if (player.preventDeath || (has(player,'broken_ankh') && die()===6) || (has(player,'guppys_collar') && die()<=3)) {
    player.preventDeath=false;
    player.deathPending=false;
    player.hp=1;
    addLog(room,`${player.name} избегает смерти.`);
    if(player===activePlayer(room)) cancelAndEnd(room);
    return;
  }
  player.dead = true;
  countBonus(room,'wrath');
  player.deathPending = false;
  player.diedThisTurn = true;
  if (player.curses.length) {
    const curses = player.curses.splice(0);
    curses.forEach((curse) => {
      if (slug(curse)==='curse_of_loss') player.souls = Math.max(0, player.souls - 1);
      game.monsterDiscard.push(curse);
    });
  }
  for (const p of room.players) if(has(p,'bloody_penny')) drawLoot(room,p,1);
  for(const other of room.players) if(other!==player) {
    if(has(other,'dark_arts')) drawLoot(room,other,1);
    if(slug(game.activeRoom)==='blood_money') grantCoins(other,4);
    if(slug(game.activeRoom)==='spoils_of_war') drawLoot(room,other,1);
  }
  if(has(player,'suicide_king')) drawLoot(room,player,3);
  if(has(player,'greeds_gullet')) grantCoins(player,8);
  if(player===activePlayer(room)) {
    game.combat=null;
    game.stack=game.stack.filter(e=>!(e.playerId===player.id &&
      ['attackRoll','combatDamage','attackDeclaration','playerDamage','purchase','endDeclaration'].includes(e.kind)));
    game.endTurnRequested=true;
  }
  if(has(player,'soulbond')) afterChoice(room,()=>pickTarget(room,player,'soulbond',room.players.filter(p=>p!==player && !p.dead && !p.deathPending)));
  loseTreasure(room,player);
  if(!game.choice) payLootPenalty(room,player);
}

function payLootPenalty(room,player) {
  if(room.game.winner) return;
  if(!has(player,'rib_of_greed') && !has(player,'soulbond')) {
    if(player.hand.length>1) return openChoice(room,player,'penalty',[...player.hand]);
    const shadow=room.players.find(p=>p!==player && has(p,'shadow'));
    if(player.hand.length) (shadow?shadow.hand:room.game.lootDiscard).push(player.hand.pop());
  }
  completePenalty(room,player);
}

function completePenalty(room,player) {
  if(!has(player,'rib_of_greed') && player.coins>0) {
    player.coins--;
    const shadow=room.players.find(p=>p!==player && has(p,'shadow'));
    if(shadow) shadow.coins++;
  }
  player.characterCharged=false;
  player.itemCharged=false;
  for(const card of player.treasures) if((card.itemKind||itemKind(card))==='active') card.charged=false;
  addLog(room,`${player.name} погибает и выплачивает штраф смерти.`,'bad');
  if(has(player,'lazarus_rags')) grantTreasure(room,player);
}

function cancelAndEnd(room) {
  const game=room.game;
  for(const effect of game.stack) if(effect.kind==='loot' && !effect.copy) game.lootDiscard.push(effect.card);
  clearStack(room);
  game.combat=null;
  game.endTurnRequested=true;
}

function resolveMonsterDeathEffect(room, monster, player) {
  const game = room.game;
  const text = cardText(monster).toLowerCase().replace(/ё/g, '');
  const key = code(monster);
  if(slug(monster)==='pestilence') {
    const targets=game.activeMonsters.concat(room.players.filter(p=>!p.dead && !p.deathPending));
    afterChoice(room,()=>pickTarget(room,player,'pestilence',targets.filter(t=>game.activeMonsters.includes(t)||room.players.includes(t))));
    return;
  }
  if(key==='b2-famine') player.skipTurns=(player.skipTurns||0)+1;
  if(key==='b2-wrath') {
    const n=die()>3?2:1;
    for(const p of room.players) applyPlayerDamage(room,p,n);
  }
  if(key==='b2-psy_horf') for(const item of player.treasures) item.charged=true;
  if(key==='b2-conquest') {player.extraAttacks++;game.requiredCount=(game.requiredCount||0)+1;}
  if(key==='b2-peep') {
    const i=game.monsterDeck.findIndex(t=>slug(t)==='the_bloat');
    if(i>=0) {
      const t=game.monsterDeck.splice(i,1)[0];
      const slot=game.activeMonsters.findIndex(m=>m.id!==game.combat?.targetId);
      const m={...t,...cardStats(t)};
      if(game.activeMonsters.length<game.monsterSlots) game.activeMonsters.push(m);
      else if(slot!==-1) game.activeMonsters[slot]={...m,covered:game.activeMonsters[slot]};
      else game.monsterDeck.push(t);
      game.monsterDeck=shuffle(game.monsterDeck);
    }
  }
  if(['b2-greedling','b2-dank_globin','b2-wizoob','b2-the_lamb','b2-moms_eye'].includes(key)) {
    afterChoice(room,()=>pickTarget(room,player,slug(monster),room.players.filter(p=>{
      if(key==='b2-the_lamb') return p!==player && p.souls;
      if(key==='b2-wizoob') return p.souls;
      if(key==='b2-moms_eye') return p!==player && p.hand.length;
      return true;
    })));
  }
  if(key==='b2-moms_dead_hand') afterChoice(room,()=>openChoice(room,player,'stealPrize',
    room.players.filter(t=>t!==player && !t.protectedItems).flatMap(t=>t.treasures.filter(it=>!it.eternal))));
  if (key === 'b2-mulligan' || key === 'b2-mom') game.monsterSlots++;
  if (key === 'b2-hanger') game.shopSlots++;
  if (['b2-envy','b2-portal','b2-big_spider'].includes(key)) player.extraAttacks++;
  if (key==='b2-boom_fly') for (const p of room.players) applyPlayerDamage(room,p,1);
  if (key==='b2-black_bony') applyPlayerDamage(room,player,1);
  if (key==='b2-mulliboom') applyPlayerDamage(room,player,3);
  if (key==='b2-sloth') game.lootDiscard.push(...player.hand.splice(0));
  if (key.startsWith('b2-')) return;
  const slots = text.match(/расширь слоты.{0,14}монстров[^0-9]{0,8}(?:на\s*)?(\d+)/);
  const shopSlots = text.match(/расширь слоты.{0,14}магазин[^0-9]{0,8}(?:на\s*)?(\d+)/);
  const draw = text.match(/активн.{0,10}игрок[^.!?]{0,30}(?:возьми|получи)[^.!?]{0,10}(\d+)\s*добыч/);
  const damageAll = text.match(/(?:наносит|получает)[^.!?]{0,12}(\d+)\s*урона[^.!?]{0,18}каждому монстр/);
  const playerDamage = text.match(/активн.{0,10}игрок[^.!?]{0,20}(?:получает|наносит)[^.!?]{0,10}(\d+)\s*урон/);
  if (slots) {
    game.monsterSlots += Number(slots[1]);
    addLog(room, `«${monster.name}» расширяет слоты монстров на ${slots[1]}.`, 'system');
  }
  if (shopSlots) {
    game.shopSlots += Number(shopSlots[1]);
    addLog(room, `«${monster.name}» расширяет слоты магазина на ${shopSlots[1]}.`, 'system');
  }
  if (draw) {
    drawLoot(room, player, Number(draw[1]));
    addLog(room, `${player.name} получает ${draw[1]} добычи за эффект «${monster.name}».`, 'good');
  }
  if (damageAll) {
    const targets = [...game.activeMonsters].filter((other) => other.id !== monster.id);
    targets.forEach((other) => damageMonster(room, other, Number(damageAll[1]), `«${monster.name}»`));
  }
  if (playerDamage) applyPlayerDamage(room, player, Number(playerDamage[1]), `получает урон от «${monster.name}»`);
  if (String(monster.name).toLowerCase().includes('бомбан') || String(monster.name).toLowerCase().includes('бомбом') || String(monster.name).toLowerCase().includes('mulliboom')) applyPlayerDamage(room, player, 3, `получает урон от «${monster.name}»`);
  if ((text.includes('дополнительн') && text.includes('атак')) || text.includes('может атаковать колоду монстров')) {
    player.extraAttacks = (player.extraAttacks || 0) + 1;
    addLog(room, `Эффект «${monster.name}»: активный игрок получает дополнительную атаку.`, 'system');
  }
}

function resolveMonsterDeath(room, monster, killingRoll=null) {
  const game = room.game;
  const player = activePlayer(room);
  const killedInCombat = game.combat?.targetId === monster.id;
  const stones=game.activeMonsters.filter(t=>t!==monster && slug(t)==='stoney');
  const index = game.activeMonsters.findIndex(item => item.id === monster.id);
  if (index < 0 || game.winner) return;
  if (monster.covered) game.activeMonsters[index] = monster.covered;
  else game.activeMonsters.splice(index,1);
  countBonus(room,'lust');
  if (killedInCombat) game.combat = null;
  const roll = () => game.lastRoll = 1 + Math.floor(Math.random()*6);
  const multiplier=(slug(game.activeRoom)==='blessing_of_the_sack'?2:1)*(slug(monster)==='dinga' && killingRoll===6?2:1);
  const reward = multiplier*(monster.reward === 'roll' ? roll() : monster.reward || 0);
  const loot = multiplier*(monster.loot === 'roll' ? roll() : monster.loot || 0);
  for(const p of room.players) if(has(p,'the_midas_touch')) grantCoins(p,3);
  if(has(player,'book_of_virtues')) afterChoice(room,()=>pickTarget(room,player,'virtuesLoot',room.players.filter(p=>p!==player)));
  if(has(player,'berserk')) addHealth(player,1);
  if(has(player,'ceremonial_blade')) drawLoot(room,player,1);
  if(slug(game.activeRoom)==='greed_mode') grantCoins(player,Number(monster.evasion)||0);
  if (loot) drawLoot(room,player,loot);
  grantCoins(player,reward);
  gainSoul(room,player,monster.souls);
  for(const p of room.players) if(cursed(p,'empathy')) {
    p.coins=Math.max(0,p.coins-1);
    afterChoice(room,()=>eventDiscard(room,p,1));
  }
  for (let index = 0; index < multiplier*(monster.treasures || 0); index += 1) {
    grantTreasure(room,player);
  }
  game.monsterKilledThisTurn = true;
  const original = allCards.find(card => card.id === monster.id);
  if(monster.copied) player.hand.push(monster.ambushCard);
  else if(monster.ambushCard) game.lootDiscard.push(monster.ambushCard);
  else if(slug(monster)==='delirium' && original) game.monsterDeck.splice(6,0,original);
  else if(slug(monster)==='rag_man' && original && [1,6].includes(roll())) game.monsterDeck.unshift(original);
  else if (!monster.souls && original) game.monsterDiscard.push(original);
  if(game.winner) {addLog(room,player.name+' побеждает «'+monster.name+'» и получает четвёртую душу.','good');return;}
  resolveMonsterDeathEffect(room, monster, player);
  for(const stone of stones) if(game.activeMonsters.includes(stone)) resolveMonsterDeath(room,stone);
  refill(room);
  addLog(room, `${player.name} побеждает «${monster.name}»: +${reward}¢, +${loot} добычи, +${monster.souls} душ${monster.souls === 1 ? 'а' : 'и'}${monster.treasures ? ` и ${multiplier*monster.treasures} сокровище` : ''}.`, 'good');
  if (has(player,'tick') && !player.tickUsed) {
    player.tickUsed=true;player.extraAttacks++; player.hp=Math.min(player.maxHp,player.hp+1);
  }
  if (killedInCombat && monsterRule(monster).kind === 'gaper' && killingRoll === 6 && !game.winner) {
    putOnStack(room, { kind: 'attackDeclaration', playerId: player.id, sourceName: player.name, target: 'deck', targetName: 'дополнительная атака колоды монстров' });
    addLog(room, `«${monster.name}»: бросок 6 требует дополнительной атаки колоды монстров.`, 'system');
  }
  if (player.souls >= 4) finishGame(room,player);
}

function monsterRollEffects(room,p,target,n) {
  const g=room.game;
  for(const m of g.activeMonsters) {
    const k=slug(m);
    if(n===1 && k==='holy_dip') grantCoins(p,1);
    if(n===1 && k==='cursed_keeper_head') p.coins=Math.max(0,p.coins-2);
    if(n===2 && k==='cursed_horf') applyPlayerDamage(room,p,2);
    if(n===2 && k==='holy_moms_eye') enqueueRecharge(room,p);
    if(n===4 && k==='holy_keeper_head') grantCoins(p,2);
    if(n===4 && k==='cursed_gaper') g.activeMonsters.forEach(increaseAttack);
    if(n===5 && k==='holy_squirt') drawLoot(room,p,1);
    if(n===5 && k==='cursed_fatty') afterChoice(room,()=>eventDiscard(room,p,1));
    if(n===6 && k==='holy_dinga' && !p.deathPending) p.hp=Math.min(p.maxHp,p.hp+1);
  }
  if(!target) return;
  const key=slug(target);
  if(n===1 && key==='daddy_long_legs') for(const m of g.activeMonsters) m.extraEvasion=(m.extraEvasion||0)+1;
  if(n===5 && key==='swarm_of_flies') applyPlayerDamage(room,p,1);
  if(n===6 && key==='satan') pickTarget(room,p,key,room.players.filter(t=>!t.dead && !t.deathPending));
  if(n===3 && key==='ring_of_flies') pickTarget(room,p,key,room.players.filter(t=>t!==p && t.hand.length));
}
function queueRollChoices(room,owner,roller,n) {
  const g=room.game;
  const trigger=(key,action)=>{if(has(owner,key)) afterChoice(room,action);};
  if(n===2 && roller!==owner) trigger('finger',()=>{
    if(!owner.protectedItems && !roller.protectedItems && roller.treasures.some(t=>!t.eternal))
      openChoice(room,owner,'swapMine',owner.treasures.filter(t=>!t.eternal),roller);
  });
  if(n===3 && owner!==roller) trigger('dead_bird',()=>openChoice(room,owner,'deadBird',[...roller.hand],roller.id));
  if(n===3 || n===5) trigger(n===3?'the_d10':'spider_mod',()=>{
    openChoice(room,owner,n===3?'coverSlot':'spider',g.activeMonsters.filter(m=>m.id!==g.combat?.targetId));
  });
  if(n===4) {
    if(roller!==owner) trigger('tarot_cloth',()=>openChoice(room,roller,'giveLoot',[...roller.hand],owner.id));
    trigger('moms_box',()=>openChoice(room,owner,'momsBox',[owner.character]));
  }
  if(n===6) {
    trigger('moms_razor',()=>openChoice(room,owner,'razor',[roller.character],roller));
    trigger('cheese_grater',()=>{
      const card=g.lootDeck[0];
      if(card) openChoice(room,owner,'cheese',[card,card],card);
    });
  }
}
function resolveStackTop(room) {
  resolveEffect(room);
  syncBonuses(room);
  advanceEnd(room);
}

function resolveEffect(room) {
  const game = room.game;
  const effect = game.stack.pop();
  if (!effect) return;
  game.passedPlayers = [];
  game.priorityPlayerIndex = game.activePlayerIndex;

  if(effect.kind==='endDeclaration') { game.endTurnRequested=true; return; }
  if(effect.kind==='endPhase') return;
  if (effect.kind === 'attackDeclaration') {
    let monster;
    if(effect.target==='duel') {
      const defender=room.players.find(p=>p.id===effect.targetId);
      if(!defender || defender.dead) return;
      monster={id:'player:'+defender.id,name:defender.name,evasion:4};
    } else if (effect.target === 'deck') {
      const revealed = drawMonsterCard(room, true);
      if (!revealed) { refill(room); return; }
      if (game.activeMonsters.length < game.monsterSlots) game.activeMonsters.push(revealed);
      else game.activeMonsters[0] = { ...revealed, covered: game.activeMonsters[0] };
      monster = revealed;
    } else monster = game.activeMonsters.find((item) => item.id === effect.targetId);
    if (!monster) { addLog(room, 'Атака не находит цель и прекращается.', 'bad'); return; }
    if(monster.ambushCard && !monster.copied) {
      const revealed=game.monsterDeck[0];
      if(revealed && isMonsterEvent(revealed)) {
        const i=game.activeMonsters.indexOf(monster);
        game.activeMonsters[i]=monster.covered;
        resolveMonsterEvent(room,revealed,true);
        activePlayer(room).hand.push(monster.ambushCard);
        addLog(room,`Засада открывает событие «${revealed.name}». Карта возвращена в руку.`);
        return;
      }
      if(revealed) {
        monster={...revealed,...cardStats(revealed),id:monster.id,covered:monster.covered,
          ambushCard:monster.ambushCard,copied:true};
        game.activeMonsters[game.activeMonsters.findIndex(m=>m.id===monster.id)]=monster;
      }
    }
    if (effect.target!=='duel' && !monsterCanBeAttacked(monster)) { addLog(room, `«${monster.name}» нельзя атаковать; атака прекращается.`, 'bad'); return; }
    if(slug(monster)==='pride') afterChoice(room,()=>pickTarget(room,activePlayer(room),'pride',room.players));
    game.combat = { duel:effect.target==='duel', playerId: effect.playerId, playerName: effect.sourceName, targetId: monster.id, targetName: monster.name, rolls: 0, hit: null, damage: null };
    putOnStack(room, { kind: 'attackRoll', playerId: effect.playerId, sourceName: effect.sourceName, roll: 1 + Math.floor(Math.random() * 6) });
    addLog(room, `${effect.sourceName} начинает бой с «${monster.name}».`);
  } else if (effect.kind === 'attackRoll') {
    const combat = game.combat;
    const monster = topMonster(room, combat);
    const player = room.players.find((item) => item.id === combat?.playerId);
    if (!combat || !monster || !player || player.dead) return;
    if(effect.roll===1) {
      const owner=room.players.find(p=>has(p,'dads_lost_coin') && !effect.coinAsked?.includes(p.id));
      if(owner) {
        (effect.coinAsked??=[]).push(owner.id);
        return openChoice(room,owner,'lostCoin',[player.character,player.character],effect);
      }
    }
    if(effect.roll===1 && has(player,'sacred_heart') && !effect.heartChecked) {
      effect.heartChecked=true;
      return openChoice(room,player,'heart',[player.character,player.character],effect);
    }
    const key = code(monster);
    effect.roll=Math.min(6,effect.roll+2*Number(bumLevel(player)>0 && !player.rolled)+(player.badgeRoll||0)+(player.rollBonus||0)+Number(!combat.rolls && has(player,'curved_horn'))+Number(!player.rolled && has(player,'cancer')));
    effect.roll=Math.min(6,effect.roll+Number(has(player,'meat'))+Number(has(player,'synthoil'))+
      Number(!player.rolled && has(player,'polydactyly'))+Number(!player.rolled && has(player,'champion_belt')));
    if(has(player,'empty_vessel') && !player.coins) effect.roll=Math.min(6,effect.roll+1);
    player.rolled=true;
    for(const p of room.players) if(p.prediction) {
      if(p.prediction===effect.roll) drawLoot(room,p,3);
      p.prediction=null;
    }
    for(const p of room.players) {
      queueRollChoices(room,p,player,effect.roll);
      if(effect.roll===2 && has(p,'charged_baby')) enqueueRecharge(room,p);
      if(effect.roll===1) for(const card of p.treasures) if(slug(card)==='sack_of_pennies') card.charged=true;
      if(effect.roll===6 && has(p,'dark_arts')) grantCoins(p,2);
      if(effect.roll===5 && has(p,'eye_of_greed')) grantCoins(p,3);
      if(effect.roll===1 && has(p,'the_relic')) drawLoot(room,p,1);
    }
    if(!combat.duel && effect.roll===6 && (slug(monster)==='moms_hand'||game.activeMonsters.some(t=>slug(t)==='cursed_moms_hand'))) {
      addLog(room,'Рука мамы отменяет оставшиеся эффекты и завершает ход.');
      return cancelAndEnd(room);
    }
    const hit = effect.roll >= monster.evasion;
    if (hit && ((effect.roll===6 && ['b2-hopper','b2-pin'].includes(key)) ||
        ([4,5].includes(effect.roll) && key==='b2-carrion_queen'))) {
      addLog(room, `${player.name} выбрасывает ${effect.roll}. «${monster.name}» предотвращает урон.`);
      putOnStack(room,{...effect, roll:1+Math.floor(Math.random()*6)});
      return;
    }
    combat.roll=effect.roll;
    combat.rolls += 1;
    combat.hit = hit;
    combat.damage = hit ? Math.max(1, player.attack || 1) : (combat.duel?monster.attack:monsterAttackDamage(monster, effect.roll));
    game.lastRoll = effect.roll;
    putOnStack(room, { kind: 'combatDamage', playerId: player.id, sourceName: player.name, target: hit ? 'monster' : 'player', targetId: hit ? monster.id : player.id, amount: combat.damage });
    afterChoice(room,()=>monsterRollEffects(room,player,combat.duel?null:monster,effect.roll));
    addLog(room, hit ? `${player.name} выбрасывает ${effect.roll}: попадание.` : `${player.name} выбрасывает ${effect.roll}: промах и получает ${combat.damage} урона.`, hit ? 'good' : 'bad');
  } else if (effect.kind === 'combatDamage') {
    const combat = game.combat;
    const monster = topMonster(room, combat);
    const player = room.players.find((item) => item.id === combat?.playerId);
    if (!combat || !monster || !player) return;
    if(combat.duel && effect.target==='monster') {
      applyPlayerDamage(room,monster.defender,effect.amount,'получает урон в поединке',true);
      if(!monster.defender.deathPending && game.combat) putOnStack(room,{kind:'attackRoll',playerId:player.id,sourceName:player.name,roll:die()});
      return;
    }
    if (effect.target === 'monster') {
      const hp=monster.hp;
      damageMonster(room,monster,effect.amount,player.name,combat.roll);
      if(monster.hp<hp && has(player,'book_of_virtues')) {
        const n=die();
        addLog(room,'Книга добродетелей · бросок '+n);
        if(n>=5) afterChoice(room,()=>pickTarget(room,player,'virtuesDamage',room.players.filter(p=>!p.dead).concat(game.activeMonsters)));
      }
      if (monster.hp>0 && !player.dead && !player.deathPending && game.combat) putOnStack(room,{kind:'attackRoll',playerId:player.id,sourceName:player.name,roll:die()});
    } else {
      putOnStack(room, { kind: 'playerDamage', playerId: player.id, sourceName: player.name, targetId: monster.id, amount: effect.amount, monsterName: monster.name });
    }
  } else if (effect.kind === 'playerDamage') {
    const combat = game.combat;
    const monster = topMonster(room, combat) || game.activeMonsters.find((item) => item.id === effect.targetId);
    const player = room.players.find((item) => item.id === effect.playerId);
    if (!player || player.dead) return;
    const dealt=combat?.roll===1 && has(player,'dead_weight') ? 0 : applyPlayerDamage(room, player, effect.amount, `получает урон от «${monster?.name || effect.monsterName || 'монстра'}»`,true);
    if(dealt && monster && !combat?.duel) resolveMonsterDamageTrigger(room,monster,player,dealt);
    if (!player.dead && !player.deathPending && game.combat) putOnStack(room,{kind:'attackRoll',playerId:player.id,sourceName:player.name,roll:die()});
  } else if (effect.kind === 'playerDeath') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (player) resolvePlayerDeath(room, player);
    if(game.combat?.duel && game.combat.targetId==='player:'+effect.playerId) {
      if(player.dead) game.combat=null;
      else if(!game.stack.some(e=>e.kind==='attackRoll')) putOnStack(room,{kind:'attackRoll',playerId:game.combat.playerId,sourceName:game.combat.playerName,roll:die()});
    }
  } else if (effect.kind === 'lootDraw') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (player) {
      drawLoot(room, player, effect.amount || 1);
      game.phase = 'action';
      addLog(room, `${player.name} получает ${effect.amount || 1} карту добычи.`);
    }
  } else if (effect.kind === 'character') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if(player && effect.clearShop) openChoice(room,player,'clearShop',[...game.shop]);
    else if (player) { player.extraLoot += 1; addLog(room, `${player.name} активирует персонажа и получает дополнительную добычу.`); }
  } else if (effect.kind === 'item') {
    const player = room.players.find((item) => item.id === effect.playerId);
    const item = player?.treasures.concat(game.itemRooms).find((card) => card.id === effect.itemId);
    if (player && item) resolveItemEffect(room, player, item, effect.target);
    else if(player && slug(effect.card)==='contract_from_below') resolveAbility(room,player,effect.card,effect.target);
  } else if (effect.kind === 'loot') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (!player) return;
    resolveLootEffect(room, player, effect.card, effect.target, effect.modifiedAmount);
    if (!effect.copy && !['soul','trinket','sun','ambush'].includes(lootRule(effect.card).kind)) game.lootDiscard.push(effect.card);
  } else if (effect.kind === 'purchase') {
    const player = room.players.find((item) => item.id === effect.playerId);
    const price=player && priceOf(game,player,effect.source);
    if (!player || player.coins < price) { addLog(room, 'Покупка не разрешилась: недостаточно монет.', 'bad'); return; }
    let card;
    if (effect.source === 'shop') {
      effect.index=game.shop.findIndex(c=>c.id===effect.cardId);
      card=game.shop[effect.index];
    }
    else card = drawTreasureCard(room);
    if (!card) return;
    player.coins -= price;
    player.treasures.push({ ...card, itemKind: itemKind(card) || 'passive', charged: true });
    if(slug(card)==='moms_shovel') player.treasures.at(-1).charged=false;
    if (effect.source === 'shop') { game.shop.splice(effect.index, 1); refill(room); }
    addLog(room, `${player.name} покупает «${card.name}» за ${price}¢.`);
  }

}

function serializeRoom(room, viewerId) {
  const game = room.game;
  const viewer=room.players.find(p=>p.id===viewerId);
  const moves={};
  if(game && viewer && !game.choice) for(const card of viewer.treasures.concat(viewer.roomItems||[])) {
    const options=abilities(room,viewer,card,slug(card));
    if(options) moves[card.id]=options.map(({id,label,cost,disabled})=>({id,label,cost,disabled}));
  }
  return {
    id: room.id,
    name: room.name,
    bonusEnabled:!!room.bonusEnabled, hostId: room.hostId, revision:room.revision,
    status: game ? (game.winner ? 'finished' : 'playing') : 'lobby',
    maxPlayers: room.maxPlayers,
    expansions: room.expansions,
    expansionLabels: room.expansions.map((set) => expansionLabels[set]?.label || set),
    players: room.players.map((player) => ({
      id: player.id, name: player.name, color: player.color, connected: player.connected, bot:Boolean(player.bot),
      character: publicCard(player.character), startingItem: publicCard(player.startingItem),
      coins: player.coins, souls: player.souls, hp: player.hp, maxHp: player.maxHp, attack: player.attack,
      handLimit:handLimit(player), handCount: player.hand.length, hand: player.id === viewerId ? player.hand.map(publicCard) : undefined,
      curses: (player.curses || []).map(publicCard),
      treasures: player.treasures.map(publicCard),
      activeItems: player.treasures.filter((card) => card.id !== player.startingItem?.id && (card.itemKind || itemKind(card)) === 'active').map(publicCard),
      passiveItems: player.treasures.filter((card) => card.id !== player.startingItem?.id && (card.itemKind || itemKind(card)) !== 'active').map(publicCard),
      characterCharged: player.characterCharged,
      itemCharged: player.itemCharged, damageProtection: player.damageProtection || 0, unlimitedLoot:!!player.unlimitedLoot, extraLoot: player.extraLoot, lootPlayed: player.lootPlayed,
      attackMade: player.attackMade, attacksMade: player.attacksMade || 0, extraAttacks: player.extraAttacks || 0, purchaseMade: player.purchaseMade, canPurchase:canPurchase(player), unlimitedAttacks:bumLevel(player)>=25, dead: Boolean(player.dead), deathPending: Boolean(player.deathPending)
    })),
    game: game ? {
      bonusSouls:game.bonusSouls.filter(t=>!t.claimed).map(publicCard),
      choice:game.choice ? {playerId:game.choice.playerId,kind:game.choice.kind,
        ...(game.choice.playerId===viewerId ? {
          cards:game.choice.cards.map(publicCard),
          rolls:game.choice.deck?.rolls && ['classic','eventTarget'].includes(game.choice.kind)?game.choice.deck.rolls:undefined,
          badge:game.choice.kind==='patch'?game.choice.deck:undefined,
          firstTarget:game.choice.kind==='eventTarget'?game.choice.deck.first?.id:undefined,
          targets:game.choice.kind==='eventTarget'?game.choice.deck.targets.map(t=>t.id):undefined,
          event:game.choice.kind==='eventTarget'?game.choice.deck.k:undefined,
          selected:game.choice.order.map(publicCard),
          deck:game.choice.kind==='order' ? game.choice.deck : undefined
        } : {})} : null,
      topTreasure:viewer && viewer===activePlayer(room) && has(viewer,'theres_options')?publicCard(game.treasureDeck[0]):undefined,
      shopPrice:priceOf(game,activePlayer(room),'shop'), deckPrice:priceOf(game,activePlayer(room),'deck'),
      trinity:protectedTurn(room,viewer), mustAttack:mustAttack(room), deckAttacks:mandatoryDeck(room), forcedMonster:requiredAttack(room)?.id, silence:game.silence, freeShop:!!game.freeShop, goldKey:!!activePlayer(room).goldKey, phase: game.phase, turn: game.turn, activePlayerIndex: game.activePlayerIndex,
      shop: game.shop.map(publicCard), activeMonsters: game.activeMonsters.map(publicMonster),
      moves, itemRooms:game.itemRooms.map(publicCard), marked:game.marked,
      markerTargets:markerTargets(room).map(o=>({card:publicCard(o.card),amount:o.amount,
        label:o.effect?'В стеке · '+o.effect.sourceName:markerLabels[slug(o.card)]})),
      roomCandidates:roomCandidates(room).map(t=>({card:publicCard(t),owner:room.players.find(p=>p.treasures.includes(t))?.name||'Магазин'})),
      activeRoom: publicCard(game.activeRoom), lastRoll: game.lastRoll, combat: game.combat,
      stack: game.stack.map(publicStackEffect), priorityPlayerId: room.players[game.priorityPlayerIndex]?.id || null,
      passedPlayers: game.passedPlayers.map((id) => room.players.find((player) => player.id === id)?.name || id),
      winner: game.winner ? { id: game.winner.id, name: game.winner.name } : null,
      slots: { shop: game.shopSlots, monsters: game.monsterSlots },
      decks: { loot: game.lootDeck.length, treasure: game.treasureDeck.length, monster: game.monsterDeck.length, room: game.roomDeck.length },
      log: game.log
    } : null
  };
}

function roomSummary(room) {
  return { id: room.id, name: room.name, players: room.players.length, maxPlayers: room.maxPlayers, status: room.game ? (room.game.winner ? 'finished' : 'playing') : 'lobby', expansions: room.expansions.map((set) => expansionLabels[set]?.label || set), host: room.players.find((p) => p.id === room.hostId)?.name || 'хост' };
}

function broadcast(room) {
  const listeners = streams.get(room.id) || new Set();
  for (const listener of listeners) {
    listener.res.write(`event: state\ndata: ${JSON.stringify(serializeRoom(room, listener.playerId))}\n\n`);
  }
}

function broadcastRoomList() {
  const data = JSON.stringify([...rooms.values()].map(roomSummary).filter((room) => room.status !== 'finished'));
  for (const listener of allRoomListListeners) listener.write(`event: rooms\ndata: ${data}\n\n`);
}
const allRoomListListeners = new Set();

function parseJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (error) { reject(error); } });
    req.on('error', reject);
  });
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function cleanName(value) { return String(value || '').trim().replace(/[<>]/g, '').slice(0, 24) || 'Безымянный'; }

async function handleApi(req, res, pathname, url) {
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'basement-table', rooms: rooms.size });
  }
  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, { expansions: availableSets.map((id) => ({ id, label: expansionLabels[id]?.label || id, note: expansionLabels[id]?.note || '', required: id === 'Base Game V2', cardCount: allCards.filter((card) => card.set === id).length })) });
  }
  if (req.method === 'GET' && pathname === '/api/rooms') return sendJson(res, 200, [...rooms.values()].map(roomSummary).filter((room) => room.status !== 'finished'));
  if (req.method === 'GET' && pathname.match(/^\/api\/rooms\/[^/]+$/) && pathname !== '/api/rooms/stream') {
    const roomId = pathname.split('/')[3].toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return sendJson(res, 404, { error: 'Комната не найдена' });
    const playerId = url.searchParams.get('playerId');
    if (!authorized(req, room.players.find(p => p.id === playerId))) return sendJson(res, 403, { error: 'Игрок не найден' });
    return sendJson(res, 200, { room: serializeRoom(room, playerId) });
  }
  if (req.method === 'GET' && pathname === '/api/rooms/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    allRoomListListeners.add(res);
    res.write(`event: rooms\ndata: ${JSON.stringify([...rooms.values()].map(roomSummary).filter((room) => room.status !== 'finished'))}\n\n`);
    req.on('close', () => allRoomListListeners.delete(res));
    return;
  }
  if (req.method === 'POST' && pathname === '/api/rooms') {
    const body = await parseJson(req);
    const selected = Array.isArray(body.expansions) ? body.expansions.filter((id) => availableSets.includes(id)) : [];
    const expansions = ['Base Game V2', ...Array.from(new Set(selected)).filter((id) => id !== 'Base Game V2')];
    const roomId = uniqueRoomId();
    const playerId = safeId('p-');
    const room = { revision:0, id: roomId, name: cleanName(body.name) || 'Подвал без названия', hostId: playerId, maxPlayers: Math.min(4, Math.max(1, Math.floor(Number(body.maxPlayers)) || 4)), expansions, players: [basePlayer(playerId, cleanName(body.playerName), '#e86e42')], game: null };
    rooms.set(roomId, room);
    streams.set(roomId, new Set());
    broadcastRoomList();
    issueSession(res, room.players.find(p => p.id === playerId));
    return sendJson(res, 201, { room: serializeRoom(room, playerId), playerId });
  }
  if (req.method === 'POST' && pathname.match(/^\/api\/rooms\/[^/]+\/join$/)) {
    const roomId = pathname.split('/')[3].toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return sendJson(res, 404, { error: 'Комната не найдена' });
    const body = await parseJson(req);
    if (room.game) return sendJson(res, 409, { error: 'Игра уже началась' });
    if (room.players.length >= room.maxPlayers) return sendJson(res, 409, { error: 'В комнате нет свободных мест' });
    const playerId = safeId('p-');
    const colors = ['#e86e42', '#5bc0be', '#d2a84e', '#b97cff'];
    room.players.push(basePlayer(playerId, cleanName(body.playerName), colors[room.players.length % colors.length]));
    broadcastRoomList();
    broadcast(room);
    issueSession(res, room.players.find(p => p.id === playerId));
    return sendJson(res, 201, { room: serializeRoom(room, playerId), playerId });
  }
  if (req.method === 'GET' && pathname.match(/^\/api\/rooms\/[^/]+\/events$/)) {
    const roomId = pathname.split('/')[3].toUpperCase();
    const room = rooms.get(roomId);
    if (!room) {
      res.writeHead(204);
      return res.end();
    }
    const playerId = url.searchParams.get('playerId');
    const player = room.players.find((item) => item.id === playerId);
    if (!authorized(req, player)) return sendJson(res,403,{error:'Нет доступа'});
    player.connected = true;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const listener = { res, playerId };
    streams.get(room.id).add(listener);
    publish(room);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 10000);
    res.on('close', () => {
      clearInterval(heartbeat);
      const connections = streams.get(room.id);
      connections.delete(listener);
      if ([...connections].some(c => c.playerId === playerId)) return;
      if (!room.players.includes(player) || !rooms.has(room.id)) {
        if (!connections.size && !rooms.has(room.id)) streams.delete(room.id);
        return;
      }
      player.connected = false;
      publish(room);
    });
    return;
  }
  if (req.method === 'POST' && pathname.match(/^\/api\/rooms\/[^/]+\/action$/)) {
    const roomId = pathname.split('/')[3].toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return sendJson(res, 404, { error: 'Комната не найдена' });
    const body = await parseJson(req);
    const player = room.players.find((p) => p.id === body.playerId);
    if (!player) return sendJson(res, 403, { error: 'Игрок не найден' });
    if (!authorized(req, player)) return sendJson(res, 403, {error:'Нет доступа'});
    if (body.type === 'abandon' && room.game && room.hostId===player.id && room.players.filter(p=>!p.bot).length===1) {
      clearTimeout(room.timer);
      rooms.delete(room.id);
      for(const listener of streams.get(room.id)) listener.res.end();
      broadcastRoomList();
      return sendJson(res,200,{left:true});
    }
    if (body.type === 'leaveLobby' && !room.game) {
      room.players = room.players.filter(p => p !== player);
      const human = room.players.find(p => !p.bot);
      if (!human) rooms.delete(room.id);
      else {
        if (room.hostId === player.id) room.hostId = human.id;
        room.revision++;
        publish(room);
      }
      broadcastRoomList();
      return sendJson(res, 200, {left:true});
    }
    if (room.players.some(p => !p.connected)) return sendJson(res, 409, {error:'Ожидаем подключения игроков'});
    if (body.revision !== room.revision) return sendJson(res, 409, {error:'Стол обновился, повторите действие'});
    try {
      applyAction(room, player, body);
      publish(room);
      return sendJson(res, 200, {room:serializeRoom(room, player.id)});
    } catch (error) { return sendJson(res, 400, { error: error.message }); }
  }
  return sendJson(res, 404, { error: 'Маршрут не найден' });
}

function protectedTurn(room,p) {
  return activePlayer(room)!==p && has(activePlayer(room),'trinity_shield');
}
function mustAttack(room) {
  const g=room.game,p=activePlayer(room);
  return !p.dead && !!(g.requiredCount || (!p.attacksMade && cursed(p,'blood_lust'))) &&
    !!(g.monsterDeck.length || g.monsterDiscard.length || g.activeMonsters.some(monsterCanBeAttacked));
}
function mandatoryDeck(room) {
  const g=room.game,p=activePlayer(room);
  return !p.dead && p.attacksMade<1+p.extraAttacks && (g.monsterDeck.length || g.monsterDiscard.length) ? g.deckAttacks||0 : 0;
}
function requiredAttack(room) {
  const g=room.game,p=activePlayer(room);
  if(mandatoryDeck(room) || !g.forcedMonster || p.attacksMade>=1+p.extraAttacks) return null;
  return g.activeMonsters.find(m=>m.id===g.forcedMonster && monsterCanBeAttacked(m));
}

function applyAction(room, player, body) {
    const payload = body.payload || {};
    const game = room.game;
    const current = game ? activePlayer(room) : null;

      const myIndex = playerIndex(room, player.id);
      const hasPriority = game && game.priorityPlayerIndex === myIndex;
      const stackEmpty = game && game.stack.length === 0;
      if(game && protectedTurn(room,player) && ['playLoot','activateItem'].includes(body.type)) throw new Error('Щит Троицы блокирует добычу и предметы в чужой ход');
      if (game?.silence && game.silence!==player.id && ['playLoot','activateItem','activateCharacter'].includes(body.type)) throw new Error('Розыгрыш заблокирован до конца хода');
      if (game?.winner) throw new Error('Партия завершена');
      if (body.type==='choose') {
        answerChoice(room,player,payload.index);
      } else if (game?.choice) throw new Error('Ожидаем решения игрока');
      else if(body.type==='toggleBonus') {
        if(game || room.hostId!==player.id) throw new Error('Только хост в лобби');
        room.bonusEnabled=!room.bonusEnabled;
      } else if (body.type === 'transferHost') {
        const next = room.players.find(p => p.id === payload.id && !p.bot && p.connected);
        if (!next || room.hostId !== player.id) throw new Error('Передача недоступна');
        room.hostId = next.id;
      } else if (body.type === 'addBot' || body.type === 'removeBot') {
        if (game || room.hostId !== player.id) throw new Error('Только хост в лобби');
        if (body.type === 'addBot') {
          if (room.players.length >= room.maxPlayers) throw new Error('Нет мест');
          room.players.push({...basePlayer(safeId('bot-'), 'Бот ' + (1 + room.players.filter(p => p.bot).length), '#84bb98'), bot:true});
        } else {
          const index = room.players.findLastIndex(p => p.bot);
          if (index < 0) throw new Error('Нет ботов');
          room.players.splice(index, 1);
        }
      } else if (body.type === 'start') {
        if (room.hostId !== player.id) throw new Error('Начать игру может хост');
        if (room.game) throw new Error('Игра уже идет');
        setupGame(room);
        room.startedAtRevision=room.revision+1;
      } else if (body.type === 'passPriority') {
        if (!game || !game.stack.length || !hasPriority) throw new Error('Сейчас у вас нет приоритета');
        if (!game.passedPlayers.includes(player.id)) game.passedPlayers.push(player.id);
        if (game.passedPlayers.length >= room.players.length) {
          resolveStackTop(room);
          if (!game.choice && game.stack.length && !game.winner) { game.priorityPlayerIndex = game.activePlayerIndex; game.passedPlayers = []; }
        } else {
          let next = (game.priorityPlayerIndex + 1) % room.players.length;
          while (game.passedPlayers.includes(room.players[next].id)) next = (next + 1) % room.players.length;
          game.priorityPlayerIndex = next;
        }
      } else if (body.type === 'activateCharacter') {
        if (!game || !hasPriority || !player.characterCharged || player.dead) throw new Error('Персонаж сейчас не может быть активирован');
        const clearShop=payload.mode==='clearShop';
        if(clearShop && (slug(player.character)!=='the_capricious' || !game.shop.length)) throw new Error('Нельзя сбросить товар');
        player.characterCharged = false;
        putOnStack(room, { kind: 'character', clearShop, playerId: player.id, sourceName: player.name });
      } else if (body.type === 'activateItem') {
        if (!game || !hasPriority || player.dead) throw new Error('Предмет сейчас нельзя активировать');
        validateTarget(room, payload.target);
        const item = player.treasures.concat(player.roomItems||[]).find((card) => card.id === payload.cardId && (card.itemKind || itemKind(card)) === 'active');
        if (!item) throw new Error('Активный предмет не найден');
        const moves=abilities(room,player,item,slug(item));
        if (!moves && item.charged === false) throw new Error('Предмет разряжен до начала следующего хода');
        const bound=moves?payAbility(game,player,item,moves,payload):bindTarget(room,player,item,payload.target);
        if(slug(item)==='contract_from_below') {
          const ids=payload.payment;
          if(!Array.isArray(ids) || ids.length!==2 || ids[0]===ids[1] ||
             ids.some(id=>!player.treasures.some(t=>t.id===id && !t.eternal)))
            throw new Error('Для оплаты нужны два разных невечных предмета');
          const payment=ids.map(id=>player.treasures.find(t=>t.id===id));
          for(const t of payment) destroyItem(room,player,t);
          if(game.winner) {room.revision++;return;}
        }
        if(!moves) item.charged = false;
        if(has(player,'shiny_rock')) grantCoins(player,1);
        putOnStack(room, { kind: 'item', playerId: player.id, sourceName: player.name, itemId: item.id, card: item, target: bound });
        for(const m of game.activeMonsters) if(slug(m)==='cursed_psy_horf' || (slug(m)==='gurdy_jr' && game.combat?.targetId===m.id && game.combat.playerId===player.id)) applyPlayerDamage(room,player,1);
      } else if (body.type === 'playLoot') {
        const lootWindow = game && (game.phase === 'action' || game.stack.length > 0);
        if (!lootWindow || !hasPriority || player.dead) throw new Error('Сейчас нельзя разыграть добычу');
        validateTarget(room, payload.target);
        const isCurrent = current.id === player.id;
        if (stackEmpty && !isCurrent) throw new Error('Играть добычу без стека может только активный игрок');
        if (!player.unlimitedLoot && player.lootPlayed >= Number(isCurrent) + player.extraLoot) throw new Error('Лимит добычи за этот ход уже использован');
        const index = payload.index; if (!Number.isInteger(index) || index < 0) throw new Error('Неверный номер карты'); const card = player.hand[index]; if (!card) throw new Error('Карта не найдена');
        const bound=bindTarget(room,player,card,payload.target);
        player.hand.splice(index, 1); player.lootPlayed += 1;
        const play={kind:'loot',playerId:player.id,sourceName:player.name,card,target:bound};
        putOnStack(room,play);
        if(player.duplicateLoot && !['trinket','ambush'].includes(lootRule(card).kind)) {
          player.duplicateLoot=false;
          putOnStack(room,{...play,copy:true});
        }
      } else if (body.type === 'buy' || body.type === 'buyDeck') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || !canPurchase(player) || player.dead) throw new Error('Покупка сейчас недоступна');
        const price=priceOf(game,player,body.type==='buy'?'shop':'deck');
        if (player.coins < price) throw new Error('Нужно '+price+'¢');
        if (body.type === 'buy') {
          const index=payload.index;
          if (!Number.isInteger(index) || index<0) throw new Error('Неверный номер карты');
          const card = game.shop[index]; if (!card) throw new Error('Предмет не найден');
          player.purchaseMade = true;player.purchases=(player.purchases||0)+1;
          putOnStack(room, { kind: 'purchase', playerId: player.id, sourceName: player.name, source: 'shop', index, cardId:card.id, cardName: card.name });
        } else {
          if (!game.treasureDeck.length && !game.treasureDiscard.length) throw new Error('Колода сокровищ пуста');
          player.purchaseMade = true;player.purchases=(player.purchases||0)+1;
          putOnStack(room, { kind: 'purchase', playerId: player.id, sourceName: player.name, source: 'deck', cardName: 'верх колоды' });
        }
      } else if (body.type === 'attack') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || game.phase !== 'action' || (bumLevel(player)<25 && !(player.goldKey && payload.target==='deck') && (player.attacksMade || 0) >= 1 + (player.extraAttacks || 0)) || player.dead) throw new Error('Атака сейчас недоступна');
        if (payload.target !== 'deck' && (!Number.isInteger(payload.target) || payload.target < 0)) throw new Error('Неверная цель');
        const index = payload.target === 'deck' ? -1 : payload.target;
        const monster = index === -1 ? null : game.activeMonsters[index];
        const forced=requiredAttack(room);
        if(mandatoryDeck(room) && index!==-1) throw new Error('Засада · атакуйте колоду монстров');
        if(forced && forced!==monster) throw new Error('Сначала атакуйте «'+forced.name+'»');
        if (index !== -1 && !monster) throw new Error('Монстр не найден');
        if (monster && !monsterCanBeAttacked(monster)) throw new Error('Этого монстра нельзя атаковать напрямую');
        if(index===-1 && mandatoryDeck(room)) game.deckAttacks--;
        else game.forcedMonster=null;
        player.attacksMade = (player.attacksMade || 0) + 1;
        if(game.requiredCount) game.requiredCount--;
        player.attackMade = true;
        if(has(player,'bobs_brain')) afterChoice(room,()=>{
          const n=die();
          addLog(room,'Мозг Боба · бросок '+n);
          if(n<=2) pickTarget(room,player,'brainMonster',[...game.activeMonsters]);
          else if(n<=4) pickTarget(room,player,'brainPlayer',room.players.filter(p=>!p.dead));
          else applyPlayerDamage(room,player,1);
        });
        putOnStack(room, { kind: 'attackDeclaration', playerId: player.id, sourceName: player.name, target: index === -1 ? 'deck' : 'active', targetId: monster?.id, targetName: monster?.name || 'верхняя карта колоды монстров' });
      } else if (body.type === 'endTurn') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || game.phase !== 'action' || game.combat) throw new Error('Сейчас нельзя завершить ход: сначала разрешите стек и бой');
        if(mustAttack(room) || mandatoryDeck(room) || requiredAttack(room)) throw new Error('Сначала выполните обязательную атаку');
        putOnStack(room,{kind:'endDeclaration',playerId:player.id,sourceName:player.name});
      } else throw new Error('Неизвестное действие');
      if(room.game && ['choose','start','playLoot'].includes(body.type)) syncBonuses(room);
      if(room.game && body.type!=='passPriority') checkBonuses(room);
      if(room.game?.winner) finishGame(room,room.game.winner);
      else if(room.game) resumeDecisions(room);
      validateRoomState(room);
      room.revision++;
}

function botMove(room, player) {
  const game = room.game;
  if (game.choice) {
    const c=game.choice;
    if(c.kind==='eventTarget' && c.deck.k==='pestilence') {
      const targets=c.deck.targets;
      const best=targets.find(t=>t!==player && t.hp===1 && t!==c.deck.first)
        ||targets.find(t=>t!==player)||player;
      return {type:'choose',payload:{index:targets.indexOf(best)}};
    }
    if(c.kind==='lostCoin') return {type:'choose',payload:{index:Number(activePlayer(room)===player)}};
    if(['restock','coverSlot','spider','swapMine','razor'].includes(c.kind)) return {type:'choose',payload:{index:-1}};
    if(c.kind==='heart') return {type:'choose',payload:{index:1}};
    if(c.kind==='recharge') return {type:'choose',payload:{index:c.cards.findIndex(t=>player.treasures.includes(t))}};
    if(c.kind==='curse') return {type:'choose',payload:{index:(game.activePlayerIndex+1)%room.players.length}};
    if(c.kind==='deal') return {type:'choose',payload:{index:player.hp>1?1:0}};
    if(c.kind==='deeper') return {type:'choose',payload:{index:-1}};
    if(c.kind==='exchange') return {type:'choose',payload:{index:c.cards.findIndex(card=>lootRule(card).kind==='manual')}};
    const lessUseful=c.cards.findIndex(card=>card.category==='loot' && lootRule(card).kind==='manual');
    return {type:'choose',payload:{index:['discard','penalty'].includes(c.kind) && lessUseful>=0?lessUseful:0}};
  }
  if (game.stack.length) {
    const effect=game.stack.at(-1);
    if(!player.dead && !protectedTurn(room,player) && (!game.silence || game.silence===player.id) && effect.kind==='loot' &&
       effect.playerId===player.id && player.lootPlayed<Number(activePlayer(room)===player)+player.extraLoot) {
      const index=player.hand.findIndex(card=>slug(card)==='magic_marker');
      if(index>=0 && markerTargets(room).some(o=>o.effect===effect && o.amount<6))
        return {type:'playLoot',payload:{index,target:{cardId:effect.card.id,value:1}}};
    }
    if (!protectedTurn(room,player) && (!game.silence || game.silence===player.id) && effect.kind==='attackRoll' && effect.playerId===player.id) {
      const m=topMonster(room,game.combat);
      if (m && effect.roll<m.evasion && player.startingItem?.charged) {
        const key=slug(player.startingItem);
        if (key==='the_d6' || (key==='book_of_belial' && effect.roll+1===m.evasion))
          return {type:'activateItem',payload:{cardId:player.startingItem.id,target:{value:1}}};
      }
    }
    return {type:'passPriority'};
  }
  if (!player.dead) {
    if ((player.coins >= priceOf(game,player,'shop')) && canPurchase(player) && game.shop.length) return {type:'buy',payload:{index:0}};
    const canPlay = !game.silence || game.silence===player.id;
    if(canPlay) {
      const pennies=game.itemRooms.find(item=>slug(item)==='sack_of_pennies' && item.charged!==false);
      if(pennies) return {type:'activateItem',payload:{cardId:pennies.id}};
    }
    if (canPlay && (player.unlimitedLoot || player.lootPlayed < 1+player.extraLoot)) {
      const index = player.hand.findIndex(card => !['marker','roomItem','ambush','manual','setRoll','reroll','temperance','cancel','trade','judgement','death','end','escape','joker','spades','copy'].includes(lootRule(card).kind));
      if (index >= 0) {
        const rule = lootRule(player.hand[index]);
        const payload = {index};
        if (['bomb', 'damage', 'kill'].includes(rule.kind)) {
          const targets = [...game.activeMonsters].sort((a,b) => b.souls - a.souls || a.hp - b.hp);
          const target = targets.find(m => rule.kind === 'kill' || m.hp <= rule.amount) || targets[0];
          if (target) payload.target = {monsterId:target.id};
        }
        return {type:'playLoot',payload};
      }
      const keyIndex=player.hand.findIndex(c=>slug(c)==='cracked_key');
      if(keyIndex>=0) {
        const item=roomCandidates(room).find(t=>!player.treasures.includes(t) &&
          ['brimstone','breakfast','sack_of_pennies','dinner','meat','synthoil'].includes(slug(t)));
        if(item) return {type:'playLoot',payload:{index:keyIndex,target:{cardId:item.id}}};
      }
      const ambush=player.hand.findIndex(c=>slug(c)==='monster_card');
      const slot=ambushSlots(game)[0];
      if(ambush>=0 && slot && player.hp>=2 && game.monsterDeck.length)
        return {type:'playLoot',payload:{index:ambush,target:{monsterId:slot.id}}};
    }
    if (canPlay && player.characterCharged && player.hand.some(c=>['coins','bomb','soul','treasure'].includes(lootRule(c).kind))) return {type:'activateCharacter'};
    if ((player.attacksMade || 0) < 1 + (player.extraAttacks || 0)) {
      const forced=requiredAttack(room);
      if(mandatoryDeck(room)) return {type:'attack',payload:{target:'deck'}};
      if(forced) return {type:'attack',payload:{target:game.activeMonsters.indexOf(forced)}};
      // A hard boss can tie up both slots for many turns. Explore the deck instead.
      const cost = m => Math.ceil(m.hp / player.attack) * (m.evasion-1) * m.attack / Math.max(1,7-m.evasion);
      const targets = game.activeMonsters.filter(monsterCanBeAttacked)
        .filter(m=> cost(m)<=player.hp*2 || !game.monsterDeck.length)
        .sort((a,b) => b.souls - a.souls || cost(a)-cost(b));
      return {type:'attack',payload:{target:targets.length ? game.activeMonsters.indexOf(targets[0]) : 'deck'}};
    }
  }
  return {type:'endTurn'};
}

function publish(room) {
  broadcast(room);
  if (!room.game || room.game.winner || room.revision===room.startedAtRevision) broadcastRoomList();
  clearTimeout(room.timer);
  const player = room.players[room.game?.priorityPlayerIndex];
  if (!player?.bot || room.game.winner || room.players.some(p => !p.connected)) return;
  room.timer = setTimeout(() => {
    try {
      applyAction(room, player, botMove(room, player));
      publish(room);
    } catch (error) {
      console.error(error);
      addLog(room, 'Ошибка хода бота: ' + error.message);
      broadcast(room);
    }
  }, 450);
}

function issueSession(res, player) {
  player.secret = crypto.randomBytes(24).toString('hex');
  res.setHeader('Set-Cookie', 'seat_' + player.id + '=' + player.secret + '; HttpOnly; SameSite=Strict; Path=/api');
}

function authorized(req, player) {
  return player?.secret && req.headers.cookie?.split(/;\s*/).includes('seat_' + player.id + '=' + player.secret);
}

function serveStatic(req, res, pathname) {
  let filePath;
  if (pathname.startsWith('/cards/')) filePath = path.join(CARD_ROOT, pathname.slice('/cards/'.length).split('/').map(decodeURIComponent).join(path.sep));
  else filePath = path.join(PUBLIC_ROOT, pathname === '/' ? 'index.html' : pathname.replace(/^\//, ''));
  if (!filePath.startsWith(path.resolve(pathname.startsWith('/cards/') ? CARD_ROOT : PUBLIC_ROOT))) return sendJson(res, 403, { error: 'Forbidden' });
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) { if (!pathname.startsWith('/cards/')) return serveStatic(req, res, '/'); return sendJson(res, 404, { error: 'File not found' }); }
    const ext = path.extname(filePath).toLowerCase(); const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.json': 'application/json' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': ext === '.jpg' ? 'public, max-age=86400' : 'no-cache' }); fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try { if (url.pathname.startsWith('/api/')) await handleApi(req, res, url.pathname, url); else serveStatic(req, res, url.pathname); }
  catch (error) { sendJson(res, 500, { error: error.message }); }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Порт ${PORT} уже занят. Закройте старый процесс или запустите сервер с другим портом: PORT=10001 npm start`);
    process.exitCode = 1;
    return;
  }
  throw error;
});
export { applyAction, botMove, basePlayer, serializeRoom, allCards, lootRule };
if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Basement Table listening on ${PORT}`));
