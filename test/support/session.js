import {createHash} from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import {createServer} from '../../src/app.js';
import {WhatsAppService} from '../../src/whatsapp.js';

export const groupId = '120363123456789012@g.us';
export const number = '573001234567';
export const testQrKey = 'qr-test-only-'.repeat(4);
export const testKey = 'test-only-'.repeat(4);

export async function session({ready = true, timeout = 1000, readyTimeout} = {}) {
  const ownId = '573001111111@c.us';
  const chats = [
    {isGroup: true, id: {_serialized: groupId}, name: 'Equipo', participants: [{id: ownId}]},
    {isGroup: true, id: {$1: '573001111111-1600000000@g.us'}, name: 'Equipo', isReadOnly: true},
    {isGroup: false, id: {_serialized: number + '@c.us'}, name: 'Privado'}
  ];
  const sent = [];
  const client = Object.assign(new EventEmitter(), {
    info: {wid: {_serialized: ownId}},
    getChats: async () => chats,
    getChatById: async id => chats.find(c => (c.id._serialized ?? c.id.$1) === id),
    getNumberId: async n => n === number ? {$1: number + '@c.us'} : null,
    sendMessage: async (...args) => {
      sent.push(args);
      return {id: {id: 'TEST-' + sent.length}, ack: 1};
    }
  });
  const service = new WhatsAppService(client, timeout, readyTimeout);
  if (ready) client.emit('ready');
  const keyHashes = [testKey, testQrKey].map(key => createHash('sha256').update(key).digest('hex')).join('.');
  const server = createServer({keyHashes, service});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  return {client, chats, sent, baseUrl, server, service};
}
