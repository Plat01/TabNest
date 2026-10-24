// Проверка TabNest в Firefox 158 (snap) через WebDriver BiDi одним соединением.
// Основано на памятке browser-testing-automation: BiDi-сессии Firefox не освобождаются,
// поэтому ВСЯ проверка выполняется в одном websocket-соединении на один запуск Firefox.
//
// Использование:
//   1. Профиль с зеркалом консоли: ~/snap/firefox/common/<dir>/user.js с
//      user_pref("devtools.console.stdout.chrome", true);
//      user_pref("devtools.console.stdout.content", true);
//   2. Запуск: firefox --no-remote --profile <dir> --remote-debugging-port=9223
//   3. node scripts/ff-smoke.mjs <путь к каталогу сборки расширения> [порт]
//   4. События консоли фона читать из stdout процесса Firefox (grep "[p1]" или "TabNest:").
//
// Ограничения BiDi Firefox: навигация на moz-extension:// и about:* запрещена;
// script.* для фона расширения не работает — канал отладки фона только stdout-зеркало.
import net from 'node:net';
import crypto from 'node:crypto';

const EXT_PATH = process.argv[2] ?? '/home/dima/programming/TabNest/build/firefox';
const PORT = process.argv[3] ?? '9223';

class WsClient {
  constructor(url) {
    const u = new URL(url);
    this.host = u.hostname;
    this.port = u.port || 80;
    this.path = u.pathname + u.search;
    this.handlers = new Map();
    this.buffer = Buffer.alloc(0);
  }
  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(fn);
  }
  async open() {
    await new Promise((res, rej) => {
      this.socket = net.connect(this.port, this.host, res);
      this.socket.on('error', rej);
    });
    const key = crypto.randomBytes(16).toString('base64');
    this.socket.write(
      `GET ${this.path} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\n` +
      `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\n` +
      `Sec-WebSocket-Version: 13\r\n\r\n`);
    await new Promise((res, rej) => {
      const onData = (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const idx = this.buffer.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = this.buffer.slice(0, idx).toString();
        if (!/HTTP\/1\.1 101/.test(head)) { rej(new Error('handshake fail: ' + head.split('\r\n')[0])); return; }
        this.buffer = this.buffer.slice(idx + 4);
        this.socket.off('data', onData);
        this.socket.on('data', (c) => this._onData(c));
        res();
      };
      this.socket.on('data', onData);
    });
  }
  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      if (this.buffer.length < 2) return;
      const opcode = this.buffer[0] & 0x0f;
      let len = this.buffer[1] & 0x7f;
      let offset = 2;
      if (len === 126) { if (this.buffer.length < 4) return; len = this.buffer.readUInt16BE(2); offset = 4; }
      else if (len === 127) { if (this.buffer.length < 10) return; len = Number(this.buffer.readBigUInt64BE(2)); offset = 10; }
      if (this.buffer.length < offset + len) return;
      const payload = this.buffer.slice(offset, offset + len);
      this.buffer = this.buffer.slice(offset + len);
      if (opcode === 1) for (const f of this.handlers.get('message') ?? []) f({ data: payload.toString('utf8') });
      else if (opcode === 8) { try { this.socket.end(); } catch { /* уже закрыт */ } }
    }
  }
  send(text) {
    const payload = Buffer.from(text, 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
    else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  close() { try { this.socket.end(); } catch { /* уже закрыт */ } }
}

const ws = new WsClient(`ws://127.0.0.1:${PORT}/session`);
await ws.open();
let nextId = 1;
const pending = new Map();
ws.on('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(`${m.error}: ${m.message}`)) : resolve(m.result);
  }
});
const cmd = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await cmd('session.new', { capabilities: {} });
  const inst = await cmd('webExtension.install', { extensionData: { type: 'path', path: EXT_PATH } });
  console.log('установлено:', inst.extension);
  await sleep(2500);

  // Генерация событий: окно с двумя вкладками, закрытие вкладки, закрытие окна.
  // События фона (tabs.*, windows.*) наблюдаются в stdout Firefox.
  const win = await cmd('browsingContext.create', { type: 'window' });
  await sleep(800);
  const tab2 = await cmd('browsingContext.create', { type: 'tab', context: win.context, url: 'https://example.com/ff-smoke-b' });
  await cmd('browsingContext.create', { type: 'tab', context: win.context, url: 'https://example.com/ff-smoke-c' });
  await sleep(1500);
  await cmd('browsingContext.close', { context: tab2.context });
  await sleep(1200);
  await cmd('browsingContext.close', { context: win.context });
  await sleep(1500);
  console.log('события сгенерированы; смотрите stdout Firefox (grep "\\[p1\\]" для прототипа П-1)');
} finally {
  ws.close();
}
