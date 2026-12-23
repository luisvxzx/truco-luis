import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createTables } from './tables.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

const FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/engine.js', { file: 'engine.js', type: 'text/javascript; charset=utf-8' }],
  ['/decks.js', { file: 'decks.js', type: 'text/javascript; charset=utf-8' }],
  ['/match.js', { file: 'match.js', type: 'text/javascript; charset=utf-8' }],
  ['/room.js', { file: 'room.js', type: 'text/javascript; charset=utf-8' }],
  ['/sounds.js', { file: 'sounds.js', type: 'text/javascript; charset=utf-8' }],
  ['/sons/carta.mp3', { file: 'sons/carta.mp3', type: 'audio/mpeg' }],
  ['/sons/manilha.mp3', { file: 'sons/manilha.mp3', type: 'audio/mpeg' }],
]);

export function start(options = {}) {
  const port = options.port ?? 0;
  const host = options.host ?? '0.0.0.0';
  const beatMs = options.beatMs ?? 4000;
  const tables = createTables(options.tables);
  const cache = new Map();

  async function body(name) {
    if (!cache.has(name)) cache.set(name, await readFile(path.join(PUBLIC_DIR, name)));
    return cache.get(name);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end('{"ok":true}');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    const spec = FILES.get(url.pathname);
    if (!spec) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'Not found');
      return;
    }
    try {
      const data = await body(spec.file);
      res.writeHead(200, {
        'content-type': spec.type,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : 'Erro');
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 });

  wss.on('connection', (ws) => {
    ws.missed = 0;
    ws.on('error', () => { /* o 'close' vem em seguida */ });
    const conn = {
      send(obj) { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); },
      close(code, reason) { ws.close(code, reason); },
    };
    ws.conn = conn;
    const recent = [];

    ws.on('message', (raw) => {
      ws.missed = 0;
      const now = Date.now();
      while (recent.length && now - recent[0] > 1000) recent.shift();
      if (recent.length >= 40) return;
      recent.push(now);

      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.op === 'join') tables.join(conn, msg);
      else if (msg.op === 'act') tables.act(conn, msg);
      else if (msg.op === 'ping') conn.send({ op: 'pong' });
      else if (msg.op === 'bye') {
        tables.drop(conn);
        ws.close(1000, 'bye');
      } else if (msg.op === 'leave') {
        tables.leave(conn);
        ws.close(1000, 'leave');
      }
    });

    ws.on('close', () => tables.drop(conn));
  });

  // A borda do Render segura a conexão por dezenas de segundos depois que o aparelho sumiu e
  // responde sozinha ao ping do WebSocket. Por isso a pergunta é uma mensagem do jogo, que só a
  // página responde. Partindo do servidor, funciona também com a aba em segundo plano.
  const pingTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.missed >= 3) {
        tables.drop(ws.conn, true);
        ws.terminate();
      } else {
        ws.missed += 1;
        ws.conn.send({ op: 'ping' });
      }
    }
  }, beatMs);

  function close() {
    clearInterval(pingTimer);
    tables.close();
    for (const client of wss.clients) {
      try { client.close(1000); } catch { /* ignore */ }
    }
    return new Promise((resolve, reject) => {
      wss.close(() => server.close((err) => (err ? reject(err) : resolve())));
    });
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : port,
        close,
      });
    });
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT || 8080);
  start({ port }).then(({ port: bound }) => {
    console.log(`Truco em http://127.0.0.1:${bound}`);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
