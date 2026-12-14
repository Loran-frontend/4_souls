import assert from 'node:assert/strict';
import { withTestServer } from './harness.mjs';

await withTestServer(async base => {
  const post = (path, body, cookie = '') => fetch(base + '/api/rooms' + path, {
    method:'POST', headers:{Cookie:cookie,'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const create = await post('', {maxPlayers:3});
  const cookie = create.headers.get('set-cookie').split(';')[0];
  const {room,playerId} = await create.json();
  const path = '/' + room.id;
  const join = await post(path+'/join',{playerName:'Guest'});
  const guest = await join.json();
  const start = () => post(path+'/action',{playerId,type:'start',revision:0},cookie);
  assert.equal((await post(path+'/action',{playerId,type:'start',revision:0},join.headers.get('set-cookie').split(';')[0])).status,403);
  const responses = await Promise.all([start(),start()]);
  assert.deepEqual(responses.map(r => r.status).sort(),[200,409]);
  const state = (await responses.find(r => r.ok).json()).room;
  assert.equal(state.players.find(p => p.id === guest.playerId).hand,undefined);
  assert.equal((await fetch(base+'/api/rooms'+path+'/events?playerId='+guest.playerId,{headers:{Cookie:cookie}})).status,403);
  let rev=state.revision;
  let current=state;
  while(current.game.choice) {
    const id=current.game.priorityPlayerId;
    const secret=id===playerId ? cookie : join.headers.get('set-cookie').split(';')[0];
    const result=await post(path+'/action',{playerId:id,revision:rev,type:'choose',payload:{index:0}},secret);
    assert.equal(result.status,200);
    current=(await result.json()).room;
    rev=current.revision;
  }
  const activate = revision => post(path+'/action',{playerId,type:'activateCharacter',revision},cookie);
  assert.equal((await activate(rev)).status,200);
  assert.equal((await activate(rev+1)).status,400);
});
