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
  'Base Game V2': { label: 'Базовая игра', note: 'обязательное ядро' },
  'Requiem': { label: 'Requiem', note: 'новые персонажи и комнаты' },
  'Requiem Warp Zone': { label: 'Requiem: Warp Zone', note: 'гостевые карты' },
  'Four Souls+ V2': { label: 'Four Souls+', note: 'дополнительные карты' },
  'Gold Box V2': { label: 'Gold Box', note: 'золотой набор' },
  'Summer of Isaac': { label: 'Summer of Isaac', note: 'летние промо' },
  'Anniversary': { label: 'Anniversary', note: '10-летие' },
  'Promos': { label: 'Promos', note: 'промо-карты' },
  'Tapeworm': { label: 'Tapeworm', note: 'ленточные черви' },
  'The Unboxing of Isaac': { label: 'The Unboxing of Isaac', note: 'анбоксинг' },
  'Alt Art': { label: 'Alt Art', note: 'альтернативные арты' },
  'Nendoroid': { label: 'Nendoroid', note: 'коллекционные карты' },
  'Retro': { label: 'Retro', note: 'ретро-набор' },
  'Gish': { label: 'Gish', note: 'гостевые карты' },
  'G-Fuel': { label: 'G-Fuel', note: 'гостевые карты' },
  'Target': { label: 'Target', note: 'эксклюзив' },
  'YouTooz': { label: 'YouTooz', note: 'гостевые карты' },
  'The Legend of Bum-Bo': { label: 'The Legend of Bum-Bo', note: 'гостевые карты' },
  'Dick Knots': { label: 'Dick Knots', note: 'гостевая карта' },
  'Challenges': { label: 'Challenges', note: 'испытания' }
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
      if (!category || !set) continue;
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
const availableSets = [...new Set(allCards.map((card) => card.set))]
  .filter((set) => set === 'Base Game V2' || allCards.filter((card) => card.set === set).length >= 20)
  .sort((a, b) => {
  if (a === 'Base Game V2') return -1;
  if (b === 'Base Game V2') return 1;
  return a.localeCompare(b);
  });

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

function cardStats(card, index = 0) {
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, 'е');
  const known = {
    'хорф': { maxHp: 1, hp: 1, evasion: 4, attack: 1, reward: 3, souls: 1 },
    'зевака': { maxHp: 2, hp: 2, evasion: 4, attack: 1, reward: 3, souls: 1 },
    'алчность': { maxHp: 3, hp: 3, evasion: 4, attack: 1, reward: 9, souls: 1 },
    'жадность': { maxHp: 3, hp: 3, evasion: 4, attack: 1, reward: 9, souls: 1 },
    'мама!': { maxHp: 5, hp: 5, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 1 },
    'сатана!': { maxHp: 6, hp: 6, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 2 },
    'оно живое!': { maxHp: 6, hp: 6, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 1 },
    'сердце мамы!': { maxHp: 6, hp: 6, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 1 },
    'мега сатана!': { maxHp: 8, hp: 8, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 2 },
    'ультра алчность!': { maxHp: 9, hp: 9, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 2 },
    'зверь': { maxHp: 8, hp: 8, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 2 },
    'делирий': { maxHp: 7, hp: 7, evasion: 4, attack: 1, reward: 0, souls: 2, treasures: 2 },
    'агнец': { maxHp: 6, hp: 6, evasion: 4, attack: 2, reward: 0, souls: 2, treasures: 2 }
  };
  const exact = Object.entries(known).find(([key]) => name === key || name.startsWith(`${key} `));
  if (exact) return { ...exact[1], ruleSource: 'card' };
  const parsed = statValuesFromText(card);
  const hash = [...card.id].reduce((sum, char) => sum + char.charCodeAt(0), index * 17);
  const text = cardText(card).toLowerCase().replace(/ё/g, 'е');
  const soulValue = Number(text.match(/(?:\+|получи\D{0,6})([12])\s*душ/)?.[1] || 0);
  const treasureValue = Number(text.match(/(?:\+|получи\D{0,6})([12])\s*сокров/)?.[1] || 0);
  const normalizeHp = (value) => value >= 10 && value <= 99 ? Math.floor(value / 10) : value;
  const hp = Math.max(1, Math.min(12, normalizeHp(parsed?.[0] || 1)));
  const evasion = Math.max(2, Math.min(6, parsed?.[1] || 3 + (hash % 3)));
  const attack = Math.max(1, Math.min(5, parsed?.[2] || 1 + (hash % 2)));
  return {
    maxHp: hp,
    hp,
    evasion,
    attack,
    reward: Number(text.match(/(\d{1,2})\s*[¢сc]/)?.[1] || 0),
    souls: soulValue || 1,
    treasures: treasureValue,
    ruleSource: 'fallback'
  };
}

function isMonsterEvent(card) {
  if (card?.category !== 'monsters') return false;
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, 'е').trim();
  const eventNames = new Set([
    'алчность!', 'засада!', 'xl этаж!', 'улучшение магазина!', 'натиск боссов!', 'натиск жмотиков!',
    'не голодай!', 'предательство!', 'сбой игры!', 'секретная комната!', 'слив!', 'я ошибка!',
    'я узрел вечность!', 'яма-ловушка!', 'двойное сокровище!', 'золотая тролль-бомба!',
    'горячая картошка!', 'испытание трамваем!', 'qwop!', 'баллос!', 'джейвон!', 'лавочник!',
    'люк!', 'мамина тень!', 'самозванец!', 'херовый узел!'
  ]);
  const bossNames = new Set(['мама!', 'сатана!', 'оно живое!', 'сердце мамы!', 'мега сатана!', 'ультра алчность!']);
  if (bossNames.has(name)) return false;
  if (eventNames.has(name)) return true;
  if (/^(проклятие|золотой сундук|темный сундук|тёмный сундук|сундук|сделка с дьяволом|секретная комната)/.test(name)) return true;
  if (!name.endsWith('!')) return false;
  const text = cardText(card).toLowerCase().replace(/ё/g, 'е');
  return !/(?:когда это умирает|когда это получает|пока у этого|когда атак|монстры имеют)/.test(text) && !statValuesFromText(card);
}

function lootRule(card) {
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
  const text = cardText(card);
  return { kind: 'manual', text: text ? `прочитать эффект: ${text.slice(0, 210)}${text.length > 210 ? '…' : ''}` : 'прочитать текст карты; уникальный эффект требует ручного разрешения' };
}

function itemKind(card) {
  if (!card || !['treasures', 'startingItems'].includes(card.category)) return null;
  if (card.category === 'startingItems') return 'active';
  const text = cardText(card).toLowerCase().replace(/ё/g, 'е');
  const activeHints = /d6|куб|брось|бросить|активируй|активировать|перезаряди|перезарядить|потрать|бомб|книга|нож|меч|сера|бримстоун|тело|дубин|кост|батар|карта|перо|корона|перчат|пульт|магнит|телефон|машин/i;
  return activeHints.test(`${card.name} ${text}`) ? 'active' : 'passive';
}

function publicCard(card) {
  if (!card) return null;
  return { id: card.id, name: card.name, set: card.set, category: card.category, asset: card.asset, itemKind: card.itemKind || itemKind(card), charged: card.charged, effectHint: card.category === 'loot' ? lootRule(card).text : card.category === 'monsters' ? monsterRule(card).text : undefined, effectText: cardText(card) || undefined };
}

function publicMonster(monster) {
  if (!monster) return null;
  return { ...publicCard(monster), maxHp: monster.maxHp, hp: monster.hp, evasion: monster.evasion, attack: monster.attack, reward: monster.reward, souls: monster.souls, treasures: monster.treasures || 0, ruleSource: monster.ruleSource || 'fallback' };
}

function basePlayer(id, name, color) {
  return { id, name, color, character: null, startingItem: null, hand: [], treasures: [], curses: [], coins: 3, souls: 0, hp: 2, maxHp: 2, attack: 1, dead: false, deathPending: false, diedThisTurn: false, characterCharged: false, itemCharged: true, extraLoot: 0, lootPlayed: 0, attackMade: false, purchaseMade: false, connected: true };
}

function chooseStartingItem(character, startingItems) {
  const preferred = {
    'Исаак': 'D6', 'Мэгги': 'Ням-сердце', 'Иуда': 'Книга Белиала', 'Каин': 'Ловкость рук',
    'Лазарь': 'Лохмотья Лазаря', 'Лилит': 'Инкуб', 'Самсон': 'Жажда крови', 'Синий малыш': 'Вечно одинокий',
    'Забытый': 'Кость'
  }[character?.name];
  return startingItems.find((item) => item.name === preferred) || startingItems[Math.floor(Math.random() * startingItems.length)];
}

function characterStats(character) {
  const name = String(character?.name || '').toLowerCase().replace(/ё/g, 'е');
  const known = { 'исаак': [2, 1], 'мэгги': [2, 1], 'иуда': [2, 1], 'каин': [2, 1], 'лазарь': [2, 1], 'ева': [2, 1], 'лилит': [2, 1], 'синий малыш': [2, 1], 'забытый': [2, 1], 'эдем': [2, 1], 'самсон': [2, 1] };
  const exact = known[name];
  if (exact) return { maxHp: exact[0], attack: exact[1], ruleSource: 'character' };
  const parsed = statValuesFromText(character);
  return { maxHp: Math.max(1, Math.min(4, parsed?.[0] || 2)), attack: Math.max(1, Math.min(3, parsed?.[1] || 1)), ruleSource: parsed ? 'ocr' : 'fallback' };
}

function setupGame(room) {
  const sets = room.expansions;
  const characters = shuffle(cardsForSets(sets, 'characters'));
  const startingItems = cardsForSets(sets, 'startingItems');
  const loot = shuffle(cardsForSets(sets, 'loot'));
  const treasures = shuffle(cardsForSets(sets, 'treasures'));
  const monsters = shuffle(cardsForSets(sets, 'monsters'));
  const roomsDeck = shuffle(cardsForSets(sets, 'rooms'));
  room.game = {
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
    const startingItem = chooseStartingItem(character, startingItems);
    player.startingItem = startingItem ? { ...startingItem, itemKind: 'active', charged: true } : null;
    player.hand = [loot.shift(), loot.shift(), loot.shift()].filter(Boolean);
    player.treasures = player.startingItem ? [player.startingItem] : [];
    player.coins = 3;
    player.souls = 0;
    const stats = characterStats(character);
    player.hp = stats.maxHp;
    player.maxHp = stats.maxHp;
    player.attack = stats.attack;
    player.baseAttack = stats.attack;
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
  room.game.activeMonsters = Array.from({ length: room.game.monsterSlots }, () => drawMonsterCard(room)).filter(Boolean);
  refill(room);
  beginTurn(room);
  room.game.log.unshift({ id: safeId('log-'), tone: 'system', text: `Игра началась. Ход игрока ${room.players[0]?.name || ''}.` });
}

function refill(room) {
  const game = room.game;
  while (game.shop.length < game.shopSlots) {
    const card = drawTreasureCard(room);
    if (!card) break;
    if (card) game.shop.push({ ...card, itemKind: itemKind(card), charged: true });
  }
  while (game.activeMonsters.length < game.monsterSlots && game.monsterDeck.length) {
    const card = drawMonsterCard(room);
    if (card) game.activeMonsters.push(card);
    else break;
  }
}

function resolveMonsterEvent(room, card) {
  const game = room.game;
  const name = String(card?.name || '').toLowerCase().replace(/ё/g, '');
  const text = cardText(card).toLowerCase().replace(/ё/g, '');
  if (name.startsWith('проклятие')) {
    const player = activePlayer(room);
    player.curses.push(card);
    addLog(room, `Проклятие «${card.name}» получает ${player.name}.`, 'bad');
    return;
  }
  const monsterSlots = text.match(/расширь слоты.{0,14}монстров[^0-9]{0,8}(?:на\s*)?(\d+)/);
  const shopSlots = text.match(/расширь слоты.{0,14}магазин[^0-9]{0,8}(?:на\s*)?(\d+)/);
  if (monsterSlots) game.monsterSlots += Number(monsterSlots[1]);
  if (shopSlots) game.shopSlots += Number(shopSlots[1]);
  if (name.startsWith('алчность')) {
    const highest = Math.max(...room.players.map((player) => player.coins), 0);
    room.players.filter((player) => player.coins === highest).forEach((player) => { player.coins = 0; });
    addLog(room, `Событие «${card.name}»: игроки с наибольшим количеством монет сбрасывают все свои монеты.`, 'bad');
  } else {
    const changes = [];
    if (monsterSlots) changes.push(`слоты монстров +${monsterSlots[1]}`);
    if (shopSlots) changes.push(`слоты магазина +${shopSlots[1]}`);
    addLog(room, changes.length ? `Событие «${card.name}»: ${changes.join(', ')}.` : `Событие «${card.name}» раскрыто. Прочитайте текст карты и разрешите его вручную.`, 'system');
  }
  if (text.includes('дополнительн') && text.includes('атак')) {
    const player = activePlayer(room);
    player.extraAttacks = (player.extraAttacks || 0) + 1;
    addLog(room, `Событие «${card.name}»: активный игрок получает дополнительную атаку.`, 'system');
  }
  game.monsterDiscard.push(card);
}

function drawMonsterCard(room) {
  const game = room.game;
  if (!game.monsterDeck.length && game.monsterDiscard.length) game.monsterDeck = shuffle(game.monsterDiscard.splice(0));
  while (game.monsterDeck.length) {
    const card = game.monsterDeck.shift();
    if (isMonsterEvent(card)) {
      resolveMonsterEvent(room, card);
      if (!game.monsterDeck.length && game.monsterDiscard.length) game.monsterDeck = shuffle(game.monsterDiscard.splice(0));
      continue;
    }
    return { ...card, ...cardStats(card, game.activeMonsters.length) };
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
  if (name.includes('скакун') && roll === 1) return monster.attack * 2;
  return monster.attack + bonus;
}

function monsterCanBeAttacked(monster) {
  const text = cardText(monster).toLowerCase().replace(/ё/g, 'е');
  return !/не может быть атакован|не может быть атаковано|нельзя атаковать/.test(text);
}

function applyPlayerDamage(room, player, amount, reason = 'получает урон') {
  if (!player || amount <= 0 || player.dead || player.deathPending) return 0;
  const blocked = Math.min(player.damageProtection || 0, amount);
  if (blocked) player.damageProtection -= blocked;
  const damage = amount - blocked;
  const previousHp = player.hp;
  player.hp = Math.max(0, player.hp - damage);
  if (blocked) addLog(room, `${player.name} предотвращает ${blocked} урона эффектом защиты.`, 'good');
  if (damage) addLog(room, `${player.name} ${reason}: −${damage} HP.`, 'bad');
  if (player.hp <= 0 && !player.deathPending && !player.diedThisTurn) {
    player.deathPending = true;
    player.pendingDeathHp = previousHp;
    putOnStack(room, { kind: 'playerDeath', playerId: player.id, sourceName: player.name, previousHp });
    addLog(room, `${player.name} получает смертельный урон; смерть помещена в стек.`, 'bad');
  }
  return damage;
}

function damageMonster(room, monster, amount, sourceName = 'эффект') {
  if (!monster || amount <= 0) return;
  monster.hp = Math.max(0, monster.hp - amount);
  addLog(room, `${sourceName} наносит «${monster.name}» ${amount} урона.`, 'good');
  if (monster.hp <= 0) resolveMonsterDeath(room, monster);
}

function resolveItemEffect(room, player, item, target = null) {
  const game = room.game;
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
    if (coins) player.coins += Number(coins[1]);
    if (damage) {
      const monster = selectedMonster(game, target);
      if (monster) damageMonster(room, monster, Number(damage[1]), `${player.name} применяет «${item.name}»`);
    }
    if (heal) player.hp = Math.min(player.maxHp, player.hp + Number(heal[1]));
    addLog(room, `${player.name} активирует «${item.name}».${draw || coins || damage || heal ? '' : ' Уникальный текст эффекта требует выбора цели.'}`, draw || coins || damage || heal ? 'good' : 'system');
  }
}

function resolveMonsterDamageTrigger(room, monster, player, amount) {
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

function resolveLootEffect(room, player, card, target = null) {
  const game = room.game;
  const rule = lootRule(card);
  if (rule.kind === 'coins') player.coins += rule.amount;
  else if (rule.kind === 'heal') player.hp = Math.min(player.maxHp, player.hp + rule.amount);
  else if (rule.kind === 'shield') {
    const targetPlayer = selectedPlayer(room, player, target);
    if (targetPlayer && !targetPlayer.dead) {
      targetPlayer.damageProtection = Math.max(targetPlayer.damageProtection || 0, rule.amount);
      if (targetPlayer.deathPending) {
        targetPlayer.hp = Math.max(1, targetPlayer.pendingDeathHp || 1);
        targetPlayer.deathPending = false;
        targetPlayer.damageProtection = 0;
        game.stack = game.stack.filter((effect) => !(effect.kind === 'playerDeath' && effect.playerId === targetPlayer.id));
        addLog(room, `${targetPlayer.name} предотвращает смертельный урон картой «${card.name}».`, 'good');
      }
      addLog(room, `${targetPlayer.name} получает защиту от следующих ${rule.amount} единиц урона.`, 'good');
    }
  }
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
    if (roll <= 2) player.coins += 4;
    else if (roll <= 4) player.coins += 7;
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
    else if (roll <= 5) player.coins += 7;
    else {
      const treasure = drawTreasureCard(room);
      if (treasure) player.treasures.push({ ...treasure, itemKind: itemKind(treasure) || 'passive', charged: true });
    }
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll === 1 ? 'bad' : 'good');
  } else if (rule.kind === 'chest') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll <= 2) drawLoot(room, player, nameIncludes(card, 'золотой') ? 0 : 1);
    else if (roll <= 4) {
      if (nameIncludes(card, 'золотой')) player.coins += 5;
      else drawLoot(room, player, 2);
    } else if (nameIncludes(card, 'тёмный') || nameIncludes(card, 'темный')) applyPlayerDamage(room, player, 2, 'получает урон от сундука');
    else if (nameIncludes(card, 'золотой')) player.coins += 7;
    else player.coins += 6;
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, 'good');
  } else if (rule.kind === 'wheel') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll === 1) player.coins += 1;
    else if (roll === 2) applyPlayerDamage(room, player, 2, 'получает урон от колеса фортуны');
    else if (roll === 3) drawLoot(room, player, 3);
    else if (roll === 4) player.coins = Math.max(0, player.coins - 4);
    else if (roll === 5) player.coins += 5;
    else if (game.treasureDeck.length || game.treasureDiscard.length) {
      const treasure = drawTreasureCard(room);
      player.treasures.push({ ...treasure, itemKind: itemKind(treasure) || 'passive', charged: true });
    }
    addLog(room, `${player.name} бросает кубик для «${card.name}»: ${roll}.`, roll === 2 || roll === 4 ? 'bad' : 'good');
  } else if (rule.kind === 'blank-rune') {
    const roll = 1 + Math.floor(Math.random() * 6);
    game.lastRoll = roll;
    if (roll === 1) game.activeMonsters.forEach((monster) => { monster.reward += 1; });
    else if (roll === 2) room.players.forEach((other) => drawLoot(room, other, 2));
    else if (roll === 3) [...game.activeMonsters].forEach((monster) => damageMonster(room, monster, 3, card.name));
    else if (roll === 4) room.players.forEach((other) => { other.coins += 4; });
    else if (roll === 5) room.players.forEach((other) => drawLoot(room, other, 1));
    else [...game.activeMonsters].forEach((monster) => { monster.hp = Math.max(0, monster.hp - 6); if (monster.hp <= 0) resolveMonsterDeath(room, monster); });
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
  if (target.playerId && !room.players.some((player) => player.id === target.playerId)) throw new Error('Цель-игрок не найдена');
}

function stackLabel(effect) {
  if (effect.kind === 'attackDeclaration') return `Атака: ${effect.targetName}`;
  if (effect.kind === 'attackRoll') return `Бросок атаки: ${effect.roll}`;
  if (effect.kind === 'combatDamage') return `Боевой урон: ${effect.amount}`;
  if (effect.kind === 'playerDamage') return `Урон игроку: ${effect.amount}`;
  if (effect.kind === 'playerDeath') return `Смерть: ${effect.sourceName}`;
  if (effect.kind === 'lootDraw') return `Добыча: ${effect.sourceName} берёт карту`;
  if (effect.kind === 'loot') return `Добыча: ${effect.card?.name || 'карта'}`;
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
  return room.game.activeMonsters.find((monster) => monster.id === combat?.targetId);
}

function beginTurn(room) {
  const game = room.game;
  const player = activePlayer(room);
  if (!player) return;
  game.phase = 'starting';
  game.endTurnRequested = false;
  game.combat = null;
  room.players.forEach((other) => {
    other.lootPlayed = 0;
    other.extraLoot = 0;
    other.attackMade = false;
    other.attacksMade = 0;
    other.purchaseMade = false;
    other.diedThisTurn = false;
  });
  player.characterCharged = true;
  player.itemCharged = true;
  player.treasures.forEach((card) => {
    if ((card.itemKind || itemKind(card)) === 'active') card.charged = true;
  });
  putOnStack(room, { kind: 'lootDraw', playerId: player.id, sourceName: player.name, amount: 1 }, game.activePlayerIndex);
}

function finishTurn(room) {
  const game = room.game;
  const player = activePlayer(room);
  game.phase = 'ending';
  for (const other of room.players) { other.hp = other.maxHp; other.dead = false; }
  for (const monster of game.activeMonsters) monster.hp = monster.maxHp;
  if (player.hand.length > 10) game.lootDiscard.push(...player.hand.splice(10));
  room.players.forEach((other) => {
    other.damageProtection = 0;
    other.attack = other.baseAttack || 1;
    other.deathPending = false;
    other.pendingDeathHp = null;
    other.diedThisTurn = false;
  });
  if (game.activeRoom && game.monsterKilledThisTurn && (game.roomDeck.length || game.roomDiscard.length)) { game.roomDiscard.push(game.activeRoom); game.activeRoom = drawRoomCard(room); }
  refill(room);
  game.activePlayerIndex = (game.activePlayerIndex + 1) % room.players.length;
  game.turn += 1;
  game.monsterKilledThisTurn = false;
  room.players.forEach((other) => { other.extraAttacks = 0; });
  clearStack(room);
  beginTurn(room);
  const next = activePlayer(room);
  addLog(room, `Ход переходит к ${next.name}. Он получает 1 карту добычи.`);
}

function resolvePlayerDeath(room, player) {
  const game = room.game;
  if (!player || player.dead || !player.deathPending) return;
  player.dead = true;
  player.deathPending = false;
  player.diedThisTurn = true;
  if (player.curses.length) {
    const curses = player.curses.splice(0);
    curses.forEach((curse) => {
      if (String(curse.name).toLowerCase().includes('потер')) player.souls = Math.max(0, player.souls - 1);
      game.monsterDiscard.push(curse);
    });
  }
  if (player.hand.length) game.lootDiscard.push(...player.hand.splice(0));
  player.coins = Math.max(0, player.coins - 1);
  const destroyIndex = player.treasures.findIndex((card) => card.id !== player.startingItem?.id);
  if (destroyIndex > -1) game.treasureDiscard.push(player.treasures.splice(destroyIndex, 1)[0]);
  player.characterCharged = false;
  player.itemCharged = false;
  player.treasures.forEach((card) => { if ((card.itemKind || itemKind(card)) === 'active') card.charged = false; });
  addLog(room, `${player.name} погибает и выплачивает штраф смерти.`, 'bad');
  if (game.combat?.playerId === player.id) game.combat = null;
  if (activePlayer(room)?.id === player.id) {
    game.endTurnRequested = true;
    game.phase = 'ending';
    refill(room);
  }
}

function resolveMonsterDeathEffect(room, monster, player) {
  const game = room.game;
  const text = cardText(monster).toLowerCase().replace(/ё/g, '');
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

function resolveMonsterDeath(room, monster) {
  const game = room.game;
  const player = activePlayer(room);
  const killedInCombat = game.combat?.targetId === monster.id;
  const killingRoll = game.lastRoll;
  player.coins += monster.reward;
  player.souls += monster.souls;
  for (let index = 0; index < (monster.treasures || 0); index += 1) {
    const treasure = drawTreasureCard(room);
    if (treasure) player.treasures.push({ ...treasure, itemKind: itemKind(treasure) || 'passive', charged: true });
  }
  game.monsterKilledThisTurn = true;
  game.monsterDiscard.push(monster);
  resolveMonsterDeathEffect(room, monster, player);
  const index = game.activeMonsters.findIndex((item) => item.id === monster.id);
  if (index > -1) {
    if (monster.covered) game.activeMonsters[index] = monster.covered;
    else game.activeMonsters.splice(index, 1);
  }
  refill(room);
  game.combat = null;
  addLog(room, `${player.name} побеждает «${monster.name}»: +${monster.reward}¢, +${monster.souls} душ${monster.souls === 1 ? 'а' : 'и'}${monster.treasures ? ` и ${monster.treasures} сокровище` : ''}.`, 'good');
  if (killedInCombat && monsterRule(monster).kind === 'gaper' && killingRoll === 6 && !game.winner) {
    putOnStack(room, { kind: 'attackDeclaration', playerId: player.id, sourceName: player.name, target: 'deck', targetName: 'дополнительная атака колоды монстров' });
    addLog(room, `«${monster.name}»: бросок 6 требует дополнительной атаки колоды монстров.`, 'system');
  }
  if (player.souls >= 4) { game.winner = player; clearStack(room); }
}

function resolveStackTop(room) {
  const game = room.game;
  const effect = game.stack.pop();
  if (!effect) return;
  game.passedPlayers = [];
  game.priorityPlayerIndex = game.activePlayerIndex;

  if (effect.kind === 'attackDeclaration') {
    let monster;
    if (effect.target === 'deck') {
      const revealed = drawMonsterCard(room);
      if (!revealed) return;
      if (game.activeMonsters.length < game.monsterSlots) game.activeMonsters.push(revealed);
      else game.activeMonsters[0] = { ...revealed, covered: game.activeMonsters[0] };
      monster = revealed;
    } else monster = game.activeMonsters.find((item) => item.id === effect.targetId);
    if (!monster) { addLog(room, 'Атака не находит цель и прекращается.', 'bad'); return; }
    if (!monsterCanBeAttacked(monster)) { addLog(room, `«${monster.name}» нельзя атаковать; атака прекращается.`, 'bad'); return; }
    game.combat = { playerId: effect.playerId, playerName: effect.sourceName, targetId: monster.id, targetName: monster.name, rolls: 0, hit: null, damage: null };
    putOnStack(room, { kind: 'attackRoll', playerId: effect.playerId, sourceName: effect.sourceName, roll: 1 + Math.floor(Math.random() * 6) });
    addLog(room, `${effect.sourceName} начинает бой с «${monster.name}».`);
  } else if (effect.kind === 'attackRoll') {
    const combat = game.combat;
    const monster = topMonster(room, combat);
    const player = room.players.find((item) => item.id === combat?.playerId);
    if (!combat || !monster || !player || player.dead) return;
    const hit = effect.roll >= monster.evasion;
    combat.rolls += 1;
    combat.hit = hit;
    combat.damage = hit ? Math.max(1, player.attack || 1) : monsterAttackDamage(monster, effect.roll);
    game.lastRoll = effect.roll;
    putOnStack(room, { kind: 'combatDamage', playerId: player.id, sourceName: player.name, target: hit ? 'monster' : 'player', targetId: hit ? monster.id : player.id, amount: combat.damage });
    addLog(room, hit ? `${player.name} выбрасывает ${effect.roll}: попадание.` : `${player.name} выбрасывает ${effect.roll}: промах и получает ${combat.damage} урона.`, hit ? 'good' : 'bad');
  } else if (effect.kind === 'combatDamage') {
    const combat = game.combat;
    const monster = topMonster(room, combat);
    const player = room.players.find((item) => item.id === combat?.playerId);
    if (!combat || !monster || !player) return;
    if (effect.target === 'monster') {
      monster.hp = Math.max(0, monster.hp - effect.amount);
      const monsterText = cardText(monster).toLowerCase().replace(/ё/g, 'е');
      if (monster.hp > 0 && (monsterText.includes('наносит 1 урона атакующему игроку') || monsterText.includes('наносит 1 урон атакующему игроку'))) applyPlayerDamage(room, player, 1, `получает ответный урон от «${monster.name}»`);
      if (monster.hp > 0 && monsterText.includes('наносит 1 урона монстру слева') && game.activeMonsters.length > 1) {
        const index = game.activeMonsters.findIndex((item) => item.id === monster.id);
        const left = game.activeMonsters[(index - 1 + game.activeMonsters.length) % game.activeMonsters.length];
        if (left && left.id !== monster.id) damageMonster(room, left, 1, `«${monster.name}»`);
      }
      if (monster.hp <= 0) resolveMonsterDeath(room, monster);
      else if (!player.dead && !player.deathPending && game.combat) putOnStack(room, { kind: 'attackRoll', playerId: player.id, sourceName: player.name, roll: 1 + Math.floor(Math.random() * 6) });
    } else {
      putOnStack(room, { kind: 'playerDamage', playerId: player.id, sourceName: player.name, targetId: monster.id, amount: effect.amount, monsterName: monster.name });
    }
  } else if (effect.kind === 'playerDamage') {
    const combat = game.combat;
    const monster = topMonster(room, combat) || game.activeMonsters.find((item) => item.id === effect.targetId);
    const player = room.players.find((item) => item.id === effect.playerId);
    if (!player || player.dead) return;
    if (monster) resolveMonsterDamageTrigger(room, monster, player, effect.amount);
    applyPlayerDamage(room, player, effect.amount, `получает урон от «${monster?.name || effect.monsterName || 'монстра'}»`);
    if (!player.dead && !player.deathPending && game.combat) putOnStack(room, { kind: 'attackRoll', playerId: player.id, sourceName: player.name, roll: 1 + Math.floor(Math.random() * 6) });
  } else if (effect.kind === 'playerDeath') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (player) resolvePlayerDeath(room, player);
  } else if (effect.kind === 'lootDraw') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (player) {
      drawLoot(room, player, effect.amount || 1);
      game.phase = 'action';
      addLog(room, `${player.name} получает ${effect.amount || 1} карту добычи.`);
    }
  } else if (effect.kind === 'character') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (player) { player.extraLoot += 1; addLog(room, `${player.name} активирует персонажа и получает дополнительную добычу.`); }
  } else if (effect.kind === 'item') {
    const player = room.players.find((item) => item.id === effect.playerId);
    const item = player?.treasures.find((card) => card.id === effect.itemId);
    if (player && item) resolveItemEffect(room, player, item, effect.target);
  } else if (effect.kind === 'loot') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (!player) return;
    game.lootDiscard.push(effect.card);
    resolveLootEffect(room, player, effect.card, effect.target);
  } else if (effect.kind === 'purchase') {
    const player = room.players.find((item) => item.id === effect.playerId);
    if (!player || player.coins < 10) { addLog(room, 'Покупка не разрешилась: недостаточно монет.', 'bad'); return; }
    let card;
    if (effect.source === 'shop') card = game.shop[effect.index];
    else card = drawTreasureCard(room);
    if (!card) return;
    player.coins -= 10;
    player.treasures.push({ ...card, itemKind: itemKind(card) || 'passive', charged: true });
    if (effect.source === 'shop') { game.shop.splice(effect.index, 1); refill(room); }
    addLog(room, `${player.name} покупает «${card.name}» за 10¢.`);
  }
  if (game.endTurnRequested && game.stack.length === 0 && !game.winner) finishTurn(room);
}

function autoResolveSinglePlayer(room) {
  const game = room.game;
  if (room.players.length !== 1) return;
  let guard = 0;
  while (game.stack.length && !game.winner && guard < 100) { guard += 1; resolveStackTop(room); }
}

function serializeRoom(room, viewerId) {
  const game = room.game;
  return {
    id: room.id,
    name: room.name,
    hostId: room.hostId, revision:room.revision,
    status: game ? (game.winner ? 'finished' : 'playing') : 'lobby',
    maxPlayers: room.maxPlayers,
    expansions: room.expansions,
    expansionLabels: room.expansions.map((set) => expansionLabels[set]?.label || set),
    players: room.players.map((player) => ({
      id: player.id, name: player.name, color: player.color, connected: player.connected, bot:Boolean(player.bot),
      character: publicCard(player.character), startingItem: publicCard(player.startingItem),
      coins: player.coins, souls: player.souls, hp: player.hp, maxHp: player.maxHp, attack: player.attack,
      handCount: player.hand.length, hand: player.id === viewerId ? player.hand.map(publicCard) : undefined,
      curses: (player.curses || []).map(publicCard),
      treasures: player.treasures.map(publicCard),
      activeItems: player.treasures.filter((card) => card.id !== player.startingItem?.id && (card.itemKind || itemKind(card)) === 'active').map(publicCard),
      passiveItems: player.treasures.filter((card) => card.id !== player.startingItem?.id && (card.itemKind || itemKind(card)) !== 'active').map(publicCard),
      characterCharged: player.characterCharged,
      itemCharged: player.itemCharged, damageProtection: player.damageProtection || 0, extraLoot: player.extraLoot, lootPlayed: player.lootPlayed,
      attackMade: player.attackMade, attacksMade: player.attacksMade || 0, extraAttacks: player.extraAttacks || 0, purchaseMade: player.purchaseMade, dead: Boolean(player.dead), deathPending: Boolean(player.deathPending)
    })),
    game: game ? {
      phase: game.phase, turn: game.turn, activePlayerIndex: game.activePlayerIndex,
      shop: game.shop.map(publicCard), activeMonsters: game.activeMonsters.map(publicMonster),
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
    const expansions = ['Base Game V2', ...Array.from(new Set(selected)).filter((id) => id !== 'Base Game V2')].slice(0, 8);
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
    if (!room) return sendJson(res, 404, { error: 'Комната не найдена' });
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

function applyAction(room, player, body) {
    const payload = body.payload || {};
    const game = room.game;
    const current = game ? activePlayer(room) : null;

      const myIndex = playerIndex(room, player.id);
      const hasPriority = game && game.priorityPlayerIndex === myIndex;
      const stackEmpty = game && game.stack.length === 0;
      if (game?.winner) throw new Error('Партия завершена');
      if (body.type === 'transferHost') {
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
        autoResolveSinglePlayer(room);
      } else if (body.type === 'passPriority') {
        if (!game || !game.stack.length || !hasPriority) throw new Error('Сейчас у вас нет приоритета');
        if (!game.passedPlayers.includes(player.id)) game.passedPlayers.push(player.id);
        if (game.passedPlayers.length >= room.players.length) {
          resolveStackTop(room);
          if (game.stack.length && !game.winner) { game.priorityPlayerIndex = game.activePlayerIndex; game.passedPlayers = []; }
        } else {
          let next = (game.priorityPlayerIndex + 1) % room.players.length;
          while (game.passedPlayers.includes(room.players[next].id)) next = (next + 1) % room.players.length;
          game.priorityPlayerIndex = next;
        }
      } else if (body.type === 'activateCharacter') {
        if (!game || !hasPriority || !player.characterCharged || player.dead) throw new Error('Персонаж сейчас не может быть активирован');
        player.characterCharged = false;
        putOnStack(room, { kind: 'character', playerId: player.id, sourceName: player.name });
        autoResolveSinglePlayer(room);
      } else if (body.type === 'activateItem') {
        if (!game || !hasPriority || player.dead) throw new Error('Предмет сейчас нельзя активировать');
        validateTarget(room, payload.target);
        const item = player.treasures.find((card) => card.id === payload.cardId && (card.itemKind || itemKind(card)) === 'active');
        if (!item) throw new Error('Активный предмет не найден');
        if (item.charged === false) throw new Error('Предмет разряжен до начала следующего хода');
        item.charged = false;
        putOnStack(room, { kind: 'item', playerId: player.id, sourceName: player.name, itemId: item.id, card: item, target: payload.target || null });
        autoResolveSinglePlayer(room);
      } else if (body.type === 'playLoot') {
        const lootWindow = game && (game.phase === 'action' || (game.phase === 'starting' && game.stack.length > 0));
        if (!lootWindow || !hasPriority || player.dead) throw new Error('Сейчас нельзя разыграть добычу');
        validateTarget(room, payload.target);
        const isCurrent = current.id === player.id;
        if (stackEmpty && !isCurrent) throw new Error('Играть добычу без стека может только активный игрок');
        if (player.lootPlayed >= Number(isCurrent) + player.extraLoot) throw new Error('Лимит добычи за этот ход уже использован');
        const index = payload.index; if (!Number.isInteger(index) || index < 0) throw new Error('Неверный номер карты'); const card = player.hand[index]; if (!card) throw new Error('Карта не найдена');
        player.hand.splice(index, 1); player.lootPlayed += 1;
        putOnStack(room, { kind: 'loot', playerId: player.id, sourceName: player.name, card, target: payload.target || null });
        autoResolveSinglePlayer(room);
      } else if (body.type === 'buy' || body.type === 'buyDeck') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || player.purchaseMade || player.dead) throw new Error('Покупка сейчас недоступна');
        if (player.coins < 10) throw new Error('Нужно 10¢');
        const index = payload.index; if (!Number.isInteger(index) || index < 0) throw new Error('Неверный номер карты');
        if (body.type === 'buy') {
          const card = game.shop[index]; if (!card) throw new Error('Предмет не найден');
          player.purchaseMade = true;
          putOnStack(room, { kind: 'purchase', playerId: player.id, sourceName: player.name, source: 'shop', index, cardName: card.name });
        } else {
          if (!game.treasureDeck.length && !game.treasureDiscard.length) throw new Error('Колода сокровищ пуста');
          player.purchaseMade = true;
          putOnStack(room, { kind: 'purchase', playerId: player.id, sourceName: player.name, source: 'deck', cardName: 'верх колоды' });
        }
        autoResolveSinglePlayer(room);
      } else if (body.type === 'attack') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || game.phase !== 'action' || (player.attacksMade || 0) >= 1 + (player.extraAttacks || 0) || player.dead) throw new Error('Атака сейчас недоступна');
        if (payload.target !== 'deck' && (!Number.isInteger(payload.target) || payload.target < 0)) throw new Error('Неверная цель');
        const index = payload.target === 'deck' ? -1 : payload.target;
        const monster = index === -1 ? null : game.activeMonsters[index];
        if (index !== -1 && !monster) throw new Error('Монстр не найден');
        if (monster && !monsterCanBeAttacked(monster)) throw new Error('Этого монстра нельзя атаковать напрямую');
        player.attacksMade = (player.attacksMade || 0) + 1;
        player.attackMade = true;
        putOnStack(room, { kind: 'attackDeclaration', playerId: player.id, sourceName: player.name, target: index === -1 ? 'deck' : 'active', targetId: monster?.id, targetName: monster?.name || 'верхняя карта колоды монстров' });
        autoResolveSinglePlayer(room);
      } else if (body.type === 'endTurn') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || game.phase !== 'action' || game.combat) throw new Error('Сейчас нельзя завершить ход: сначала разрешите стек и бой');
        addLog(room, `${player.name} завершает ход.`);
        finishTurn(room);
      } else if (body.type === 'claimRoom') {
        if (!game || !stackEmpty || !hasPriority || current.id !== player.id || (!game.roomDeck.length && !game.roomDiscard.length) || !game.activeRoom) throw new Error('Комната сейчас не меняется');
        if (!game.monsterKilledThisTurn) throw new Error('Комнату можно менять после победы над монстром в этом ходу');
        game.monsterKilledThisTurn = false; game.roomDiscard.push(game.activeRoom); game.activeRoom = drawRoomCard(room) || game.activeRoom; addLog(room, `${player.name} меняет комнату.`);
      } else throw new Error('Неизвестное действие');
      validateRoomState(room);
      room.revision++;
}

function botMove(room, player) {
  const game = room.game;
  if (game.stack.length) return {type:'passPriority'};
  if (!player.dead) {
    if (player.coins >= 10 && !player.purchaseMade && game.shop.length) return {type:'buy',payload:{index:0}};
    if (!player.lootPlayed && player.hand.length) return {type:'playLoot',payload:{index:0}};
    if ((player.attacksMade || 0) < 1 + (player.extraAttacks || 0)) {
      const targets = game.activeMonsters.filter(monsterCanBeAttacked).sort((a,b) => a.hp - b.hp);
      return {type:'attack',payload:{target:targets.length ? game.activeMonsters.indexOf(targets[0]) : 'deck'}};
    }
  }
  return {type:'endTurn'};
}

function publish(room) {
  broadcast(room);
  if (!room.game || room.game.winner || room.game.turn === 1) broadcastRoomList();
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
export { applyAction, botMove, basePlayer };
if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Basement Table listening on ${PORT}`));
