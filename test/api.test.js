import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import {createServer} from '../src/app.js';
import {groupId, number, session, testKey} from './support/session.js';

async function start(t, options) {
  const fixture = await session(options);
  t.after(() => new Promise(resolve => fixture.server.close(resolve)));
  const request = async (path, body, headers = {}) => {
    const response = await fetch(fixture.baseUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {'X-API-Key': testKey, 'Content-Type': 'application/json', ...headers},
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return {status: response.status, body: await response.json(), headers: response.headers};
  };
  const send = (body, headers) => request('/v1/messages', body, headers);
  return {...fixture, request, send};
}

const message = 'Hola, equipo 👋\nSegunda línea';
const group = {groupId, message};
const key = {'Idempotency-Key': 'send-test-001'};

test('el primer envío espera el arranque y conserva la idempotencia mientras se conecta', async t => {
  const {client, send, request, server, sent} = await start(t, {ready:false});
  const received = once(server, 'request');
  const first = send(group, key);
  await received;
  const second = send(group, key);
  assert.deepEqual((await request('/v1/status')).body, {status:'starting'});
  assert.equal((await send({...group, message:'Otro'}, key)).status, 409);
  assert.equal(sent.length, 0);
  client.emit('ready');
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(r => r.status), [202, 202]);
  assert.deepEqual(results[0].body, results[1].body);
  assert.equal(sent.length, 1);
});

test('al vencer la espera se descarta el envío y se libera su clave', async t => {
  const {client, send, sent} = await start(t, {ready:false, readyTimeout:30});
  const result = await send(group, key);
  assert.equal(result.status, 503);
  assert.equal(result.body.error, 'WHATSAPP_NOT_READY');
  client.emit('ready');
  await delay(10);
  assert.equal(sent.length, 0);
  assert.equal((await send(group, key)).status, 202);
  assert.equal(sent.length, 1);
});

test('una petición cancelada o una sesión que requiere QR no generan envíos tardíos', async t => {
  const {client, service, sent} = await start(t, {ready:false});
  const controller = new AbortController();
  const cancelled = service.send(group, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, {code:'WHATSAPP_NOT_READY'});
  const pending = service.send({number, message});
  client.emit('pairing_required');
  await assert.rejects(pending, {code:'WHATSAPP_NOT_READY'});
  client.emit('ready');
  assert.equal(sent.length, 0);
});

test('requiere una clave fuerte al arrancar y autentica todas las rutas antes de actuar', async t => {
  for (const apiKey of [undefined, '', 'débil']) assert.throws(() => createServer({apiKey}), /INVALID_API_KEY_CONFIG/);
  const {request, send, sent, baseUrl} = await start(t);
  assert.equal((await fetch(baseUrl + '/v1/status')).status, 401);
  assert.equal((await request('/v1/groups', undefined, {'X-API-Key': 'incorrecta'})).status, 401);
  assert.equal((await send(group, {'X-API-Key': 'incorrecta'})).status, 401);
  assert.equal((await request('/v1/status?apiKey=abc')).status, 404);
  assert.equal(sent.length, 0);
});

test('el QR nunca se expone por HTTP y una sesión desconectada impide envíos', async t => {
  const {client, request, send, sent} = await start(t, {ready: false});
  for (const event of ['qr', 'authenticated', 'ready', 'disconnected', 'auth_failure']) {
    client.emit(event, 'privado');
    assert.deepEqual((await request('/v1/status')).body, {status: event === 'qr' ? 'qr_required' : event});
    if (event !== 'ready') {
      assert.equal((await request('/v1/groups')).status, 503);
      assert.equal((await send(group)).status, 503);
    }
  }
  assert.equal(sent.length, 0);
});

test('lista solo grupos, distingue nombres duplicados y protege los datos de participantes', async t => {
  const {request} = await start(t);
  const {status, body} = await request('/v1/groups');
  assert.equal(status, 200);
  assert.deepEqual(body.groups, [
    {id: groupId, name: 'Equipo', readOnly: false},
    {id: '573001111111-1600000000@g.us', name: 'Equipo', readOnly: true}
  ]);
});

test('envía al ID exacto o al número registrado con y sin +, sin marcar chats como leídos', async t => {
  const {send, sent} = await start(t);
  const result = await send(group);
  assert.equal(result.status, 202);
  assert.deepEqual(result.body, {status: 'accepted', messageId: 'TEST-1'});
  for (const n of ['+' + number, number]) assert.equal((await send({number: n, message})).status, 202);
  assert.deepEqual(sent.map(call => call[0]), [groupId, number + '@c.us', number + '@c.us']);
  for (const [, content, options] of sent) {
    assert.equal(content, message);
    assert.deepEqual(options, {sendSeen: false, linkPreview: false, waitUntilMsgSent: true});
  }
});

test('bloquea destinos ausentes y grupos restringidos, permite administradores', async t => {
  const {send, sent, chats, client} = await start(t);
  assert.equal((await send({groupId: '120363999999999999@g.us', message})).status, 404);
  assert.equal((await send({number: '573009999999', message})).status, 404);
  const restricted = {groupId: chats[1].id.$1, message};
  assert.equal((await send(restricted)).status, 403);
  assert.equal(sent.length, 0);
  chats[1].participants = [{id: client.info.wid, isAdmin: true}];
  assert.equal((await send(restricted)).status, 202);
  assert.equal(sent.length, 1);
});

test('rechaza JSON, tamaño, tipo, campos y destinos ambiguos antes del envío', async t => {
  const {send, sent} = await start(t);
  for (const invalid of [null, '{', [], {}, {message}, {number, groupId, message},
    {number: 573001234567, message}, {number: '300-123-4567', message},
    {number: '12345@g.us', message}, {groupId: 'Equipo', message},
    {groupId: '123456@c.us', message}, {...group, extra: true}, {groupId, message: ' \n '},
    {groupId, message: 'a'.repeat(4097)}, {groupId, message: 42}]) {
    assert.equal((await send(invalid)).status, 400);
  }
  assert.equal((await send(group, {'Content-Type': 'text/plain'})).status, 415);
  assert.equal((await send(group, {'Idempotency-Key': 'x'})).status, 400);
  assert.equal((await send('a'.repeat(40000))).status, 413);
  assert.equal(sent.length, 0);
});

test('una clave evita duplicados concurrentes y detecta cambios de contenido', async t => {
  const {send, sent, client} = await start(t);
  const original = client.sendMessage;
  client.sendMessage = async (...args) => { await delay(25); return original(...args); };
  const [a, b] = await Promise.all([send(group, key), send(group, key)]);
  assert.equal(a.status, 202);
  assert.deepEqual(a.body, b.body);
  assert.equal((await send({...group, message: 'Otro'}, key)).status, 409);
  assert.equal(sent.length, 1);
});

test('si falla la búsqueda no hay envío tardío y se puede volver a consultar', async t => {
  const {send, sent, client} = await start(t, {timeout: 15});
  const original = client.getChatById;
  client.getChatById = async id => { await delay(60); return original(id); };
  assert.equal((await send(group, key)).body.error, 'WHATSAPP_TIMEOUT');
  await delay(70);
  assert.equal(sent.length, 0);
  client.getChatById = original;
  assert.equal((await send(group, key)).status, 202);
});

test('un envío incierto no se repite ni filtra errores internos', async t => {
  const {send, client} = await start(t, {timeout: 15});
  let calls = 0;
  client.sendMessage = async () => { calls++; throw new Error('detalle privado'); };
  for (let i = 0; i < 2; i++) {
    const result = await send(group, key);
    assert.equal(result.status, 502);
    assert.deepEqual(result.body, {error: 'SEND_UNCERTAIN'});
  }
  assert.equal(calls, 1);
  client.sendMessage = async () => { calls++; return delay(60); };
  const other = {'Idempotency-Key': 'send-test-002'};
  assert.equal((await send(group, other)).status, 504);
  assert.equal((await send(group, other)).status, 504);
  assert.equal(calls, 2);
});

test('limita las solicitudes autenticadas y comunica cuándo reintentar', async t => {
  const {request} = await start(t);
  for (let i = 0; i < 30; i++) assert.equal((await request('/v1/status')).status, 200);
  const response = await request('/v1/status');
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
});

test('la consulta de grupos desde la terminal devuelve los IDs sin revelar la clave', async t => {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {server} = await start(t);
  const {stdout} = await promisify(execFile)(process.execPath, ['src/groups.js'], {
    env: {API_KEY: testKey, PORT: String(server.address().port)}
  });
  assert.ok(stdout.includes(groupId));
  assert.ok(stdout.includes('Equipo'));
  assert.ok(!stdout.includes(testKey));
});
