import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { withTestServer } from './harness.mjs';

const root = new URL('../', import.meta.url);
const read = (file) => fs.readFile(new URL(file, root), 'utf8');

const html = await read('public/index.html');
const css = await read('public/styles.css');
const app = await read('public/app.js');

assert.match(html, /name="viewport"/);
assert.match(html, /styles\.css\?v=20261213-1/);
assert.match(html, /app\.js\?v=20261213-2/);
assert.match(app, /class="landing-grid"/);
assert.match(app, /<section class="landing-copy">[\s\S]*?<\/section>\s*<form class="create-card"/);
assert.match(app, /id="create-form"/);
assert.match(app, /id="rooms-grid"/);
assert.match(app, /restoreRoom\(\)/);
assert.match(app, /EventSource\('\/api\/rooms\/stream'\)/);
assert.match(css, /body\s*\{[^}]*overflow:\s*hidden/s);
assert.match(css, /grid-template-areas:\s*"copy create rooms"/);
assert.match(css, /grid-template-areas:\s*"copy create" "rooms rooms"/);
assert.match(css, /grid-template-areas:\s*"copy" "create" "rooms"/);
assert.match(css, /\.landing-grid\s*>\s*\.create-card/);
assert.match(app, /activateItem/);
assert.match(app, /id="target-monster"/);

await withTestServer(async (baseUrl) => {
  const configResponse = await fetch(`${baseUrl}/api/config`);
  assert.equal(configResponse.status, 200);
  const config = await configResponse.json();
  assert.ok(config.expansions.length >= 2, 'config should expose the base set and at least one usable expansion');
  assert.ok(config.expansions.every((item) => item.id === 'Base Game V2' || item.cardCount >= 20), 'small/empty expansions must stay hidden');
  assert.equal(config.expansions[0].id, 'Base Game V2');

  const counts = Object.fromEntries(config.expansions.map(set => [set.id, set.cardCount]));
  assert.deepEqual(counts, {
    'Base Game V2':287, 'Alt Art':64, Anniversary:20, 'Four Souls+ V2':81,
    'Gold Box V2':57, Promos:27, Requiem:245, 'Summer of Isaac':30, 'The Unboxing of Isaac':40
  });
  const all = Object.keys(counts);
  const files = await fs.readdir(new URL('Four_Souls_RU/', root), {recursive:true});
  const images = files.filter(path => path.endsWith('.jpg')).map(path => path.replaceAll('\\','/'));
  const catalog = JSON.parse(await read('data/card-ocr.json')).cards;
  assert.deepEqual(images.sort(), Object.keys(catalog).sort());
  assert.equal(images.length, Object.values(counts).reduce((sum,n) => sum+n, 0));
  const full = await fetch(`${baseUrl}/api/rooms`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({expansions:[...all, 'Requiem', 'Tapeworm', 'Requiem Warp Zone']})
  });
  assert.equal(full.status,201);
  assert.deepEqual((await full.json()).room.expansions,all);

  const roomResponse = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '<Интерфейс>', playerName: 'UI', maxPlayers: 2, expansions: ['Base Game V2', 'missing-set'] })
  });
  assert.equal(roomResponse.status, 201);
  const created = await roomResponse.json();
  assert.deepEqual(created.room.expansions, ['Base Game V2']);
  assert.match(created.room.name, /Интерфейс/);

  const endpoint = `${baseUrl}/api/rooms/${created.room.id}?playerId=${encodeURIComponent(created.playerId)}`;
  assert.equal((await fetch(endpoint)).status,403);
  const restored = await fetch(endpoint,{headers:{Cookie:roomResponse.headers.get('set-cookie').split(';')[0]}});
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).room.id, created.room.id);
  const stream = await fetch(`${baseUrl}/api/rooms/stream`, { signal: AbortSignal.timeout(1500) });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type') || '', /text\/event-stream/);
  stream.body?.cancel();
});

console.log(JSON.stringify({ passed: true, suite: "interface and catalog" }, null, 2));
