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
  if (!response.ok) throw Object.assign(new Error(data.error || 'Ошибка сервера'), {status: response.status});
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
  const reason=['playLoot','activateItem'].includes(action) ? blockedReason(card,room.game) : '';
  const moves=action==='activateItem' && room.game.moves[card.id];
  if(moves) buttonLabel=moves.some(m=>!m.disabled)?'Способности':'Условия';
  const button = reason ? `<button class="card-action" disabled>${reason}</button>` : action ? `<button class="card-action js-action ${moves && !moves.some(m=>!m.disabled)?'unavailable':''}" data-action="${action}" data-index="${card.__index ?? ''}" data-card-id="${escapeHtml(card.id)}">${buttonLabel}</button>` : '';
  const typeLabel = card.itemKind === 'active' ? '<span class="card-kind active-kind">активный</span>' : card.itemKind === 'passive' ? '<span class="card-kind passive-kind">пассивный</span>' : '';
  return `<article class="card ${extraClass}" tabindex="0" role="group" aria-label="${escapeHtml(card.name)}" data-card-id="${escapeHtml(card.id)}" data-card='${encodeURIComponent(JSON.stringify(card)).replaceAll("'", "%27")}'>
    <img src="${card.asset}" alt="${escapeHtml(card.name)}" loading="lazy" />
    ${typeLabel}
    ${card.badges?.length ? `<span class="counter badge-list">${card.badges.map(b=>({heart:'♥',sword:'⚔',die:'⚄'})[b]).join(' ')}</span>` : ''}
    ${card.counters ? `<span class="counter" aria-label="Жетонов: ${card.counters}">◆ ${card.counters}</span>` : ''}
    <div class="card-name">${escapeHtml(card.name)}</div>
    ${room?.game?.marked?.[card.id] ? `<span class="marked">✎ ${room.game.marked[card.id]}</span>` : ''}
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
  return `<header class="topbar"><a class="brand" href="#" data-home="true"><span class="brand-mark">4S</span><span class="brand-word">BASEMENT <span>TABLE</span></span></a><div class="topbar-right">${right || '<span class="status-dot"></span><span class="muted mono">локальная сеть</span>'}</div></header>`;
}

function renderLanding() {
  app.innerHTML = `${topbar()}<main class="landing">
    <div class="landing-grid">
      <section class="landing-copy">
        <div class="eyebrow">The Binding of Isaac · Four Souls</div>
        <h1>Пора в <em>подвал</em></h1>
        <div class="fan" aria-hidden="true">
          <img src="/cards/Base Game V2/Стартовые предметы/D6 - b2-the_d6.jpg" alt="">
          <img src="/cards/Base Game V2/Персонажи/Исаак - b2-isaac.jpg" alt="">
          <img src="/cards/Base Game V2/Монстры и события/Монстро - b2-monstro.jpg" alt="">
        </div>
        <p class="hero-copy">Играйте с друзьями в одной сети или добавьте ботов в лобби. Соберите четыре души первым.</p>
        <div class="quick-stats"><div class="stat"><strong>1–4</strong><small>игрока</small></div><div class="stat"><strong>${config.expansions.reduce((sum, item) => sum + item.cardCount, 0) || '—'}</strong><small>карт</small></div><div class="stat"><strong>4</strong><small>души до победы</small></div></div>
      </section>
      <form class="create-card" id="create-form">
        <div class="card-title"><div><div class="eyebrow">новый забег</div><h2>Открыть комнату</h2></div><div class="mini-mark">✦ 01</div></div>
        <div class="two-fields"><div class="field"><label for="room-name">Название</label><input id="room-name" name="name" value="Мой подвал" maxlength="32" /></div><div class="field"><label for="max-players">Мест</label><select id="max-players" name="maxPlayers"><option value="2">2 игрока</option><option value="3">3 игрока</option><option value="4" selected>4 игрока</option></select></div></div>
        <div class="field"><label for="player-name">Ваше имя</label><input id="player-name" name="playerName" placeholder="например, Исаак" maxlength="24" required /></div>
        <div class="expansion-block"><div class="expansion-head"><strong>Состав колоды</strong><span id="selected-count" aria-live="polite"></span></div><div class="expansion-list">${expansionOptions()}</div></div>
        <button class="btn btn-primary wide" type="submit" style="margin-top:16px">Создать комнату <span>→</span></button>
      </form>
      <section class="section landing-rooms"><div class="section-head"><div><div class="eyebrow">живые столы</div><h2>За столом</h2></div><div class="muted mono" id="room-count">${rooms.length} комнат</div></div><div class="rooms-grid" id="rooms-grid">${roomCards()}</div></section>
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
  if (!rooms.length) return '<div class="empty">Свободных комнат пока нет. Создайте свою, чтобы пригласить друзей.</div>';
  return rooms.map((item) => `<article class="room-card"><div><div class="room-meta"><span class="mono">${escapeHtml(item.id)}</span><span>${item.players}/${item.maxPlayers} игроков</span></div><h3>${escapeHtml(item.name)}</h3><div class="room-expansions">${item.expansions.slice(0, 3).map(escapeHtml).join(' · ')}${item.expansions.length > 3 ? ` +${item.expansions.length - 3}` : ''}</div></div><button class="btn btn-ghost wide js-join" data-room-id="${escapeHtml(item.id)}" ${item.players >= item.maxPlayers || item.status !== 'lobby' ? 'disabled' : ''}>${item.status !== 'lobby' ? 'Игра началась' : item.players >= item.maxPlayers ? 'Нет мест' : 'Войти в комнату →'}</button></article>`).join('');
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
  const playerName = document.querySelector('#player-name')?.value.trim() || window.prompt('Как вас представить в комнате?', '')?.trim();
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
  const source = roomStream;
  source.onerror = async () => {
    if (source !== roomStream) return;
    clearTimeout(passTimer);
    if (source.readyState===EventSource.CLOSED) {
      // Navigation can also close an EventSource. Keep the saved seat unless the server confirms it expired.
      try {
        const response = await fetch(`/api/rooms/${saved.roomId}?playerId=${encodeURIComponent(saved.playerId)}`);
        if (source !== roomStream) return;
        if ([403,404].includes(response.status)) return returnHome();
      } catch {}
      setTimeout(()=>{ if(source===roomStream && saved.roomId && !document.querySelector('#resume')) connectRoomStream(); },2200);
    }
    showToast('Связь потеряна. Переподключаемся…');
    app.querySelectorAll('.js-action').forEach(button=>button.disabled=true);
  };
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

// Describe the next legal move without changing the state received from the server.
function blockedReason(card,game) {
  if(card.kind==='marker' && !game.markerTargets.length) return 'Нет чисел';
  if(card.kind==='roomItem' && !game.roomCandidates.length) return 'Нет предмета';
  if(card.kind==='ambush' && !game.activeMonsters.some(m=>m.id!==game.combat?.targetId)) return 'Нет слота';
  const hasRoll=game.stack.some(e=>e.kind==='attackRoll');
  if(['godhead','mini_mush','spoon_bender','lucky_foot','the_d6','book_of_belial'].includes(card.key)
    || ['setRoll','reroll'].includes(card.kind)) return hasRoll?'':'Нужен бросок';
  if(card.kind==='cancel' && !game.stack.some(e=>['loot','item'].includes(e.kind))) return 'Нужен эффект';
  if(card.key==='no' && !game.stack.some(e=>e.kind==='item')) return 'Нужен предмет';
  if(card.kind==='escape' && !game.combat) return 'Только в бою';
  if(card.kind==='judgement' && !room.players.some(p=>p.souls)) return 'Нет душ';
  if(['joker','spades','jawbone'].includes(card.kind||card.key) && !room.players.some(p=>!isMe(p)&&!p.dead)) return 'Нет соперника';
  if(card.kind==='trade' && !room.players.find(isMe)?.treasures.some(t=>!t.eternal)) return 'Нужен предмет';
  return '';
}

function wildcardDialog(card,send) {
  const marker=card.kind==='marker';
  const options=marker?room.game.markerTargets:room.game.roomCandidates;
  const revision=room.revision;
  const actions=({amount},i)=>marker ? [-1,1].map(delta=>{
    const value=amount+delta;
    return value<1 || value>6 ? '' : `<button data-option="${i}" data-delta="${delta}">${amount} → ${value}</button>`;
  }).join('') : `<button data-option="${i}">В комнату</button>`;
  modalRoot.innerHTML=`<div class="modal-backdrop" data-close-modal>
    <section class="modal aim" role="dialog" aria-modal="true" aria-label="${escapeHtml(card.name)}">
      <button class="modal-close" aria-label="Отменить" data-close-modal>×</button>
      <div class="eyebrow">Выберите карту</div><h2>${escapeHtml(card.name)}</h2>
      <p class="effect-note">${marker?'Доступные числовые эффекты · изменение действует до конца хода.':'Предмет теряет владельца. Его способностями пользуется тот, кто сейчас ходит.'}</p>
      ${options.map((o,i)=>`<div class="wild-row"><img src="${o.card.asset}" alt="">
        <div><strong>${escapeHtml(o.card.name)}</strong><small>${escapeHtml(o.owner||o.label)}</small></div>
        <div class="wild-actions">${actions(o,i)}</div></div>`).join('')}
      <button class="wide" data-close-modal>Отмена</button>
    </section></div>`;
  modalRoot.querySelector('.modal-close').focus();
  for(const button of modalRoot.querySelectorAll('[data-option]')) button.onclick=()=>{
    modalRoot.replaceChildren();
    if(room?.revision!==revision) return showToast('Положение на столе изменилось');
    send({cardId:options[Number(button.dataset.option)].card.id,value:marker?Number(button.dataset.delta):undefined});
  };
  return true;
}

function targetDialog(card,send,selected) {
  const key=card.kind || card.key;
  if(['marker','roomItem'].includes(key)) return wildcardDialog(card,send);
  const both=['bomb','priestess','damage','yum_heart','blood_lust','moms_bra'].includes(key)||card.key==='v_the_hierophant';
  const monsters=both || ['mr_boom','kill','ambush'].includes(key);
  const players=both || ['death','razor_blade','jawbone','holy_mantle','holy','joker','spades','judgement','strength','empress','chariot','health','justice','shield'].includes(key);
  if(!monsters && !players) return false;
  const revision=room.revision;
  const choices=[];
  if(monsters) for(const m of room.game.activeMonsters) if(key!=='ambush' || m.id!==room.game.combat?.targetId) choices.push({name:m.name,asset:m.asset,hp:m.hp,target:{monsterId:m.id}});
  if(players) for(const p of room.players) {
    if(p.dead || (isMe(p) && ['jawbone','joker','spades'].includes(key))) continue;
    if(key==='judgement' && room.players.some(other=>other.souls>p.souls)) continue;
    choices.push({name:p.name+(isMe(p)?' · вы':''),asset:p.character.asset,hp:p.hp,target:{playerId:p.id}});
  }
  if(!choices.length) { showToast('Нет подходящей цели'); return true; }
  const preset=choices.find(t=>selected && (t.target.monsterId===selected || 'player:'+t.target.playerId===selected));
  if(preset) {send(preset.target);return true;}
  modalRoot.innerHTML=`<div class="modal-backdrop" data-close-modal><section class="modal aim" role="dialog" aria-modal="true" aria-label="Выберите цель">
    <button class="modal-close" aria-label="Отменить" data-close-modal>×</button>
    <div class="eyebrow">Выберите цель</div><h2>${escapeHtml(card.name)}</h2>
    <p class="effect-note">${escapeHtml(card.effectHint||'Нажмите на цель, чтобы применить эффект.')}</p>
    <div class="targets">${choices.map((t,i)=>`<button data-aim="${i}"><img src="${t.asset}" alt=""><span>${escapeHtml(t.name)}</span><b>♥ ${t.hp}</b></button>`).join('')}</div>
    <button class="wide" data-close-modal>Отмена</button></section></div>`;
  modalRoot.querySelector('.modal-close').focus();
  for(const button of modalRoot.querySelectorAll('[data-aim]')) button.onclick=()=>{
    modalRoot.replaceChildren();
    if(room?.revision!==revision) return showToast('Стол изменился. Выберите цель заново.');
    send(choices[Number(button.dataset.aim)].target);
  };
  return true;
}

let lastTable;
function updateHighlights() {
  const selected=app.querySelector('#target-monster')?.value;
  for(const node of app.querySelectorAll('.monster-section .card,.player-row')) {
    const id=node.dataset.cardId || 'player:'+node.dataset.player;
    node.classList.toggle('aimed',id===selected);
    node.classList.toggle('in-combat',id===room.game.combat?.targetId);
  }
}
document.addEventListener('change',e=>{ if(e.target.id==='target-monster') updateHighlights(); });

function tableFeedback() {
  const old=lastTable;
  lastTable=room;
  if(!room.game) return;
  updateHighlights();
  const game=room.game;
  const prev=old?.id===room.id ? old.game : null;
  if(old?.revision!==room.revision && modalRoot.querySelector('.aim')) modalRoot.replaceChildren();
  const top=game.stack.at(-1);
  const roll=top?.kind==='attackRoll' ? top : null;
  if(roll) {
    const target=game.combat?.duel?{name:game.combat.targetName,evasion:4}:game.activeMonsters.find(m=>m.id===game.combat?.targetId);
    const notice=app.querySelector('.pending span');
    if(notice && target) {
      notice.textContent='Бросок атаки · '+target.name+' · уклонение '+target.evasion+'+';
      const face=document.createElement('b');
      face.className='roll-face';
      face.textContent=String.fromCodePoint(0x267F+roll.roll)+' '+roll.roll;
      face.setAttribute('aria-label','Бросок атаки '+roll.roll);
      notice.prepend(face);
    }
  }
  if(!prev || old.revision===room.revision) return;
  const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cards=Array.from(app.querySelectorAll('.card'));
  const find=(id,selector)=>cards.find(c=>c.dataset.cardId===id && c.closest(selector));
  const animate=(node,frames,duration=390)=>{
    if(motion && node) node.animate(frames,{duration,easing:'ease-out'});
  };
  if(roll && (prev.stack.at(-1)?.id!==roll.id || prev.stack.at(-1)?.roll!==roll.roll))
    animate(app.querySelector('.roll-face'),[{transform:'rotate(-35deg) scale(.5)'},{transform:'rotate(8deg) scale(1.14)'},{transform:'none'}]);
  if(game.turn!==prev.turn) animate(app.querySelector('.turn-banner'),[{transform:'translateX(-10px)',filter:'brightness(1.8)'},{transform:'none',filter:'none'}]);
  const me=room.players.find(isMe), before=old.players.find(isMe);
  if(!me || !before) return;
  for(const card of me.hand) if(!before.hand.some(c=>c.id===card.id))
    animate(find(card.id,'.hand')?.querySelector('img'),[{opacity:0,transform:'translateY(45%) rotate(9deg)'},{opacity:1,transform:'none'}]);
  const messages=[];
  for(const p of room.players) {
    const prior=old.players.find(x=>x.id===p.id);
    if(!prior) continue;
    const deltas=[];
    for(const [key,icon] of [['hp','♥'],['coins','¢'],['souls','души'],['attack','⚔']]) {
      const diff=p[key]-prior[key];
      if(diff) deltas.push((diff>0?'+':'')+diff+' '+(key==='souls' && Math.abs(diff)===1?'душа':icon));
    }
    const row=Array.from(app.querySelectorAll('.player-row')).find(el=>el.dataset.player===p.id);
    if(p.souls>prior.souls) row?.querySelectorAll('.pip.filled').forEach((pip,i)=>{
      if(i>=prior.souls) animate(pip,[{transform:'scale(.3)'},{transform:'scale(1.7)',background:'#ffe194',boxShadow:'0 0 16px #fc6'},{transform:'none'}],640);
    });
    if(p.hp<prior.hp) animate(row,[{transform:'translateX(-4px)',background:'#9d3e51'},{transform:'translateX(4px)'},{transform:'none'}]);
    if(deltas.length) messages.push([p.name+'  '+deltas.join('  ·  '),p.hp<prior.hp?'hurt':p.souls>prior.souls?'soul':'gain']);
  }
  for(const m of prev.activeMonsters) {
    const now=game.activeMonsters.find(x=>x.id===m.id);
    if(!now || now.hp>=m.hp) continue;
    messages.push([m.name+'  −'+(m.hp-now.hp)+' ♥','hurt']);
    animate(find(m.id,'.monster-section')?.querySelector('img'),[{transform:'translateX(-5px)',filter:'sepia(1) saturate(6)'},{transform:'translateX(5px)'},{transform:'none',filter:'none'}]);
  }
  if(messages.length) {
    const fx=document.createElement('div');
    fx.className='changes';
    fx.setAttribute('role','status');
    for(const [message,tone] of messages) {
      const chip=document.createElement('div');
      chip.className=tone;
      chip.textContent=message;
      fx.append(chip);
    }
    document.querySelector('.changes')?.remove();
    document.body.append(fx);
    setTimeout(()=>fx.remove(),1750);
  }
}

let autoPass = false;
let passTimer;
function renderRoom() {
  clearTimeout(passTimer);
  if (!room) return renderLanding();
  const topRight = `<span class="status-dot"></span><span class="topbar-room">код <strong>${escapeHtml(room.id)}</strong></span><button class="btn btn-ghost" data-home="true">Выйти</button>`;
  const positions = ['.room-layout','.left-rail','.center-column','.right-sidebar','.hand','.slots.shop','.monster-section .slots','.log'].map(selector => {
    const node = document.querySelector(selector);
    return [selector,node?.scrollTop || 0,node?.scrollLeft || 0];
  });
  const selected = lastTable?.game?.turn===room.game?.turn ? document.querySelector('#target-monster')?.value : '';
  app.innerHTML = `<div class="room-app">${topbar(topRight)}<main class="room-layout"><div class="room-heading"><div><div class="eyebrow">${room.game ? (room.game.winner ? 'Итоги' : 'Партия') : 'Лобби'}</div><h1>${escapeHtml(room.name)}</h1></div>${tableControls()}</div>${room.game ? gameView() : lobbyView()}</main></div>`;
  for (const [selector,y,x] of positions) document.querySelector(selector)?.scrollTo(x,y);
  const target = document.querySelector('#target-monster');
  if (selected && target && [...target.options].some(o => o.value === selected)) target.value = selected;
  if(room.game?.trinity) app.querySelectorAll('[data-action="activateItem"],[data-action="playLoot"]').forEach(button=>{
    button.disabled=true;button.title='Щит Троицы блокирует предметы и добычу в этот ход';
  });
  if(room.game?.silence && room.game.silence!==saved.playerId) {
    app.querySelectorAll('[data-action="activateCharacter"],[data-action="activateItem"],[data-action="playLoot"]').forEach(button=>button.disabled=true);
  }
  if (room.game?.choice) {
    app.querySelectorAll('.js-action:not([data-action="choose"])').forEach(button=>button.disabled=true);
    if (room.game.choice.playerId===saved.playerId) {
      autoPass=false;
      app.querySelector('.choose')?.scrollIntoView({block:'nearest'});
    }
  }
  if (!room.game?.stack.length || room.game.winner) autoPass = false;
  const pass = document.querySelector('[data-action="passPriority"]:enabled');
  if (autoPass && pass && room.players.every(p => p.connected)) {
    passTimer = setTimeout(() => performAction('passPriority'), 420);
  }
  tableFeedback();
  if (room.game?.winner || room.players.some(p => !p.connected)) app.querySelectorAll('.js-action').forEach(button => button.disabled = true);
}

function lobbyView() {
  return `<section class="lobby-grid"><div class="lobby-panel"><div class="eyebrow">игроки · ${room.players.length}/${room.maxPlayers}</div><h2>Участники</h2><div class="players-lobby">${room.players.map((player) => `<div class="player-tile"><span class="avatar" style="background:${player.color}">${initials(player.name)}</span><div><strong>${escapeHtml(player.name)} ${player.id === room.hostId ? '✦' : ''}</strong><small>${player.id === saved.playerId ? 'это вы' : player.bot ? 'автоматический игрок' : player.connected ? 'подключен' : 'отошел от стола'}</small></div></div>`).join('')}</div><div style="margin-top:24px;display:flex;gap:10px;align-items:center"><button class="btn btn-primary js-action" data-action="start" ${room.hostId !== saved.playerId ? 'disabled' : ''}>${room.hostId === saved.playerId ? 'Начать игру' : 'Ждем хоста'} <span>→</span></button><span class="muted" style="font-size:12px">Для игры одному добавьте бота</span></div></div><aside class="lobby-panel"><div class="eyebrow">состав забега</div><h2>Выбранные дополнения</h2><div class="extension-chips">${room.expansionLabels.map((label) => `<span class="chip">${escapeHtml(label)}</span>`).join('')}</div><div class="bonus-option"><div><strong>Бонусные души</strong><small>Три случайные карты с общими целями</small></div>
  <button class="btn js-action" data-action="toggleBonus" aria-pressed="${room.bonusEnabled}" ${room.hostId===saved.playerId?'':'disabled'}>${room.bonusEnabled?'Включены':'Выключены'}</button></div><p class="lobby-tip" style="margin-top:22px">Нажмите на карту, чтобы прочитать её. Когда кто-то разыгрывает эффект, ответьте своей картой или передайте приоритет. Последний эффект срабатывает первым.</p><div class="rules"><strong>Цикл хода:</strong><br />зарядить предметы → получить 1 добычу → сыграть добычу, купить за 10¢ или атаковать → завершить ход.</div></aside></section>`;
}

function gameView() {
  const game = room.game; const me = room.players.find((player) => isMe(player)); const active = currentPlayer(); const canAct = isMyTurn() && !game.winner; const stackEmpty = game.stack.length === 0; const hasPriority = game.priorityPlayerId === saved.playerId;
  return `<section class="game-grid"><aside class="left-rail"><div class="panel players-panel"><div class="panel-label"><span>Игроки</span><span>души</span></div>${room.players.map((player, index) => playerRow(player, index === game.activePlayerIndex)).join('')}</div>${playerBoard(me)}</aside><div class="center-column">${game.winner ? `<div class="finished-banner"><div class="eyebrow">забег завершен</div><strong>${escapeHtml(game.winner.name)} первым собрал четыре души.</strong></div>` : `<div class="turn-banner ${hasPriority ? 'your-move':''}"><div><div class="phase">${phaseLabel(game.phase)}</div><strong>${escapeHtml(active?.name || '—')} ходит ${isMe(active) ? '— это вы' : ''}</strong></div><div class="turn-stat">Ход <strong>${game.turn}</strong><br />${game.choice ? (hasPriority?'Ваш выбор':'Ожидаем выбор') : game.stack.length ? `Стек · ${game.stack.length} · приоритет: ${escapeHtml(room.players.find((player) => player.id === game.priorityPlayerId)?.name || '—')}` : (canAct ? 'ваше решение' : 'наблюдайте')}</div></div>`}${actionBar(canAct, stackEmpty, hasPriority)}${tableView(canAct && stackEmpty && hasPriority && !me.dead)}${handView(me, hasPriority && !game.winner)}</div><aside class="right-sidebar"><div class="panel side-panel">${stackView(game)}</div><div class="panel side-panel">${combatView(game)}</div><div class="panel side-panel"><div class="panel-label"><span>Колоды</span><span>остаток</span></div>${deckRows(game)}</div><div class="panel side-panel"><div class="panel-label"><span>История ходов</span><span></span></div><div class="log">${game.log.map((line) => `<div class="log-line ${line.tone || ''}">${escapeHtml(line.text)}</div>`).join('')}</div></div></aside></section>`;
}

function playerRow(player, active) {
  const characterThumb = player.character ? `<img class="player-character-thumb" src="${player.character.asset}" alt="${escapeHtml(player.character.name)}" />` : `<span class="avatar" style="background:${player.color}">${initials(player.name)}</span>`;
  return `<div data-player="${escapeHtml(player.id)}" class="player-row ${active ? 'active' : ''}"><div class="player-line">${characterThumb}<div><strong>${escapeHtml(player.name)} ${isMe(player) ? '<span class="you">вы</span>' : ''}</strong><div class="muted" style="font-size:10px">${player.dead ? '💀 погиб' : (player.character ? escapeHtml(player.character.name) : 'персонаж')}</div></div></div><div class="player-resources"><span>♥ ${player.hp}/${player.maxHp}</span><span>⚔ ${player.attack}</span><span>¢ ${player.coins}</span><span>☘ ${player.handCount}</span></div><div class="soul-pips" role="img" aria-label="Души · ${player.souls} из 4">${[0,1,2,3].map((i) => `<i class="pip ${i < player.souls ? 'filled' : ''}"></i>`).join('')}</div></div>`;
}

function playerBoard(player) {
  if (!player) return '';
  const canActivate = room.game && room.game.priorityPlayerId === saved.playerId && !room.game.winner && !player.dead;
  const itemCard = (card, extra = '') => {
    const active = card.itemKind === 'active';
    const ready = card.charged !== false || Boolean(room.game.moves[card.id]);
    return cardView(card, active && canActivate && ready ? 'activateItem' : '', active && canActivate && ready ? 'активировать' : active && !ready ? 'разряжен' : '', `inventory-card ${extra}`);
  };
  const compactCards = (cards, label, empty) => `<div class="inventory-group"><div class="inventory-title"><span>${label}</span><small>${cards.length}</small></div><div class="inventory-grid">${cards.length ? cards.map((card) => itemCard(card)).join('') : `<div class="inventory-empty">${empty}</div>`}</div></div>`;
  return `<section class="panel player-board"><div class="panel-label"><span>Ваше поле</span><span>${player.hp}/${player.maxHp} HP</span></div><div class="board-character">${player.character ? cardView(player.character, '', '', 'character-card') : '<div class="card-empty">персонаж не выбран</div>'}<div class="board-stats"><strong>${escapeHtml(player.name)}</strong><span>¢ ${player.coins} · ♥ ${player.hp}/${player.maxHp}</span><span>⚔ ${player.attack} · души ${player.souls}/4</span><small>${player.characterCharged ? 'персонаж заряжен' : 'персонаж разряжен'}</small></div></div>${player.startingItem ? `<div class="starting-item"><div class="inventory-title"><span>Стартовый предмет</span><small>${player.startingItem.itemKind === 'active' ? 'активный' : 'пассивный'}</small></div>${itemCard(player.startingItem, 'starting-card')}</div>` : ''}${compactCards(player.activeItems || [], 'Активные предметы', 'нет активных предметов')}${compactCards(player.passiveItems || [], 'Пассивные предметы', 'нет пассивных предметов')}${compactCards(player.curses || [], 'Проклятия', 'нет проклятий')}</section>`;
}

function itemRoomsView(game) {
  if(!game.itemRooms.length) return '';
  const mine=isMyTurn() && game.priorityPlayerId===saved.playerId && !game.choice && !game.winner && !currentPlayer().dead;
  return `<section class="panel room-section"><h2>Комнаты из предметов</h2>
    <small>Доступны в свой ход · ${escapeHtml(currentPlayer().name)}</small>
    <div class="inventory-grid">${game.itemRooms.map(item=>{
      const active=item.itemKind==='active';
      const ready=mine && active && (item.charged!==false || game.moves[item.id]);
      return cardView(item,ready?'activateItem':'',ready?'Активировать':active?'Разряжено':'Пассивно');
    }).join('')}</div></section>`;
}

function bonusView(cards) {
  if(!cards?.length) return '';
  const hints={soul_of_greed:'25 монет',soul_of_gluttony:'10 карт в руке',soul_of_guppy:'2 предмета Гаппи',
    soul_of_envy:'3 души у игрока',soul_of_sloth:'4 предмета у игрока',
    soul_of_pride:'Сокровища',soul_of_wrath:'Смерти игроков',soul_of_lust:'Победы над монстрами'};
  return `<section class="panel bonus-panel"><h2>Бонусные души</h2><div class="hand">${cards.map(card=>`<div class="slot">${cardView(card)}<small>${hints[card.key]||''}</small>
    ${['soul_of_pride','soul_of_wrath','soul_of_lust'].includes(card.key)?`<progress value="${card.counters}" max="6"></progress> ${card.counters}/6`:''}</div>`).join('')}</div></section>`;
}
function tableView(canAct) {
  const me = room.players.find(isMe);
  const game = room.game;
  const canBuy = canAct && me.coins >= game.shopPrice && me.canPurchase;
  const canBuyDeck = canAct && me.coins >= game.deckPrice && me.canPurchase;
  const canAttack = canAct && (me.unlimitedAttacks || me.attacksMade < 1 + me.extraAttacks);
  const duels=game.opponents?.length?`<section class="panel"><div class="panel-label">Поединки</div><div class="seat-tools">${game.opponents.map(q=>`<button class="btn js-action" data-action="duel" data-id="${escapeHtml(q.id)}" ${canAttack && !game.deckAttacks && !game.forcedMonster?'':'disabled'}>Атаковать · ${escapeHtml(q.name)} · ${q.evasion}+</button>`).join('')}</div></section>`:'';
  return `${duels}${game.attackTax?`<div class="phase">Налог за атаку · ${game.attackTax}¢</div>`:''}<section class="panel table-section shop-section"><h2>Магазин <small>${!me.canPurchase ? 'Покупка совершена' : 'У вас '+me.coins+'¢'}</small></h2><div class="slots shop">${game.shop.map((card, index) => { card.__index = index; return `<div class="slot"><div class="slot-label">Цена · ${game.shopPrice}¢</div>${cardView(card, canBuy ? 'buy' : '', canBuy ? 'купить' : '')}</div>`; }).join('') || '<div class="card-empty">Магазин пуст</div>'}<div class="slot"><div class="slot-label">из колоды</div><div class="${game.topTreasure?'visible-deck':'card-empty'}">${game.topTreasure?cardView(game.topTreasure):'<span>?</span>'}<button class="btn btn-ghost js-action" data-action="buyDeck" ${canBuyDeck ? '' : 'disabled'}>Купить · ${game.deckPrice}¢</button></div></div></div></section><section class="panel table-section monster-section"><h2>Монстры <small>${me.attacksMade} / ${me.unlimitedAttacks?'∞':1+me.extraAttacks} атак</small></h2><div class="slots">${game.activeMonsters.map((monster, index) => { monster.__index = index; return `<div class="slot"><div class="slot-label">${monster.hp}/${monster.maxHp} ♥ · ${monster.attackable ? monster.evasion+'+' : '—'} ⚄ · ${monster.attack} ⚔${monster.souls ? ` · ☠ ${monster.souls}` : ''}${monster.treasures ? ` · ◈ ${monster.treasures}` : ''}</div>${cardView(monster, canAttack && !game.deckAttacks && (!game.forcedMonster || game.forcedMonster===monster.id) && monster.attackable ? 'attack' : '', canAttack && !game.deckAttacks && (!game.forcedMonster || game.forcedMonster===monster.id) && monster.attackable ? 'атаковать' : '')}</div>`; }).join('') || '<div class="card-empty">Монстры ждут</div>'}<div class="slot"><div class="slot-label">из колоды</div><div class="card-empty"><span style="font-size:28px">?</span><button class="btn btn-ghost js-action" data-action="attackDeck" ${!game.forcedMonster && (canAttack || canAct && game.goldKey) ? '' : 'disabled'}>Атаковать</button></div></div></div></section>${bonusView(game.bonusSouls)}${itemRoomsView(game)}${game.activeRoom ? `<section class="panel table-section room-section"><h2>Комната</h2><div class="room-card-on-table">${cardView(game.activeRoom)}<div><h3>${escapeHtml(game.activeRoom.name)}</h3><p>Нажмите на карту для просмотра. После победы над монстром можно сменить комнату.</p></div></div></section>` : ''}`;
}

function targetChips(targets,firstId) {
  return `<div class="target-chips">${targets.map((p,i)=>{
    const card=p.character||p;
    const label=isMe(p)?p.name+' · вы':p.name;
    return `<button class="js-action target-chip" data-action="choose" data-index="${i}">
      ${card.asset?`<img alt="" src="${escapeHtml(card.asset)}">`:''}
      <span>${escapeHtml(label)}${firstId===p.id?'<small>✓ 1 урон выбран</small>':''}<small>♥ ${p.hp} · ⚔ ${p.attack}${p.coins!=null?' · '+p.coins+'¢':''}</small></span></button>`;
  }).join('')}</div>`;
}
const normalizeSearch=value=>value.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
document.addEventListener('input',event=>{
  if(event.target.id!=='choice-search') return;
  const panel=event.target.closest('.choose');
  const term=normalizeSearch(event.target.value);
  let count=0;
  for(const entry of panel.querySelectorAll('.choice-grid .card')) {
    entry.hidden=!normalizeSearch(entry.getAttribute('aria-label')).includes(term);
    if(!entry.hidden) count++;
  }
  panel.querySelector('output').textContent=count?'Найдено · '+count:'Совпадений нет';
  panel.querySelector('.choice-grid').scrollTop=0;
});

function choicePanel(choice) {
  const who = room.players.find(p=>p.id===choice.playerId);
  if (!isMe(who)) return `<div class="controls">Выбор делает ${escapeHtml(who.name)}…</div>`;
  if(choice.kind==='menu') return `<section class="panel choose"><div class="panel-label">${escapeHtml(choice.menu.title)}</div><div class="seat-tools" style="flex-wrap:wrap;max-height:42vh;overflow:auto">
    ${choice.menu.labels.map((label,i)=>`<button class="btn js-action" data-action="choose" data-index="${i}">${escapeHtml(label)}</button>`).join('')}</div></section>`;
  if(['missingPage','lostCoin','cheese'].includes(choice.kind)) {
    const coin=choice.kind!=='cheese';
    return `<section class="panel choose"><div class="panel-label">${choice.kind==='missingPage'?'Недостающая страница · выпало 5':coin?'Папина потерянная монета · выпала 1':'Тёрка · верхняя карта добычи'}</div>
      ${coin?'':`<div class="hand">${cardView(choice.cards[0])}</div>`}
      <div class="seat-tools"><button class="btn js-action" data-action="choose" data-index="0">Оставить</button>
      <button class="btn btn-primary js-action" data-action="choose" data-index="1">${coin?'Перебросить':'Сбросить'}</button></div></section>`;
  }
  if(choice.kind==='heart') return `<section class="panel choose"><div class="panel-label">Святое сердце · выпала единица</div>
    <div class="seat-tools"><button class="btn js-action" data-action="choose" data-index="0">Оставить 1</button>
    <button class="btn btn-primary js-action" data-action="choose" data-index="1">Изменить на 6</button></div></section>`;
  if(choice.kind==='fruit') return `<section class="panel choose"><div class="panel-label">Фруктовый пирог · какую колоду посмотреть?</div><div class="seat-tools">
    ${choice.cards.map((c,i)=>`<button class="btn js-action" data-action="choose" data-index="${i}">${escapeHtml(c.name)}</button>`).join('')}</div></section>`;
  if(choice.kind==='classic' || choice.kind==='bargain') {
    const dice=choice.kind==='classic';
    const options=dice ? choice.rolls.map(n=>'⚄ Выбрать '+n) : ['Получить 1¢','Отказаться'];
    return `<section class="panel choose"><div class="panel-label">${dice?'Классический бросок · выберите результат':'Сделка хранителя · если вы согласитесь, владелец тоже получит 1¢'}</div>
      <div class="actions">${options.map((label,i)=>`<button class="btn js-action" data-action="choose" data-index="${i}">${label}</button>`).join('')}</div></section>`;
  }
  if(choice.kind==='eventTarget') {
    const title={classicJudge:'Выпало '+choice.rolls?.join(' и ')+' · кто выберет результат?',soulbond:'Связь душ · выберите другого игрока, который погибнет',virtuesDamage:'Книга добродетелей · кому нанести 1 урон?',virtuesLoot:'Книга добродетелей · с кем взять по карте добычи?',soul_of_envy:'Душа Зависти · выберите игрока с минимумом душ',soul_of_sloth:'Душа Лени · выберите игрока с минимумом предметов',pestilence:choice.firstTarget?'Мор · 2 из 2. Можно выбрать ту же цель':'Мор · распределите 2 урона. Выберите первую цель',pride:'Гордыня · кто сбросит две карты?',greedling:'Кто потеряет 7¢?',dank_globin:'Кто сбросит две карты?',
      moms_eye:'Чью руку посмотреть?',wizoob:'Кто потеряет душу?',the_lamb:'У кого забрать душу?',
      satan:'Сатана · выберите игрока, который погибнет',ring_of_flies:'У кого взять случайную карту?',lust_for_blood:'Жажда крови · выберите соперника для поединка',greed_event:'Алчность · кто потеряет монеты?',soulRecipient:'Кому передать душу?',
      wrathVote:'Гнев · проголосуйте за другого игрока',wrathWinner:'Кто получит право украсть душу?',wrathTake:'У кого забрать душу?',
      policePick:'Выберите вора по договорённости с другими соперниками',policeGuess:'Кто из игроков вор?',
      towerMonster:'Проклятие башни · нанесите 1 урон монстру',brainMonster:'Мозг Боба · 1 урон монстру',brainPlayer:'Мозг Боба · 1 урон игроку',
      tnt_barrel:'Бочка · выберите игрока или монстра',double_treasure:'С кем поделиться сокровищем?',betrayal:'Предательство · выберите соперника',golden_troll_bomb:'Кто получит 2 урона?'};
    return `<section class="panel choose"><div class="panel-label">${title[choice.event]}</div>
      ${['moms_eye','the_lamb'].includes(choice.event)?'<button class="btn js-action" data-action="choose" data-index="-1">Пропустить</button>':''}
      ${targetChips(choice.targets.map(t=>room.players.find(p=>p.id===t)||room.game.activeMonsters.find(m=>m.id===t)),choice.firstTarget)}</section>`;
  }
  if(choice.kind==='curse') return `<section class="panel choose"><div class="panel-label">Кому передать проклятие?</div>
    <div class="curse-picker">${cardView(choice.cards[0])}${targetChips(room.players)}</div></section>`;
  if(choice.kind==='deal') return `<section class="panel choose"><div class="panel-label">${escapeHtml(choice.cards[0].name)} · ♥ ${who.hp}</div>
    <div class="deal-actions">${['Сбросить событие','Взять 2 карты добычи','Выбрать сокровище'].map((text,i)=>
      `<button class="btn js-action" data-action="choose" data-index="${i}">${text} <b>${i?'−'+i+' ♥':'Без урона'}</b></button>`).join('')}</div></section>`;
  if(choice.kind==='room') return `<section class="panel choose">
    <div class="panel-label">Конец хода · ${escapeHtml(choice.cards[0].name)}</div>
    <p>Вы победили монстра. Сменить комнату перед следующим ходом?</p>
    <div class="seat-tools"><button class="btn btn-ghost js-action" data-action="choose" data-index="0">Оставить</button>
    <button class="btn btn-primary js-action" data-action="choose" data-index="1">Сменить комнату</button></div></section>`;
  if(choice.kind==='scry') return `<section class="panel choose">
    <div class="panel-label">Только для вас · верхняя карта</div>
    <div class="hand">${cardView(choice.cards[0])}</div>
    <div class="seat-tools"><button class="btn js-action" data-action="choose" data-index="0">Оставить сверху</button>
    <button class="btn btn-primary js-action" data-action="choose" data-index="1">Под колоду</button></div></section>`;
  const selected=choice.selected || [];
  const deckName={monsterDeck:'Монстры',lootDeck:'Добыча',treasureDeck:'Сокровища'}[choice.deck] || 'Колода';
  const prompts = {
    volt:'9 вольт · перезарядите до двух своих предметов',
    options:'Больше вариантов · две верхние карты сокровищ',
    ouija:'Спиритическая доска · выберите событие или отправьте остаток под колоду',
    clearShop:'Непостоянный · выберите товар для сброса',
    glitch:'Глюк · выберите предмет магазина для копирования способностей',
    borrow:'Лемегетон · выберите невечный предмет для уничтожения',
    stealPrize:'Мёртвая рука мамы · заберите предмет',
    shadow:'Тень · какой предмет потеряет погибший игрок?',
    restock:'Пополнение · выберите товары для замены',
    momsBox:'Мамина шкатулка · взять карту и сбросить одну?',
    razor:'Мамина бритва · нанести 1 урон бросившему кубик?',
    swapMine:'Палец · какой предмет отдать?',swapTheirs:'Какой предмет получить взамен?',
    deadBird:'Мёртвая птица · выберите добычу соперника',
    spider:'Паучий мод · заменить монстра вне боя',
    coverSlot:'D10 · накрыть монстра верхней картой колоды',
    patch:'Выберите предмет · '+({heart:'+1 здоровье',sword:'+1 атака',die:'+1 к броску атаки'}[choice.badge]||''),
    keeper:'Тайно расположите карты · первая окажется сверху',
    bossRush:'Выберите босса для обязательной атаки',
    recharge:'Какой предмет перезарядить?',smash:'Зуб Монстро · уничтожьте один предмет',
    dress:'Трюмо · выберите предметы для замены',
    fatigue:'Усталость · перезарядите один предмет',
    eventDiscard:'Событие · выберите карту для сброса',
    deeper:'Верните любых монстров из сброса · первый выбранный окажется сверху',
    findTreasure:'Выберите сокровище · остальные карты будут перемешаны',
    vote:'Голосование · выберите предмет для уничтожения',giveLoot:'Отдайте одну карту добычи',
    shopGift:'Выберите предмет из магазина',
    swapFrom:'Инкуб · возьмите карту для обмена',swapGive:'Инкуб · отдайте одну карту взамен',
    returnTop:'Верните одну карту на верх колоды',discardOne:'Сбросьте одну карту',
    endOrder:'Конец хода · какой предмет сработает первым?',
    exchange:'Голова козла · выберите карты для обмена',
    endDiscard:'Конец хода · выберите карту для сброса',
    eden:'Эдем · выберите вечный стартовый предмет',
    golden:'Выберите предмет для золотого жетона',joker:'Возьмите карту из руки соперника',
    recover:'Верните монстра из сброса',copy:'Скопируйте способность предмета',
    berkano:'Уничтожьте выбранный предмет',rerollItem:'Замените предмет',
    order:`${deckName} · выберите карту № ${selected.length+1} сверху`, penalty:'Штраф смерти · сбросьте одну карту',
    destroy:'Штраф смерти · уничтожьте предмет', sell:'Отдайте предмет', take:'Выберите новый предмет',
    discard:'Лимит руки · сбросьте карту', peek:'Только для вас'
  };
  const searchable=choice.cards.length>8;
  const exchanging=choice.kind==='exchange';
  return `<section class="panel choose"><div class="panel-label" aria-live="polite">${prompts[choice.kind]}</div>
    ${choice.kind==='order' || exchanging ? `<div class="pick-summary">
      <small>${exchanging?'Сбросьте любое число карт и возьмите столько же. Выбор последней карты завершит обмен.':'Только для вас · последняя карта займёт оставшееся место.'}</small>
      ${selected.length ? `<ol>${selected.map(card=>`<li>${escapeHtml(card.name)}</li>`).join('')}</ol>`:''}</div>`:''}
    ${['volt','ouija','joker','stealPrize','deadBird','razor','momsBox','swapMine','spider','coverSlot','restock'].includes(choice.kind)?'<button class="btn js-action" data-action="choose" data-index="-1">'+(choice.kind==='restock'?'Завершить выбор':'Пропустить')+'</button>':''}
    ${['dress','deeper'].includes(choice.kind)?'<button class="btn js-action" data-action="choose" data-index="-1">Готово · выбрано '+selected.length+'</button>':''}
    ${choice.kind==='recharge'?'<button class="btn js-action" data-action="choose" data-index="-1">Не перезаряжать</button>':''}
    ${choice.kind==='shopGift'?'<button class="btn js-action" data-action="choose" data-index="-1">Отказаться</button>':''}
    ${choice.kind==='swapFrom'?'<button class="btn js-action" data-action="choose" data-index="-1">Не обмениваться</button>':''}
    ${exchanging?`<button class="btn btn-primary js-action" data-action="choose" data-index="-1">${selected.length?'Обменять · '+selected.length:'Пропустить'}</button>`:''}
    ${searchable?`<div class="choice-search"><input type="search" autocomplete="off" id="choice-search" placeholder="Поиск по названию" aria-label="Поиск по названию"><output aria-live="polite">Карт · ${choice.cards.length}</output></div>`:''}
    <div class="hand ${searchable?'choice-grid':''}">${choice.cards.map((card,index)=>cardView({...card,__index:index},['options','peek'].includes(choice.kind)?'':'choose',exchanging?'В обмен':'Выбрать')).join('')}</div>
    ${['options','peek'].includes(choice.kind)?'<button class="btn-primary js-action" data-action="choose" data-index="0">Продолжить</button>':''}</section>`;
}

function abilityDialog(card,moves) {
  const me=room.players.find(isMe);
  const revision=room.revision;
  const costText=cost=>[
    cost.tap?'Разрядить':'',cost.hp?`${cost.hp} ♥`:'',cost.coins?`${cost.coins}¢`:'',
    cost.tokens?`◆ ${cost.tokens}`:'',cost.discard===2?'Сбросить 2 карты':cost.discard?'Сбросить карту':'',cost.sacrifice?'Уничтожить 2 предмета':''
  ].filter(Boolean).join(' + ');
  const submit=(move,payment)=>{
    modalRoot.replaceChildren();
    if(room?.revision!==revision) return showToast('Положение на столе изменилось');
    performAction('activateItem',{cardId:card.id,ability:move.id,payment});
  };
  modalRoot.innerHTML=`<div class="modal-backdrop" data-close-modal>
    <section class="modal aim ability" role="dialog" aria-modal="true" aria-label="Способности">
      <button class="modal-close" aria-label="Закрыть" data-close-modal>×</button>
      <div class="eyebrow">Способности</div><h2>${escapeHtml(card.name)}</h2>
      <p class="ability-wallet">◆ ${card.counters} · ${me.coins}¢ · В руке ${me.hand.length}</p>
      <div class="ability-list">${moves.map((m,i)=>`<button data-ability="${i}" ${m.disabled?'disabled':''}>
        <span>${escapeHtml(m.label)}</span><b>${costText(m.cost)}</b></button>`).join('') || '<p>Пока нет подходящих целей.</p>'}</div>
      <button class="wide" data-close-modal>Отмена</button>
    </section></div>`;
  modalRoot.querySelector('.modal-close').focus();
  for(const button of modalRoot.querySelectorAll('[data-ability]')) button.onclick=()=>{
    const move=moves[Number(button.dataset.ability)];
    if(move.cost.sacrifice || move.cost.discard===2) {
      const loot=move.cost.discard===2;
      const candidates=loot?me.hand:me.treasures.filter(t=>!t.eternal);
      const list=modalRoot.querySelector('.ability-list');
      const chosen=new Set();
      list.innerHTML=`<p>${loot?'Выберите две карты добычи для оплаты':'Выберите два предмета для уничтожения'}</p>
        ${candidates.map((c,i)=>`<button data-sacrifice="${i}" aria-pressed="false"><img src="${c.asset}" alt=""><span>${escapeHtml(c.name)}</span><b>Выбрать</b></button>`).join('')}
        <button data-confirm disabled>${loot?'Сбросить':'Уничтожить'} выбранные</button><button data-back>Назад</button>`;
      const confirm=list.querySelector('[data-confirm]');
      list.querySelector('[data-back]').onclick=()=>abilityDialog(card,moves);
      for(const option of list.querySelectorAll('[data-sacrifice]')) option.onclick=()=>{
        const index=Number(option.dataset.sacrifice);
        const id=loot?index:candidates[index].id;
        if(chosen.has(id)) chosen.delete(id);
        else if(chosen.size<2) chosen.add(id);
        option.setAttribute('aria-pressed',String(chosen.has(id)));
        option.querySelector('b').textContent=chosen.has(id)?(loot?'✓ Сбросить':'✓ Уничтожить'):'Выбрать';
        confirm.disabled=chosen.size!==2;
      };
      confirm.onclick=()=>submit(move,[...chosen]);
      return;
    }
    if(!move.cost.discard) return submit(move);
    const list=modalRoot.querySelector('.ability-list');
    list.innerHTML=`<p>Выберите карту для оплаты</p>
      ${me.hand.map((c,i)=>`<button data-pay="${i}"><img src="${c.asset}" alt=""><span>${escapeHtml(c.name)}</span><b>Сбросить</b></button>`).join('')}
      <button class="wide" data-back>Назад</button>`;
    list.querySelector('[data-back]').onclick=()=>abilityDialog(card,moves);
    for(const option of list.querySelectorAll('[data-pay]')) option.onclick=()=>submit(move,Number(option.dataset.pay));
    list.querySelector('[data-pay]')?.focus();
  };
}

function cardAction(button) {
  const type=button.dataset.action;
  const index=Number(button.dataset.index);
  if(type==='activateCharacter' && button.dataset.mode) return performAction(type,{mode:button.dataset.mode});
  if (['buy','choose'].includes(type)) return performAction(type,{index});
  if(type==='duel') return performAction('attack',{duel:button.dataset.id});
  if (['attack','attackDeck'].includes(type)) return performAction('attack',{target:type==='attackDeck'?'deck':index});
  if (!['playLoot','activateItem'].includes(type)) return performAction(type);
  const selected=document.querySelector('#target-monster')?.value;
  const target=selected?.startsWith('player:')?{playerId:selected.slice(7)}:selected?{monsterId:selected}:{};
  const card=JSON.parse(decodeURIComponent(button.closest('.card').dataset.card));
  if(type==='activateItem' && room.game.moves[card.id]) return abilityDialog(card,room.game.moves[card.id]);
  if (['the_d6','book_of_belial','i_the_magician','dice_shard'].includes(card.key) && !room.game.stack.some(e=>e.kind==='attackRoll')) return showToast('Дождитесь броска атаки в стеке');
  const options={mini_mush:[-1,-2],godhead:[1,6],lucky_foot:[1,2],i_the_magician:[1,2,3,4,5,6],book_of_belial:[-1,1],xiv_temperance:[1,2]}[card.key];
  const send=()=>performAction(type,type==='playLoot'?{index,target}:{cardId:card.id,target});
  if(!options && targetDialog(card,chosen=>{
    delete target.playerId;
    delete target.monsterId;
    Object.assign(target,chosen);
    send();
  },selected)) return;
  if(!options) return send();
  const revision=room.revision;
  modalRoot.innerHTML=`<div class="modal-backdrop" data-close-modal><div class="modal">
    <button class="modal-close" data-close-modal>×</button><h2>${escapeHtml(card.name)}</h2>
    <p class="lobby-tip">${escapeHtml(card.effectHint || 'Измените результат броска')}</p>
    <div class="seat-tools">${options.map(n=>`<button class="btn-primary" data-value="${n}">${n}</button>`).join('')}</div></div></div>`;
  modalRoot.querySelectorAll('[data-value]').forEach(option=>option.onclick=()=>{
    modalRoot.replaceChildren();
    if(room?.revision!==revision) return showToast('Положение на столе изменилось');
    target.value=Number(option.dataset.value);
    send();
  });
}

function actionBar(canAct, stackEmpty, hasPriority) {
  if(room.game.choice) return choicePanel(room.game.choice);
  const me = room.players.find((player) => isMe(player));
  const targets = room.game.activeMonsters.map((monster, index) => `<option value="${escapeHtml(monster.id)}">${index + 1}. ${escapeHtml(monster.name)}</option>`).join('');
  if (room.game.winner) return '';
  const effect = room.game.stack.at(-1);
  const notice = effect ? `<div class="pending" aria-live="polite"><span>${escapeHtml(effect.label)}</span>
    <button class="btn btn-primary js-action" data-action="passPriority" ${hasPriority ? '' : 'disabled'}>Передать приоритет →</button>
    <label title="Остановится, когда стек опустеет"><input type="checkbox" id="auto-pass" ${autoPass ? 'checked' : ''}> Пропустить до конца стека</label></div>` : '';
  const required=room.game.activeMonsters.find(m=>m.id===room.game.forcedMonster);
  return `<div class="controls">${room.game.mustAttack && !room.game.deckAttacks?'<div class="phase">Совершите обязательную атаку</div>':''}${room.game.deckAttacks?`<div class="phase">Засада · атакуйте колоду монстров ещё ${room.game.deckAttacks} раз</div>`:''}${required?`<div class="phase">Обязательная атака · ${escapeHtml(required.name)}</div>`:''}${notice}<div class="action-bar">
    <label class="target-picker">Цель <select id="target-monster">
      <option value="">Выбрать позже</option><optgroup label="Монстры">${targets}</optgroup>
      <optgroup label="Игроки">${room.players.filter(p=>!p.dead).map(p=>`<option value="player:${p.id}">${escapeHtml(p.name)}</option>`).join('')}</optgroup></select></label>
    <button class="btn btn-ghost js-action" data-action="activateCharacter" title="Получить дополнительный розыгрыш добычи" ${hasPriority && me.characterCharged && !me.dead ? '' : 'disabled'}>↻ Персонаж</button>
    ${me.character?.key==='the_capricious'?`<button class="btn btn-ghost js-action" data-action="activateCharacter" data-mode="clearShop" ${hasPriority && me.characterCharged && !me.dead && room.game.shop.length?'':'disabled'}>↻ Сбросить товар</button>`:''}
    ${stackEmpty ? `<button class="btn btn-primary js-action" data-action="endTurn" ${canAct && hasPriority && !room.game.mustAttack && !room.game.deckAttacks && !room.game.forcedMonster ? '' : 'disabled'}>Завершить ход →</button>` : ''}
    </div></div>`;
}

function handView(me, canAct) {
  const canPlay = Boolean(me && !room.game.trinity && (!room.game.silence || room.game.silence===me.id) && !room.game.choice && !room.game.winner && !me.dead && (me.unlimitedLoot || me.lootPlayed < Number(isMyTurn()) + me.extraLoot) && (canAct || room.game.stack.length) && room.game.priorityPlayerId === saved.playerId);
  return `<section class="panel hand-panel"><div class="panel-label"><span>Ваша добыча · ${me?.hand?.length || 0}/${me.handLimit}</span><span>${canPlay ? 'можно разыграть карту' : 'карты скрыты от других'}</span></div><div class="hand">${me?.hand?.length ? me.hand.map((card, index) => { card.__index = index; return cardView(card, canPlay ? 'playLoot' : '', canPlay ? 'разыграть' : ''); }).join('') : '<div class="hand-empty">Рука пуста</div>'}</div></section>`;
}

function stackView(game) {
  if (!game.stack.length) return '<div class="panel-label"><span>Стек</span><span>пуст</span></div><div class="combat-note">Действия и броски появятся здесь. Последний эффект разрешается первым.</div>';
  return `<div class="panel-label"><span>Стек эффектов</span><span>${game.stack.length} карт</span></div><div class="stack-list">${[...game.stack].reverse().map((effect, index) => `<div class="stack-item ${index === 0 ? 'top' : ''}"><span class="stack-index">${game.stack.length - index}</span><div><strong>${escapeHtml(effect.label)}</strong><small>${escapeHtml(effect.sourceName || '')}</small></div></div>`).join('')}</div><div class="combat-note" style="margin-top:8px">Сверху разрешится: <strong>${escapeHtml(game.stack[game.stack.length - 1].label)}</strong></div>`;
}

function combatView(game) {
  const pending=game.stack.findLast(e=>e.kind==='attackRoll');
  if(game.combat && pending) return `<div class="panel-label">Бросок атаки <small>в стеке</small></div>
    <div class="dice">${pending.roll}</div><div class="combat-note">${escapeHtml(game.combat.targetName)} · результат ещё можно изменить.</div>`;
  if (!game.combat && game.lastRoll) return `<div class="panel-label">Последний бросок</div><div class="dice">${game.lastRoll}</div>`;
  if (!game.combat) return '<div class="panel-label"><span>Последний бросок</span><span>—</span></div><div class="combat-note">Здесь появится результат атаки.<br />Держите кубик ближе.</div>';
  return `<div class="panel-label"><span>Последний бросок</span><span>${game.combat.hit === null ? 'бой' : (game.combat.hit ? 'попадание' : 'промах')}</span></div><div class="dice">${game.lastRoll || '?'}</div><div class="combat-note"><strong>${escapeHtml(game.combat.playerName)}</strong> атакует «${escapeHtml(game.combat.targetName)}».<br />${game.combat.hit === null ? 'Ожидание броска.' : (game.combat.hit ? 'Удар достиг цели.' : 'Урон идет игроку; бой продолжается.')}</div>`;
}

function deckRows(game) { return Object.entries({ добыча:game.decks.loot, сокровища:game.decks.treasure, монстры:game.decks.monster, комнаты:game.decks.room }).map(([label, count]) => `<div class="deck-row"><span>${label}</span><strong>${count}</strong></div>`).join(''); }

async function performAction(type, payload = {}) {
  try { await api(`/api/rooms/${room.id}/action`, { method:'POST', body:JSON.stringify({ playerId:saved.playerId, revision:room.revision, type, payload }) }); }
  catch (error) { showToast(error.message); }
}

document.addEventListener('click', (event) => {
  if (event.target.id === 'auto-pass') {
    autoPass = event.target.checked;
    renderRoom();
    return;
  }
  if (event.target.closest('[data-home]')) {
    event.preventDefault();
    if (room?.game && !room.game.winner) {
      clearTimeout(passTimer);
      autoPass=false;
      roomStream?.close();
      const alone=room.players.filter(p=>!p.bot).length===1;
      app.innerHTML = `<div class="waiting"><h2>Партия приостановлена</h2>
      <button class="btn btn-primary" id="resume">Вернуться за стол</button>
      ${alone?'<button id="abandon">Завершить партию и выйти</button>':'<p>Остальные игроки ждут вашего возвращения.</p>'}</div>`;
      document.querySelector('#resume').onclick=restoreRoom;
      if(alone) document.querySelector('#abandon').onclick=async()=>{
        if(!confirm('Завершить партию? Восстановить её не получится.')) return;
        try {
          await api('/api/rooms/'+room.id+'/action',{method:'POST',body:JSON.stringify({playerId:saved.playerId,type:'abandon'})});
          returnHome();
        } catch(error) { showToast(error.message); }
      };
      return;
    }
    if (room && !room.game) performAction('leaveLobby');
    returnHome();
    return;
  }
  const join = event.target.closest('.js-join'); if (join) { joinRoom(join.dataset.roomId); return; }
  const action = event.target.closest('.js-action');
  if (action) return cardAction(action);
  const card = event.target.closest('.card'); if (card) { try { const data = JSON.parse(decodeURIComponent(card.dataset.card)); modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><button aria-label="Закрыть" class="modal-close" data-close-modal>×</button><img src="${data.asset}" alt="${escapeHtml(data.name)}" /><div class="modal-caption"><h3>${escapeHtml(data.name)}</h3><p>${escapeHtml(data.set)} · ${escapeHtml(data.category)}</p>${data.effectHint ? `<div class="effect-note"><strong>Эффект</strong> ${escapeHtml(data.effectHint)}</div>` : ''}</div></div></div>`; } catch {} }
  if (event.target.matches('[data-close-modal]')) modalRoot.innerHTML = '';
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { if(modalRoot.childElementCount) {modalRoot.replaceChildren();return;} const picker=app.querySelector('#target-monster'); if(picker){picker.value='';updateHighlights();} }
  if (event.target.matches('.card') && ['Enter',' '].includes(event.key)) {
    event.preventDefault();
    event.target.click();
  }
});
function returnHome() {
  roomStream?.close();
  clearTimeout(passTimer);
  room=null;
  saved.roomId='';
  saved.playerId='';
  localStorage.removeItem('basement-room-id');
  localStorage.removeItem('basement-player-id');
  modalRoot.replaceChildren();
  loadLanding();
}
async function loadLanding() {
  try { config = await api('/api/config'); rooms = await api('/api/rooms'); } catch (error) { showToast(error.message); }
  renderLanding();
}

async function restoreRoom() {
  if (!saved.roomId || !saved.playerId) return loadLanding();
  try {
    const response = await api(`/api/rooms/${encodeURIComponent(saved.roomId)}?playerId=${encodeURIComponent(saved.playerId)}`);
    enterRoom(response.room, saved.playerId);
  } catch (error) {
    if (![403,404].includes(error.status)) {
      showToast('Проверяем соединение…');
      setTimeout(restoreRoom,2500);
      return;
    }
    saved.roomId = '';
    saved.playerId = '';
    localStorage.removeItem('basement-room-id');
    localStorage.removeItem('basement-player-id');
    loadLanding();
  }
}

restoreRoom();
