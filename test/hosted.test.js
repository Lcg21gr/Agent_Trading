import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter, once} from 'node:events';
import {createHash} from 'node:crypto';
import {HostedClient} from '../src/hosted.js';
import {createServer} from '../src/app.js';
import {WhatsAppService} from '../src/whatsapp.js';
import {number, groupId, testKey} from './support/session.js';

const qrKey = 'qr-only-for-test-'.repeat(3);
const hash = value => createHash('sha256').update(value).digest('hex');
const keyHashes = [testKey, qrKey].map(hash).join('.');

async function hosted(t) {
  const ev = new EventEmitter();
  const sent = [];
  const user = {id: number + ':15@s.whatsapp.net', lid: '100012345:10@lid'};
  const group = {id: groupId, announce:true, subject:'Equipo', participants:[{id:'100012345@lid',admin:'admin'}]};
  const socket = {
    ev, user, connect: async () => ev.emit('connection.update', {qr:'QR simulación'}),
    destroy: async () => {},
    groupFetchAllParticipating: async () => ({[groupId]:group}),
    onWhatsApp: async n => [{jid: n+'@s.whatsapp.net', exists: n===number}],
    sendMessage: async (...args) => { sent.push(args); return {key:{id:'prueba'}}; }
  };
  const client = new HostedClient({file:':memory:',factory:()=>socket});
  const service = new WhatsAppService(client);
  const server = createServer({service, keyHashes, apiKey:'unused'});
  await client.initialize();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await client.destroy();
  });
  const request = (route,key,body) => fetch('http://127.0.0.1:'+server.address().port+'/v1/'+route,{
    headers:{'X-API-Key':key,'Content-Type':'application/json'},method:body?'POST':'GET',body:JSON.stringify(body)
  });
  return {request, group, ev, sent};
}

test('el modo servidor exige dos verificadores distintos y válidos', () => {
  for (const value of ['', testKey, hash(testKey)+'.'+hash(testKey)]) {
    assert.throws(()=>createServer({keyHashes:value}));
  }
});

test('solo la clave de vinculación obtiene PNG, se invalida al vincular el dispositivo', async t => {
  const {request,ev,sent} = await hosted(t);
  assert.equal((await request('qr', testKey)).status,401);
  assert.equal((await request('groups', qrKey)).status,401);
  assert.equal((await request('messages',qrKey,{number,message:'prueba'})).status,401);
  assert.equal((await request('status', 'unused')).status,401);
  const response = await request('qr',qrKey);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  ev.emit('connection.update',{isNewLogin:true});
  assert.equal((await request('qr',qrKey)).status,409);
  ev.emit('connection.update',{connection:'open'});
  assert.equal((await request('qr',qrKey)).status,409);
  assert.equal(sent.length,0);
});

test('el transporte sin Chrome resuelve grupos, permisos y números, y bloquea al desconectar', async t => {
  const {request,ev,sent,group} = await hosted(t);
  await request('qr',qrKey);
  ev.emit('connection.update',{connection:'open'});
  const groups = (await (await request('groups',testKey)).json()).groups;
  assert.deepEqual(groups,[{id:groupId,name:'Equipo',readOnly:false}]);
  const send = body => request('messages',testKey,{...body,message:'Hola'});
  assert.equal((await send({groupId})).status,202);
  assert.equal((await send({number})).status,202);
  assert.deepEqual(sent.map(x=>x[0]),[groupId,number+'@s.whatsapp.net']);
  group.participants=[];
  assert.equal((await send({groupId})).status,403);
  assert.equal((await send({groupId:'120363234567891234@g.us'})).status,404);
  ev.emit('connection.update',{connection:'close'});
  assert.equal((await send({number})).status,503);
  assert.equal(sent.length,2);
});
