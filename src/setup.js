import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';

try {
  writeFileSync(new URL('../.env', import.meta.url),
    'API_KEY=' + randomBytes(32).toString('hex') + '\nPORT=3100\n',
    {flag: 'wx', mode: 0o600});
  console.log('Se creó .env con una clave privada. Usa API_KEY en la cabecera X-API-Key.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Ya existe .env. Se conserva la configuración.');
}
