import {EventEmitter} from 'node:events';
import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import makeWASocket, {DisconnectReason, jidNormalizedUser, initAuthCreds, useSqliteAuthState} from '@whiskeysockets/baileys';
import pino from 'pino';
import {ApiError} from './errors.js';

// La lista se obtiene de los grupos a los que pertenece la sesión. No se exponen
// teléfonos, participantes, enlaces de invitación ni el historial de mensajes.
export function visibleGroup(group, me) {
  const ownIds = new Set([me?.id, me?.lid].filter(Boolean).map(jidNormalizedUser));
  const admin = group.participants?.some(p =>
    (p.admin === 'admin' || p.admin === 'superadmin' || p.isAdmin || p.isSuperAdmin) &&
    [p.id, p.lid, p.phoneNumber].some(id => id && ownIds.has(jidNormalizedUser(id))));
  return {
    id: group.id, name: group.subject, isGroup: true,
    isReadOnly: Boolean(group.suspended || (group.announce && !admin))
  };
}

export class HostedClient extends EventEmitter {
  #auth;
  #socket;
  #opening;
  #closed = false;
  #factory;
  #file;

  constructor({file, factory = makeWASocket} = {}) {
    super();
    this.#factory = factory;
    this.#file = file;
  }

  get reconnecting() {
    return this.#socket?.status === 'connecting' || this.#socket?.status === 'reconnecting';
  }

  async initialize() {
    if (!this.#file) {
      const dir = join(homedir(), '.whatsapp-api');
      if (/\/(public_html|hbuilds)(\/|$)/.test(dir)) throw new Error('UNSAFE_SESSION_DIRECTORY');
      mkdirSync(dir, {recursive: true, mode: 0o700});
      this.#file = join(dir, 'session.sqlite');
    }
    this.#auth = await useSqliteAuthState({driver: 'node:sqlite', dbPath: this.#file});
    if (this.#closed) return this.#auth.close();
    if (this.#auth.state.creds.me?.id) this.#connect();
    else this.emit('pairing_required');
  }

  #connect() {
    if (this.#closed || this.#opening || !this.#auth) return;
    const socket = this.#factory({
      auth: this.#auth.state, autoConnect: false, logger: pino({level: 'silent'}),
      markOnlineOnConnect: false, syncFullHistory: false, shouldSyncHistoryMessage: () => false,
      defaultQueryTimeoutMs: 20000, connectTimeoutMs: 15000, qrTimeout: 30000
    });
    this.#socket = socket;
    socket.ev.on('creds.update', () => {
      if (socket !== this.#socket) return;
      this.#auth.saveCreds().catch(() => {
        this.emit('auth_failure');
        void socket.disconnect();
      });
    });
    socket.ev.on('connection.update', update => {
      if (socket !== this.#socket || this.#closed) return;
      if (update.qr) this.emit('qr', update.qr);
      if (update.isNewLogin) this.emit('authenticated');
      if (update.connection === 'open') this.emit('ready');
      if (update.connection === 'close') {
        const code = update.lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          // El teléfono revocó este dispositivo. Solo entonces se descarta su sesión.
          this.#socket = undefined;
          this.emit('auth_failure');
          this.#opening = this.#reset(socket).catch(() => this.emit('auth_failure'));
        } else this.emit(code === DisconnectReason.restartRequired ? 'authenticated' : 'disconnected');
      }
    });
    // El propio socket reanuda sesiones conectadas, incluido el reinicio al escanear.
    socket.connect().catch(() => {
      if (socket === this.#socket && !this.#closed) this.emit('disconnected');
    });
  }

  async #reset(socket) {
    await socket.destroy();
    if (this.#closed) return;
    await this.#auth.state.keys.clear();
    this.#auth.state.creds = initAuthCreds();
    await this.#auth.saveCreds();
    this.#opening = undefined;
    this.emit('pairing_required');
  }

  requestPairing() {
    if (!this.#auth || this.#auth.state.creds.me?.id || this.#opening) return;
    if (!this.#socket) this.#connect();
    else if (this.#socket.status === 'closed') {
      this.#socket.connect().catch(() => this.emit('disconnected'));
    }
  }

  async getChats() {
    const groups = await this.#socket.groupFetchAllParticipating();
    return Object.values(groups).map(group => visibleGroup(group, this.#socket.user));
  }

  async getChatById(id) {
    // Buscar en los grupos propios evita consultar por ID grupos ajenos.
    return (await this.getChats()).find(group => group.id === id);
  }

  async getNumberId(number) {
    const results = await this.#socket.onWhatsApp(number);
    if (!results) throw new ApiError('WHATSAPP_UNAVAILABLE', 502);
    return results.find(result => result.exists)?.jid ?? null;
  }

  async sendMessage(destination, message) {
    const sent = await this.#socket.sendMessage(destination, {text: message, linkPreview: null});
    return {id: {id: sent?.key?.id}};
  }

  async destroy() {
    this.#closed = true;
    await this.#opening;
    await this.#socket?.destroy();
    this.#auth?.close();
  }
}
