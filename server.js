import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const ROOM_RE = /^truco-\d{4}$/;
const PEER_RE = /^[a-f0-9]{16}$/;
const MAX_PEERS = 8;
const MAX_ROOMS = 5000;
const MAX_DATA = 24_000;
const IDLE_MS = 6 * 60 * 60 * 1000;

const FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/engine.js', { file: 'engine.js', type: 'text/javascript; charset=utf-8' }],
  ['/room.js', { file: 'room.js', type: 'text/javascript; charset=utf-8' }],
]);

function cleanPresence(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.r !== 'h' && value.r !== 'g') return null;
  const out = { r: value.r };
  if (typeof value.n === 'string') {
    out.n = value.n.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 14);
  }
  if (typeof value.cid === 'string' && /^[a-z0-9]{4,20}$/i.test(value.cid)) out.cid = value.cid;
  return out;
}

// O id de conexão e o cid dão direito à cadeira (e às cartas) de quem os apresenta.
// Por isso cada um só vê o próprio id; os outros aparecem com um id público,
// e só o anfitrião recebe o cid dos convidados.
function snapshot(room, viewer) {
  const isHost = viewer.id === room.hostId;
  const peers = [];
  for (const peer of room.peers.values()) {
    const mine = peer === viewer;
    let presence = peer.presence;
    if (presence && !mine && !isHost) {
      const { cid, ...rest } = presence;
      presence = rest;
    }
    peers.push({ peer: mine ? peer.id : peer.pub, presence });
  }
  return peers;
}

// Só existe um anfitrião por mesa: o primeiro a se apresentar.
function setPresence(room, peer, value) {
  const presence = cleanPresence(value);
  if (!presence) return false;
  if (presence.r === 'h') {
    if (room.hostId && room.hostId !== peer.id) return false;
    room.hostId = peer.id;
  } else if (room.hostId === peer.id) {
    room.hostId = null;
  }
  peer.presence = presence;
  return true;
}

export function start(options = {}) {
  const port = options.port ?? 0;
  const host = options.host ?? '0.0.0.0';
  const graceMs = options.graceMs ?? 15_000;
  const emptyMs = options.emptyMs ?? 30_000;
  const rooms = new Map();
  const cache = new Map();
  let stopping = false;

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

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

  function safeSend(ws, obj) {
    if (!ws || ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(obj)); } catch { /* socket já fechou */ }
  }

  function broadcastPeers(room) {
    for (const peer of room.peers.values()) safeSend(peer.ws, { op: 'peers', peers: snapshot(room, peer) });
  }

  function dropRoomLater(room) {
    clearTimeout(room.emptyTimer);
    if (room.peers.size > 0) return;
    room.emptyTimer = setTimeout(() => {
      if (room.peers.size === 0) rooms.delete(room.id);
    }, emptyMs);
  }

  function removePeer(room, peer) {
    if (room.peers.get(peer.id) !== peer) return;
    clearTimeout(peer.grace);
    peer.grace = null;
    peer.ws = null;
    room.peers.delete(peer.id);
    if (room.peers.size === 0) dropRoomLater(room);
    else broadcastPeers(room);
  }

  function liveCount(room) {
    let n = 0;
    for (const peer of room.peers.values()) {
      if (peer.ws && peer.ws.readyState === 1) n += 1;
    }
    return n;
  }

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    const recent = [];

    ws.on('message', (raw) => {
      const now = Date.now();
      while (recent.length && now - recent[0] > 1000) recent.shift();
      if (recent.length >= 40) return;
      recent.push(now);

      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      const room = ws.room;
      const peer = ws.peer;

      if (msg.op === 'join') {
        if (peer) return;
        const roomName = msg.room;
        const peerId = msg.peer;
        if (typeof roomName !== 'string' || !ROOM_RE.test(roomName) || typeof peerId !== 'string' || !PEER_RE.test(peerId)) {
          safeSend(ws, { op: 'err', code: 'bad_join', message: 'mesa inválida' });
          ws.close(4001, 'bad join');
          return;
        }
        let next = rooms.get(roomName);
        if (msg.create === true && next && next.hostId !== peerId && (next.hostId || next.peers.size > 0)) {
          safeSend(ws, { op: 'err', code: 'taken', message: 'código em uso' });
          ws.close(4001, 'taken');
          return;
        }
        if (!next) {
          if (rooms.size >= MAX_ROOMS) {
            safeSend(ws, { op: 'err', code: 'busy', message: 'muitas mesas' });
            ws.close(4001, 'busy');
            return;
          }
          next = { id: roomName, peers: new Map(), hostId: null, emptyTimer: null, lastActive: now };
          rooms.set(roomName, next);
        }
        clearTimeout(next.emptyTimer);
        if (msg.create === true) next.hostId = peerId;
        let slot = next.peers.get(peerId);
        if (!slot && liveCount(next) >= MAX_PEERS) {
          safeSend(ws, { op: 'err', code: 'full', message: 'mesa cheia' });
          ws.close(4001, 'full');
          return;
        }
        if (slot && slot.ws && slot.ws !== ws && slot.ws.readyState === 1) {
          slot.ws.close(4000, 'replaced');
        }
        if (!slot) {
          slot = { id: peerId, pub: randomBytes(8).toString('hex'), ws: null, presence: null, grace: null };
          next.peers.set(peerId, slot);
        }
        clearTimeout(slot.grace);
        slot.grace = null;
        slot.ws = ws;
        setPresence(next, slot, msg.presence);
        ws.room = next;
        ws.peer = slot;
        next.lastActive = now;
        safeSend(ws, { op: 'hello', peer: peerId, peers: snapshot(next, slot) });
        broadcastPeers(next);
        return;
      }

      if (!room || !peer || peer.ws !== ws) return;
      room.lastActive = now;

      if (msg.op === 'presence') {
        if (setPresence(room, peer, msg.presence)) broadcastPeers(room);
        safeSend(ws, { op: 'presence_ok', req: msg.req ?? null });
        return;
      }

      if (msg.op === 'emit') {
        if (msg.event !== 'act' && msg.event !== 'st') return;
        if (!msg.data || typeof msg.data !== 'object' || Array.isArray(msg.data)) return;
        let encoded;
        try { encoded = JSON.stringify(msg.data); } catch { return; }
        if (encoded.length > MAX_DATA) return;
        // Jogadas vão só para o anfitrião; cada visão da partida, só para o seu dono.
        let target = null;
        let data = msg.data;
        if (msg.event === 'act') {
          target = room.peers.get(room.hostId);
        } else if (peer.id === room.hostId) {
          for (const other of room.peers.values()) if (other.pub === data.gp) target = other;
          if (target) data = { ...data, gp: target.id };
        }
        if (target && target !== peer) safeSend(target.ws, { op: 'msg', event: msg.event, from: peer.pub, data });
        return;
      }

      if (msg.op === 'leave') {
        removePeer(room, peer);
        ws.close(1000, 'leave');
      }
    });

    ws.on('close', () => {
      if (stopping) return;
      const room = ws.room;
      const peer = ws.peer;
      if (!room || !peer || peer.ws !== ws) return;
      peer.ws = null;
      clearTimeout(peer.grace);
      peer.grace = setTimeout(() => {
        if (peer.ws) return;
        removePeer(room, peer);
      }, graceMs);
    });
  });

  const pingTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (!client.isAlive) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try { client.ping(); } catch { /* ignore */ }
    }
  }, 25_000);

  const idleTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (now - room.lastActive < IDLE_MS) continue;
      for (const peer of room.peers.values()) {
        clearTimeout(peer.grace);
        try { peer.ws?.close(1000, 'idle'); } catch { /* ignore */ }
      }
      rooms.delete(room.id);
    }
  }, 60_000);

  function close() {
    stopping = true;
    clearInterval(pingTimer);
    clearInterval(idleTimer);
    for (const room of rooms.values()) {
      clearTimeout(room.emptyTimer);
      for (const peer of room.peers.values()) clearTimeout(peer.grace);
    }
    rooms.clear();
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
        rooms,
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
