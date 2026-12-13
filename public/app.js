const app = document.querySelector('#app');
const toast = document.querySelector('#toast');
const modalRoot = document.querySelector('#modal-root');
const saved = {
  playerId: localStorage.getItem('basement-player-id') || '',
  roomId: localStorage.getItem('basement-room-id') || ''
};
let config = { expansions: [] };
let rooms = [];
let room = null;
let roomStream = null;
let listStream = null;
let toastTimer;

const api = async (url, options = {}) => {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Что-то пошло не так');
  return data;
};

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3600);
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' }[char]));
}

function cardView(card, action = '', buttonLabel = '', extraClass = '') {
  if (!card) return '<div class="card-empty">Карта не появилась</div>';
  const button = action ? `<button class="card-action js-action" data-action="${action}" data-index="${card.__index ?? ''}" data-card-id="${escapeHtml(card.id)}">${buttonLabel}</button>` : '';
  const typeLabel = card.itemKind === 'active' ? '<span class="card-kind active-kind">активный</span>' : card.itemKind === 'passive' ? '<span class="card-kind passive-kind">пассивный</span>' : '';
  return `<article class="card ${extraClass}" data-card-id="${escapeHtml(card.id)}" data-card='${encodeURIComponent(JSON.stringify(card)).replaceAll("'", "%27")}'>
    <img src="${card.asset}" alt="${escapeHtml(card.name)}" loading="lazy" />
    ${typeLabel}
    <div class="card-name">${escapeHtml(card.name)}</div>
    <div class="card-set">${escapeHtml(card.set)}</div>
    ${button}
  </article>`;
}

function initials(name) { return escapeHtml((name || '?').slice(0, 1).toUpperCase()); }
function isMe(player) { return player?.id === saved.playerId; }
function currentPlayer() { return room?.players?.[room.game?.activePlayerIndex || 0]; }
function isMyTurn() { return isMe(currentPlayer()); }
function phaseLabel(phase) { return phase === 'starting' ? 'Начало хода' : phase === 'action' ? 'Фаза действий' : phase === 'ending' ? 'Завершение хода' : phase || 'Лобби'; }

function topbar(right = '') {
  return `<header class="topbar"><a class="brand" href="#" data-home="true"><span class="brand-mark">4S</span><span class="brand-word">BASEMENT <span>TABLE</span></span></a><div class="topbar-right">${right || '<span class="status-dot"></span><span class="muted mono">онлайн стол</span>'}</div></header>`;
}

function renderLanding() {
  app.innerHTML = `${topbar()}<main class="landing">
    <div class="landing-grid">
      <section class="landing-copy">
        <div class="eyebrow">онлайн-стол / русская колода</div>
        <h1>Вниз.<br /><em>Вместе.</em></h1>
        <p class="hero-copy">Собирайте комнату, выбирайте наборы карт и проходите подвал по очереди. Локальные русские карточки, быстрые броски и немного честного предательства.</p>
        <div class="hero-note">первый игрок с четырьмя душами забирает победу</div>
        <div class="quick-stats"><div class="stat"><strong>1–4</strong><small>игрока</small></div><div class="stat"><strong>${config.expansions.reduce((sum, item) => sum + item.cardCount, 0) || '—'}</strong><small>карт найдено</small></div><div class="stat"><strong>4</strong><small>души до победы</small></div></div>
      </section>
      <form class="create-card" id="create-form">
        <div class="card-title"><div><div class="eyebrow">новый забег</div><h2>Открыть комнату</h2></div><div class="mini-mark">✦ 01</div></div>
        <div class="two-fields"><div class="field"><label for="room-name">Название комнаты</label><input id="room-name" name="name" value="Подвал без названия" maxlength="32" /></div><div class="field"><label for="max-players">Мест</label><select id="max-players" name="maxPlayers"><option value="2">2 игрока</option><option value="3">3 игрока</option><option value="4" selected>4 игрока</option></select></div></div>
        <div class="field"><label for="player-name">Ваше имя</label><input id="player-name" name="playerName" placeholder="например, Исаак" maxlength="24" required /></div>
        <div class="expansion-block"><div class="expansion-head"><strong>Состав колоды</strong><span id="selected-count" aria-live="polite"></span></div><div class="expansion-list">${expansionOptions()}</div></div>
        <button class="btn btn-primary wide" type="submit" style="margin-top:16px">Создать комнату <span>→</span></button>
      </form>
      <section class="section landing-rooms"><div class="section-head"><div><div class="eyebrow">живые столы</div><h2>Присоединиться к игре</h2></div><div class="muted mono" id="room-count">${rooms.length} комнат</div></div><div class="rooms-grid" id="rooms-grid">${roomCards()}</div></section>
    </div>
  </main>`;
  document.querySelector('#create-form').addEventListener('submit', createRoom);
  const updateCount = () => {
    const total = [...app.querySelectorAll('input[name="expansions"]:checked')]
      .reduce((sum, input) => sum + config.expansions.find(set => set.id === input.value).cardCount, 0);
    document.querySelector('#selected-count').textContent = 'Выбрано карт · ' + total;
  };
  document.querySelector('.expansion-list').addEventListener('change', updateCount);
  updateCount();
  connectListStream();
}

function expansionOptions() {
  if (!config.expansions.length) return '<div class="muted">Карточки загружаются…</div>';
  return config.expansions.map((item) => `<label class="expansion-option"><input type="checkbox" name="expansions" value="${escapeHtml(item.id)}" ${item.required ? 'checked disabled' : ''} /><span>${escapeHtml(item.label)}${item.required ? ' · ядро' : ''}</span><small>${item.cardCount}</small></label>`).join('');
}

function roomCards() {
  if (!rooms.length) return '<div class="empty">Пока никто не спускается. Создайте первую комнату.</div>';
  return rooms.map((item) => `<article class="room-card"><div><div class="room-meta"><span class="mono">${escapeHtml(item.id)}</span><span>${item.players}/${item.maxPlayers} игроков</span></div><h3>${escapeHtml(item.name)}</h3><div class="room-expansions">${item.expansions.slice(0, 3).map(escapeHtml).join(' · ')}${item.expansions.length > 3 ? ` +${item.expansions.length - 3}` : ''}</div></div><button class="btn btn-ghost wide js-join" data-room-id="${escapeHtml(item.id)}">Войти в комнату →</button></article>`).join('');
}

function refreshRoomList() {
  const grid = document.querySelector('#rooms-grid');
  if (grid) grid.innerHTML = roomCards();
  const count = document.querySelector('#room-count');
  if (count) count.textContent = `${rooms.length} комнат`;
}

function connectListStream() {
  if (listStream) listStream.close();
  listStream = new EventSource('/api/rooms/stream');
  listStream.addEventListener('rooms', (event) => { rooms = JSON.parse(event.data); refreshRoomList(); });
  listStream.onerror = () => {};
}

async function createRoom(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const expansions = [...document.querySelectorAll('input[name="expansions"]:checked')].map((input) => input.value);
  try { const result = await api('/api/rooms', { method:'POST', body:JSON.stringify({ name:form.get('name'), playerName:form.get('playerName'), maxPlayers:form.get('maxPlayers'), expansions }) }); enterRoom(result.room, result.playerId); }
  catch (error) { showToast(error.message); }
}

async function joinRoom(roomId) {
  const playerName = window.prompt('Как вас представить в комнате?', '')?.trim();
  if (!playerName) return;
  try { const result = await api(`/api/rooms/${roomId}/join`, { method:'POST', body:JSON.stringify({ playerName }) }); enterRoom(result.room, result.playerId); }
  catch (error) { showToast(error.message); }
}

function enterRoom(nextRoom, playerId) {
  room = nextRoom; saved.playerId = playerId; saved.roomId = room.id; localStorage.setItem('basement-player-id', playerId); localStorage.setItem('basement-room-id', room.id); if (listStream) listStream.close(); connectRoomStream(); renderRoom(); }

function connectRoomStream() {
  if (roomStream) roomStream.close();
  if (!saved.roomId || !saved.playerId) return;
  roomStream = new EventSource(`/api/rooms/${saved.roomId}/events?playerId=${encodeURIComponent(saved.playerId)}`);
  roomStream.addEventListener('state', (event) => { room = JSON.parse(event.data); renderRoom(); });
  roomStream.onerror = () => showToast('Связь потеряна. Переподключаемся…');
}

function tableControls() {
  const missing = room.players.filter(p => !p.connected);
  if (missing.length && !room.game?.winner) return `<div class="waiting" role="status">Пауза · ждём возвращения<br>${missing.map(p => escapeHtml(p.name)).join(', ')}</div>`;
  if (saved.playerId !== room.hostId || room.game?.winner) return '';
  const others = room.players.filter(p => !p.bot && p.id !== saved.playerId);
  return `<div class="seat-tools">
    ${!room.game && room.players.length < room.maxPlayers ? '<button class="btn js-action" data-action="addBot">＋ Добавить бота</button>' : ''}
    ${!room.game && room.players.some(p => p.bot) ? '<button class="btn js-action" data-action="removeBot">− Убрать бота</button>' : ''}
    ${others.length ? `<select aria-label="Передать права хоста" id="host-select"><option value="">Передать права…</option>${others.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('')}</select>` : ''}
  </div>`;
}

document.addEventListener('change', event => {
  if (event.target.id === 'host-select' && event.target.value) performAction('transferHost', {id:event.target.value});
});

function renderRoom() {
  if (!room) return renderLanding();
  const topRight = `<span class="status-dot"></span><span class="topbar-room">комната <strong>${escapeHtml(room.id)}</strong></span><button class="btn btn-ghost" data-home="true">Выйти</button>`;
  const positions = ['.room-layout','.left-rail','.center-column','.right-rail','.hand'].map(selector => {
    const node = document.querySelector(selector);
    return [selector,node?.scrollTop || 0,node?.scrollLeft || 0];
  });
  const selected = document.querySelector('#target-monster')?.value;
  app.innerHTML = `<div class="room-app">${topbar(topRight)}<main class="room-layout"><div class="room-heading"><div><div class="eyebrow">${room.status === 'playing' ? 'забег идет' : 'комната ожидания'}</div><h1>${escapeHtml(room.name)}</h1></div>${tableControls()}<div class="room-code">код комнаты <strong>${escapeHtml(room.id)}</strong></div></div>${room.game ? gameView() : lobbyView()}</main></div>`;
  for (const [selector,y,x] of positions) document.querySelector(selector)?.scrollTo(x,y);
  const target = document.querySelector('#target-monster');
  if (selected && target && [...target.options].some(o => o.value === selected)) target.value = selected;
  if (room.game?.winner || room.players.some(p => !p.connected)) app.querySelectorAll('.js-action').forEach(button => button.disabled = true);
}

function lobbyView() {
  return `<section class="lobby-grid"><div class="lobby-panel"><div class="eyebrow">игроки · ${room.players.length}/${room.maxPlayers}</div><h2>Кто идет в подвал?</h2><div class="players-lobby">${room.players.map((player) => `<div class="player-tile"><span class="avatar" style="background:${player.color}">${initials(player.name)}</span><div><strong>${escapeHtml(player.name)} ${player.id === room.hostId ? '✦' : ''}</strong><small>${player.id === saved.playerId ? 'это вы' : player.bot ? 'автоматический игрок' : player.connected ? 'подключен' : 'отошел от стола'}</small></div></div>`).join('')}</div><div style="margin-top:24px;display:flex;gap:10px;align-items:center"><button class="btn btn-primary js-action" data-action="start" ${room.hostId !== saved.playerId ? 'disabled' : ''}>${room.hostId === saved.playerId ? 'Начать игру' : 'Ждем хоста'} <span>→</span></button><span class="muted" style="font-size:12px">Для игры одному добавьте бота</span></div></div><aside class="lobby-panel"><div class="eyebrow">состав забега</div><h2>Выбранные дополнения</h2><div class="extension-chips">${room.expansionLabels.map((label) => `<span class="chip">${escapeHtml(label)}</span>`).join('')}</div><p class="lobby-tip" style="margin-top:22px">Колоды собираются из русских изображений в этой папке. В игре можно читать текст на карте, открыв её крупно. Комната и выбранные наборы будут одинаковыми для всех игроков.</p><div class="rules"><strong>Цикл хода:</strong><br />зарядить предметы → получить 1 добычу → сыграть добычу, купить за 10¢ или атаковать → завершить ход.</div></aside></section>`;
}

function gameView() {
  const game = room.game; const me = room.players.find((player) => isMe(player)); const active = currentPlayer(); const canAct = isMyTurn() && !game.winner; const stackEmpty = game.stack.length === 0; const hasPriority = game.priorityPlayerId === saved.playerId;
  return `<section class="game-grid"><aside class="left-rail"><div class="panel players-panel"><div class="panel-label"><span>Игроки</span><span>души</span></div>${room.players.map((player, index) => playerRow(player, index === game.activePlayerIndex)).join('')}</div>${playerBoard(me)}</aside><div class="center-column">${game.winner ? `<div class="finished-banner"><div class="eyebrow">забег завершен</div><strong>${escapeHtml(game.winner.name)} первым собрал четыре души.</strong></div>` : `<div class="turn-banner"><div><div class="phase">${phaseLabel(game.phase)}</div><strong>${escapeHtml(active?.name || '—')} ходит ${isMe(active) ? '— это вы' : ''}</strong></div><div class="turn-stat">ХОД <strong>${game.turn}</strong><br />${game.stack.length ? `СТЕК ${game.stack.length} · приоритет: ${escapeHtml(room.players.find((player) => player.id === game.priorityPlayerId)?.name || '—')}` : (canAct ? 'ваше решение' : 'наблюдайте')}</div></div>`}${tableView(canAct && stackEmpty && hasPriority)}${actionBar(canAct, stackEmpty, hasPriority)}${handView(me, hasPriority && !game.winner)}</div><aside class="right-sidebar"><div class="panel side-panel">${stackView(game)}</div><div class="panel side-panel">${combatView(game)}</div><div class="panel side-panel"><div class="panel-label"><span>Колоды</span><span>остаток</span></div>${deckRows(game)}</div><div class="panel side-panel"><div class="panel-label"><span>Журнал подвала</span><span>live</span></div><div class="log">${game.log.map((line) => `<div class="log-line ${line.tone || ''}">${escapeHtml(line.text)}</div>`).join('')}</div></div></aside></section>`;
}

function playerRow(player, active) {
  const characterThumb = player.character ? `<img class="player-character-thumb" src="${player.character.asset}" alt="${escapeHtml(player.character.name)}" />` : `<span class="avatar" style="background:${player.color}">${initials(player.name)}</span>`;
  return `<div class="player-row ${active ? 'active' : ''}"><div class="player-line">${characterThumb}<div><strong>${escapeHtml(player.name)} ${isMe(player) ? '<span class="you">YOU</span>' : ''}</strong><div class="muted" style="font-size:10px">${player.dead ? '💀 погиб' : (player.character ? escapeHtml(player.character.name) : 'персонаж')}</div></div></div><div class="player-resources"><span>♥ ${player.hp}/${player.maxHp}</span><span>⚔ ${player.attack}</span><span>¢ ${player.coins}</span><span>☘ ${player.handCount}</span></div><div class="soul-pips">${[0,1,2,3].map((i) => `<i class="pip ${i < player.souls ? 'filled' : ''}></i>`).join('')}</div></div>`;
}

function playerBoard(player) {
  if (!player) return '';
  const canActivate = room.game && room.game.priorityPlayerId === saved.playerId && !room.game.winner && !player.dead;
  const itemCard = (card, extra = '') => {
    const active = card.itemKind === 'active';
    const ready = card.charged !== false;
    return cardView(card, active && canActivate && ready ? 'activateItem' : '', active && canActivate && ready ? 'активировать' : active && !ready ? 'разряжен' : '', `inventory-card ${extra}`);
  };
  const compactCards = (cards, label, empty) => `<div class="inventory-group"><div class="inventory-title"><span>${label}</span><small>${cards.length}</small></div><div class="inventory-grid">${cards.length ? cards.map((card) => itemCard(card)).join('') : `<div class="inventory-empty">${empty}</div>`}</div></div>`;
  return `<section class="panel player-board"><div class="panel-label"><span>Ваше поле</span><span>${player.hp}/${player.maxHp} HP</span></div><div class="board-character">${player.character ? cardView(player.character, '', '', 'character-card') : '<div class="card-empty">персонаж не выбран</div>'}<div class="board-stats"><strong>${escapeHtml(player.name)}</strong><span>¢ ${player.coins} · ♥ ${player.hp}/${player.maxHp}</span><span>⚔ ${player.attack} · души ${player.souls}/4</span><small>${player.characterCharged ? 'персонаж заряжен' : 'персонаж разряжен'}</small></div></div>${player.startingItem ? `<div class="starting-item"><div class="inventory-title"><span>Стартовый предмет</span><small>${player.startingItem.itemKind === 'active' ? 'активный' : 'пассивный'}</small></div>${itemCard(player.startingItem, 'starting-card')}</div>` : ''}${compactCards(player.activeItems || [], 'Активные предметы', 'нет активных предметов')}${compactCards(player.passiveItems || [], 'Пассивные предметы', 'нет пассивных предметов')}${compactCards(player.curses || [], 'Проклятия', 'нет проклятий')}</section>`;
}

function tableView(canAct) {
  const game = room.game;
  return `<section class="panel table-section shop-section"><h2>Магазин · ${game.shop.length}/${game.slots?.shop || 2}</h2><div class="slots shop">${game.shop.map((card, index) => { card.__index = index; return `<div class="slot"><div class="slot-label">предмет · 10¢</div>${cardView(card, canAct ? 'buy' : '', canAct ? 'купить' : '')}</div>`; }).join('') || '<div class="card-empty">Магазин пуст</div>'}<div class="slot"><div class="slot-label">верх колоды</div><div class="card-empty"><span>?</span><button class="btn btn-ghost js-action" data-action="buyDeck" ${canAct ? '' : 'disabled'}>купить верх · 10¢</button></div></div></div></section><section class="panel table-section monster-section"><h2>Активные монстры · ${game.activeMonsters.length}/${game.slots?.monsters || 2}</h2><div class="slots">${game.activeMonsters.map((monster, index) => { monster.__index = index; return `<div class="slot"><div class="slot-label">${monster.hp}/${monster.maxHp} HP · уклонение ${monster.evasion}+ · атака ${monster.attack}${monster.souls ? ` · душ ${monster.souls}` : ''}${monster.treasures ? ` · сокр. ${monster.treasures}` : ''}</div>${cardView(monster, canAct ? 'attack' : '', canAct ? 'атаковать' : '')}</div>`; }).join('') || '<div class="card-empty">Монстры ждут</div>'}<div class="slot"><div class="slot-label">верх колоды монстров</div><div class="card-empty"><span style="font-size:28px">?</span><button class="btn btn-ghost js-action" data-action="attackDeck" ${canAct ? '' : 'disabled'}>атаковать верх</button></div></div></div></section>${game.activeRoom ? `<section class="panel table-section room-section"><h2>Комната</h2><div class="room-card-on-table"><img src="${game.activeRoom.asset}" alt="${escapeHtml(game.activeRoom.name)}" /><div><h3>${escapeHtml(game.activeRoom.name)}</h3><p>Комнатные эффекты действуют на весь стол. После победы над монстром активный игрок может сменить комнату.</p></div></div></section>` : ''}`;
}

function actionBar(canAct, stackEmpty, hasPriority) {
  const me = room.players.find((player) => isMe(player));
  const targets = room.game.activeMonsters.map((monster, index) => `<option value="${escapeHtml(monster.id)}">${index + 1}. ${escapeHtml(monster.name)}</option>`).join('');
  return `<div class="action-bar">${room.game.stack.length ? `<button class="btn btn-primary js-action" data-action="passPriority" ${hasPriority ? '' : 'disabled'}>Передать приоритет <span>→</span></button>` : ''}<label class="target-picker">цель<select id="target-monster" ${room.game.activeMonsters.length ? '' : 'disabled'}><option value="">первая подходящая</option>${targets}</select></label><button class="btn btn-ghost js-action" data-action="activateCharacter" ${hasPriority && me.characterCharged ? '' : 'disabled'}>↻ активировать персонажа</button><button class="btn btn-primary js-action" data-action="endTurn" ${canAct && stackEmpty && hasPriority ? '' : 'disabled'}>Завершить ход <span>→</span></button><button class="btn btn-ghost js-action" data-action="claimRoom" ${canAct && stackEmpty && hasPriority ? '' : 'disabled'}>сменить комнату</button></div>`;
}

function handView(me, canAct) {
  const canPlay = Boolean(me && !me.dead && me.lootPlayed < Number(isMyTurn()) + me.extraLoot && (canAct || room.game.stack.length) && room.game.priorityPlayerId === saved.playerId);
  return `<section class="panel hand-panel"><div class="panel-label"><span>Ваша добыча · ${me?.hand?.length || 0}/10+</span><span>${canPlay ? 'можно сыграть карту или передать приоритет' : 'карты скрыты от других'}</span></div><div class="hand">${me?.hand?.length ? me.hand.map((card, index) => { card.__index = index; return cardView(card, canPlay ? 'playLoot' : '', canPlay ? 'разыграть' : ''); }).join('') : '<div class="hand-empty">Рука пуста</div>'}</div></section>`;
}

function stackView(game) {
  if (!game.stack.length) return '<div class="panel-label"><span>Стек</span><span>пуст</span></div><div class="combat-note">Действия и броски появятся здесь. Последний эффект разрешается первым.</div>';
  return `<div class="panel-label"><span>Стек эффектов</span><span>${game.stack.length} карт</span></div><div class="stack-list">${[...game.stack].reverse().map((effect, index) => `<div class="stack-item ${index === 0 ? 'top' : ''}"><span class="stack-index">${game.stack.length - index}</span><div><strong>${escapeHtml(effect.label)}</strong><small>${escapeHtml(effect.sourceName || '')}</small></div></div>`).join('')}</div><div class="combat-note" style="margin-top:8px">Сверху разрешится: <strong>${escapeHtml(game.stack[game.stack.length - 1].label)}</strong></div>`;
}

function combatView(game) {
  if (!game.combat) return '<div class="panel-label"><span>Последний бросок</span><span>—</span></div><div class="combat-note">Здесь появится результат атаки.<br />Держите кубик ближе.</div>';
  return `<div class="panel-label"><span>Последний бросок</span><span>${game.combat.hit === null ? 'бой' : (game.combat.hit ? 'попадание' : 'промах')}</span></div><div class="dice">${game.lastRoll || '?'}</div><div class="combat-note"><strong>${escapeHtml(game.combat.playerName)}</strong> атакует «${escapeHtml(game.combat.targetName)}».<br />${game.combat.hit === null ? 'Ожидание броска.' : (game.combat.hit ? 'Удар достиг цели.' : 'Урон идет игроку; бой продолжается.')}</div>`;
}

function deckRows(game) { return Object.entries({ добыча:game.decks.loot, сокровища:game.decks.treasure, монстры:game.decks.monster, комнаты:game.decks.room }).map(([label, count]) => `<div class="deck-row"><span>${label}</span><strong>${count}</strong></div>`).join(''); }

async function performAction(type, payload = {}) {
  try { await api(`/api/rooms/${room.id}/action`, { method:'POST', body:JSON.stringify({ playerId:saved.playerId, revision:room.revision, type, payload }) }); }
  catch (error) { showToast(error.message); }
}

document.addEventListener('click', (event) => {
  const home = event.target.closest('[data-home]'); if (home) { event.preventDefault(); if (room?.game && !room.game.winner) { roomStream?.close(); app.innerHTML = '<div class="waiting">Партия приостановлена<br><button class="btn btn-primary" id="resume">Вернуться за стол</button></div>'; document.querySelector('#resume').onclick = restoreRoom; return; } if (room && !room.game) performAction('leaveLobby'); if (roomStream) roomStream.close(); room = null; saved.roomId = ''; saved.playerId = ''; localStorage.removeItem('basement-room-id'); localStorage.removeItem('basement-player-id'); loadLanding(); return; }
  const join = event.target.closest('.js-join'); if (join) { joinRoom(join.dataset.roomId); return; }
  const action = event.target.closest('.js-action'); if (action) { const actionName = action.dataset.action; const index = action.dataset.index; const map = { start:'start', buy:'buy', playLoot:'playLoot', attack:'attack' }; const monsterId = document.querySelector('#target-monster')?.value || ''; const target = monsterId ? { monsterId } : null; if (actionName === 'buy') return performAction('buy', { index:Number(index) }); if (actionName === 'playLoot') return performAction('playLoot', { index:Number(index), target }); if (actionName === 'activateItem') return performAction('activateItem', { cardId: action.dataset.cardId, target }); if (actionName === 'attack') return performAction('attack', { target:Number(index) }); if (actionName === 'attackDeck') return performAction('attack', { target:'deck' }); if (actionName === 'buyDeck') return performAction('buyDeck'); return performAction(map[actionName] || actionName); }
  const card = event.target.closest('.card'); if (card) { try { const data = JSON.parse(decodeURIComponent(card.dataset.card)); modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><div class="modal"><button class="modal-close" data-close-modal>×</button><img src="${data.asset}" alt="${escapeHtml(data.name)}" /><div class="modal-caption"><h3>${escapeHtml(data.name)}</h3><p>${escapeHtml(data.set)} · ${escapeHtml(data.category)}</p>${data.effectHint ? `<div class="effect-note"><span>автоматизация</span>${escapeHtml(data.effectHint)}</div>` : ''}${data.effectText ? `<details class="card-text"><summary>распознанный текст эффекта</summary><p>${escapeHtml(data.effectText)}</p></details>` : ''}</div></div></div>`; } catch {} }
  if (event.target.closest('[data-close-modal]')) modalRoot.innerHTML = '';
});

async function loadLanding() {
  try { config = await api('/api/config'); rooms = await api('/api/rooms'); } catch (error) { showToast(error.message); }
  renderLanding();
}

async function restoreRoom() {
  if (!saved.roomId || !saved.playerId) return loadLanding();
  try {
    const response = await api(`/api/rooms/${encodeURIComponent(saved.roomId)}?playerId=${encodeURIComponent(saved.playerId)}`);
    enterRoom(response.room, saved.playerId);
  } catch {
    saved.roomId = '';
    saved.playerId = '';
    localStorage.removeItem('basement-room-id');
    localStorage.removeItem('basement-player-id');
    loadLanding();
  }
}

restoreRoom();
