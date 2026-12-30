import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import whatsapp from 'whatsapp-web.js';

const chromeMac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function createClient(dataPath = fileURLToPath(new URL('../.wwebjs_auth', import.meta.url))) {
  const executablePath = process.env.CHROME_PATH || (existsSync(chromeMac) ? chromeMac : undefined);
  return new whatsapp.Client({
    authStrategy: new whatsapp.LocalAuth({dataPath}),
    webVersionCache: {type: 'none'},
    puppeteer: {
      headless: true, executablePath,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false
    }
  });
}

export async function closeClient(client) {
  await client.destroy();
  // Puppeteer 26 usa connected en lugar del método que comprueba whatsapp-web.js.
  if (client.pupBrowser?.connected) await client.pupBrowser.close();
}
