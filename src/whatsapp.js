import {ApiError, requireValue} from './errors.js';
import {groupIdPattern} from './validation.js';
import QRCode from 'qrcode';
import {setTimeout as delay} from 'node:timers/promises';

// Según la versión de WhatsApp Web, el identificador puede llegar como $1.
function serialized(id) {
  return typeof id === 'string' ? id : id?._serialized ?? id?.$1;
}

function groupDetails(chat, ownId) {
  const id = serialized(chat?.id);
  if (!chat?.isGroup || !groupIdPattern.test(id) || chat.groupMetadata?.isMember === false) return null;
  // isReadOnly refleja el modo "solo administradores", incluso para el administrador.
  const admin = ownId && chat.participants?.some(member =>
    serialized(member.id) === ownId && (member.isAdmin || member.isSuperAdmin));
  return {id, name: chat.name || '', readOnly: Boolean(chat.isReadOnly && !admin)};
}

async function callWithTimeout(run, timeout, sending = false) {
  let timer;
  const code = sending ? 'SEND_UNCERTAIN' : 'WHATSAPP_TIMEOUT';
  try {
    return await Promise.race([
      run(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ApiError(code, 504)), timeout);
      })
    ]);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(sending ? 'SEND_UNCERTAIN' : 'WHATSAPP_UNAVAILABLE', 502);
  } finally {
    clearTimeout(timer);
  }
}

export class WhatsAppService {
  #status = 'starting';
  #waiters = new Set();
  #qr;

  constructor(client, timeout = 30000, readyTimeout = 15000) {
    this.client = client;
    this.timeout = timeout;
    this.readyTimeout = readyTimeout;
    client.on('pairing_required', () => { this.status = 'qr_required'; });
    client.on('qr', value => {
      this.status = 'qr_required';
      this.#qr = {value, expires: Date.now() + 30000};
    });
    for (const event of ['authenticated', 'ready', 'auth_failure', 'disconnected']) {
      client.on(event, () => {
        this.#qr = undefined;
        this.status = event;
      });
    }
  }

  get status() {
    return this.#status;
  }

  set status(value) {
    this.#status = value;
    // Una conexión puede pasar por authenticated y disconnected antes de abrirse.
    if (['ready', 'qr_required', 'auth_failure', 'failed'].includes(value)) {
      for (const finish of this.#waiters) finish();
    }
  }

  async #waitForReady(signal) {
    const restoring = this.status === 'starting' ||
      (['authenticated', 'disconnected'].includes(this.status) && this.client.reconnecting);
    if (restoring && !signal?.aborted) {
      await new Promise((resolve, reject) => {
        const finish = () => {
          clearTimeout(timer);
          this.#waiters.delete(finish);
          signal?.removeEventListener('abort', finish);
          if (this.status === 'ready' && !signal?.aborted) resolve();
          else reject(new ApiError('WHATSAPP_NOT_READY', 503));
        };
        const timer = setTimeout(finish, this.readyTimeout);
        this.#waiters.add(finish);
        signal?.addEventListener('abort', finish, {once: true});
      });
    }
    this.assertReady(signal);
  }

  async pairingImage() {
    const until = Date.now() + 12000;
    while (Date.now() < until) {
      requireValue(!['authenticated', 'ready'].includes(this.status), 'ALREADY_LINKED', 409);
      const current = this.#qr;
      if (current && current.expires > Date.now() + 3000) {
        const png = await QRCode.toBuffer(current.value, {type: 'png', width: 480, margin: 4});
        if (this.#qr === current) return png;
      }
      this.client.requestPairing?.();
      await delay(200);
    }
    throw new ApiError('QR_NOT_AVAILABLE', 503);
  }

  assertReady(signal) {
    requireValue(!signal?.aborted && this.status === 'ready', 'WHATSAPP_NOT_READY', 503);
  }

  async groups(signal) {
    await this.#waitForReady(signal);
    const chats = await callWithTimeout(() => this.client.getChats(), this.timeout);
    const ownId = serialized(this.client.info?.wid);
    return {groups: chats.map(chat => groupDetails(chat, ownId)).filter(Boolean)};
  }

  async send({number, groupId, message}, signal) {
    await this.#waitForReady(signal);
    const lookup = run => callWithTimeout(run, this.timeout);
    let destination;
    if (groupId) {
      const chat = await lookup(() => this.client.getChatById(groupId));
      const group = groupDetails(chat, serialized(this.client.info?.wid));
      requireValue(group?.id === groupId, 'GROUP_NOT_FOUND', 404);
      requireValue(!group.readOnly, 'GROUP_READ_ONLY', 403);
      destination = group.id;
    } else {
      const id = await lookup(() => this.client.getNumberId(number));
      requireValue(id, 'NUMBER_NOT_REGISTERED', 404);
      destination = serialized(id);
      requireValue(/^[0-9]+@(c\.us|lid|s\.whatsapp\.net)$/.test(destination), 'WHATSAPP_INVALID_ID', 502);
    }
    this.assertReady(signal);
    const sent = await callWithTimeout(() => this.client.sendMessage(destination, message, {
      sendSeen: false, linkPreview: false, waitUntilMsgSent: true
    }), this.timeout, true);
    requireValue(typeof sent?.id?.id === 'string' && sent.id.id && sent.ack !== -1, 'SEND_UNCERTAIN', 502);
    return {status: 'accepted', messageId: sent.id.id};
  }
}
