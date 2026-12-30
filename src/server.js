import qr from 'qrcode-terminal';
import {loadEnvFile} from 'node:process';
import {createServer} from './app.js';
import {createClient, closeClient} from './client.js';
import {WhatsAppService} from './whatsapp.js';
import {HostedClient} from './hosted.js';

process.umask(0o077);
try { loadEnvFile(new URL('../.env', import.meta.url)); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const port = Number(process.env.PORT || 3100);
const keyHashes = process.env.WA_KEY_HASHES;
const hosted = keyHashes !== undefined;
const host = hosted ? '0.0.0.0' : '127.0.0.1';
const client = hosted ? new HostedClient() : createClient();
const service = new WhatsAppService(client);
let server;
let stopping = false;

async function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  setTimeout(() => process.exit(1), 15000).unref();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await closeClient(client).catch(() => { process.exitCode = 1; });
}

function clearPairingScreen() {
  if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
}

client.on('qr', value => {
  if (hosted) return;
  if (process.stdout.isTTY) {
    clearPairingScreen();
    console.log('WhatsApp → Dispositivos vinculados → Vincular un dispositivo');
    console.log('Escanea este QR en privado. Se actualiza automáticamente.\n');
    qr.generate(value, {small: true}, image => {
      // Los bloques representan módulos blancos incluso en una terminal de tema claro.
      for (const line of image.split('\n')) console.log('\x1b[97;40m' + line + '\x1b[0m');
    });
  } else {
    console.warn('Vinculación pendiente. Ejecuta npm start en una terminal interactiva para ver el QR.');
  }
});
client.on('authenticated', () => {
  clearPairingScreen();
  console.log('Cuenta vinculada. Sincronizando WhatsApp…');
});
client.on('ready', () => console.log(hosted ? 'WhatsApp listo.' :
  'WhatsApp listo en http://127.0.0.1:' + port + '. Mantén esta ventana abierta.'));
client.on('auth_failure', () => console.error('Fallo de autenticación. Reinicia para vincular de nuevo.'));
client.on('disconnected', () => console.warn('WhatsApp desconectado. Revisa la sesión y reinicia si es necesario.'));

try {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('INVALID_PORT');
  server = createServer({apiKey: process.env.API_KEY, keyHashes, service});
  server.on('error', () => {
    console.error('No se pudo iniciar el servidor. Revisa el puerto.');
    void stop(1);
  });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.once(signal, () => void stop(0));
  }
  server.listen(port, host, async () => {
    console.log(hosted ? 'API de WhatsApp iniciada en modo servidor.' : 'API en http://127.0.0.1:' + port);
    try {
      await client.initialize();
      client.pupBrowser?.once('disconnected', () => { service.status = 'disconnected'; });
      if (stopping) await closeClient(client);
    } catch (error) {
      if (!stopping) {
        service.status = 'failed';
        if (hosted) {
          console.error('Error al iniciar la sesión en el servidor.', error.code || error.name);
        } else {
          console.error('No se pudo iniciar WhatsApp Web. Revisa Chrome, CHROME_PATH, la conexión y el perfil.');
          await stop(1);
        }
      }
    }
  });
} catch {
  console.error('Revisa PORT y las claves de acceso. En modo servidor configura WA_KEY_HASHES.');
  process.exitCode = 1;
}
