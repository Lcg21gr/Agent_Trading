import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {session, testKey, testQrKey, groupId, number} from './support/session.js';

// El simulador solo escucha en un puerto efímero. No carga .env ni WhatsApp Web.
const {server, baseUrl, sent} = await session();
try {
  for (const sendTo of ['', 'number', 'groupId']) {
    const variables = {baseUrl, apiKey: testKey, qrKey: testQrKey, groupId, number, sendTo,
      message: 'Texto "simulado"\ncon dos líneas', idempotencyKey: 'test-key-' + sendTo};
    const run = spawn('postman', [
      'collection', 'run', process.argv[2] || 'postman/collections/WhatsApp API', '--no-report-events',
      ...Object.entries(variables).flatMap(([key, value]) => ['--env-var', key + '=' + value])
    ], {stdio:'inherit'});
    const [code] = await once(run, 'exit');
    assert.equal(code, 0);
    assert.equal(sent.length, sendTo ? 1 : 0);
    if (sendTo) {
      const [destination, message] = sent.pop();
      assert.equal(destination, sendTo === 'number' ? number + '@c.us' : groupId);
      assert.equal(message, variables.message);
    }
  }
} finally {
  server.close();
}
