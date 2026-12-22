/* Transporte das mesas: mesma forma que o jogo já usava (join, presence,
   onPeers, on, emit, leave), falando com o servidor WebSocket deste app. */
(function (root) {
  const PEER_KEY = 'truco.peer';

  function peerId() {
    try {
      const cur = sessionStorage.getItem(PEER_KEY);
      if (cur && /^[a-f0-9]{16}$/.test(cur)) return cur;
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(PEER_KEY, id);
      return id;
    } catch {
      return Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10);
    }
  }

  function wsURL() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return proto + '//' + location.host + '/ws';
  }

  function connect(roomName, opts) {
    const create = !!(opts && opts.create);
    const self = peerId();
    let ws = null;
    let opened = false;
    let closed = false;
    let attempt = 0;
    let presence = null;
    let lastPeers = null;
    let peersHandler = null;
    const handlers = {};
    const queues = { act: [], st: [] };
    const pendingPresence = new Map();
    let reqN = 0;
    let reconnectTimer = null;
    let joinResolve = null;
    let joinReject = null;
    const joinDone = new Promise((resolve, reject) => {
      joinResolve = resolve;
      joinReject = reject;
    });

    function failJoin(err) {
      if (!joinReject) return;
      const reject = joinReject;
      joinResolve = null;
      joinReject = null;
      reject(err);
    }

    function shapePeers(list) {
      return {
        peers: (list || []).map((p) => ({
          peer: p.peer,
          presence: p.presence || null,
          isMe: p.peer === self,
          sameTab: p.peer === self,
        })),
      };
    }

    function emitPeers(list) {
      lastPeers = shapePeers(list);
      if (!peersHandler) return;
      try { peersHandler(lastPeers); } catch {}
    }

    function deliver(event, msg) {
      const handler = handlers[event];
      if (!handler) {
        const q = queues[event];
        if (!q) return;
        q.push(msg);
        if (q.length > 30) q.shift();
        return;
      }
      try { handler(msg); } catch {}
    }

    function send(obj) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    }

    function rejectPresence(err) {
      for (const pending of pendingPresence.values()) pending.reject(err);
      pendingPresence.clear();
    }

    function handleMessage(raw) {
      let msg;
      try { msg = JSON.parse(typeof raw === 'string' ? raw : raw.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.op === 'hello') {
        opened = true;
        attempt = 0;
        if (Array.isArray(msg.peers)) emitPeers(msg.peers);
        if (joinResolve) {
          const resolve = joinResolve;
          joinResolve = null;
          joinReject = null;
          resolve(api);
        }
        return;
      }
      if (msg.op === 'peers' && Array.isArray(msg.peers)) {
        emitPeers(msg.peers);
        return;
      }
      if (msg.op === 'presence_ok') {
        const pending = pendingPresence.get(msg.req);
        if (pending) {
          pendingPresence.delete(msg.req);
          pending.resolve();
        }
        return;
      }
      if (msg.op === 'msg' && (msg.event === 'act' || msg.event === 'st')) {
        deliver(msg.event, {
          peer: msg.from,
          data: msg.data,
          isMe: msg.from === self,
          sameTab: msg.from === self,
        });
        return;
      }
      if (msg.op === 'err' && !opened) {
        closed = true; // recusado pelo servidor: não adianta insistir
        const err = new Error(msg.message || 'erro');
        err.code = msg.code || 'error';
        failJoin(err);
      }
    }

    function open() {
      if (closed) return;
      let sock;
      try { sock = new WebSocket(wsURL()); }
      catch { scheduleRetry(); return; }
      ws = sock;
      sock.onmessage = (ev) => { if (sock === ws) handleMessage(ev); };
      sock.onopen = () => {
        if (sock !== ws || closed) {
          try { sock.close(); } catch {}
          return;
        }
        send({ op: 'join', room: roomName, peer: self, presence, create: create && !opened });
      };
      sock.onerror = () => { try { sock.close(); } catch {} };
      sock.onclose = () => {
        if (sock !== ws || closed) return;
        ws = null;
        rejectPresence(Object.assign(new Error('offline'), { code: 'offline' }));
        scheduleRetry();
      };
    }

    function scheduleRetry() {
      if (closed) return;
      attempt += 1;
      if (!opened && attempt > 4) {
        closed = true;
        try { if (ws) ws.close(); } catch {}
        const err = new Error('conexão');
        err.code = 'offline';
        failJoin(err);
        return;
      }
      const delay = Math.min(5000, opened ? 300 * (2 ** Math.min(attempt, 4)) : 200 * attempt);
      reconnectTimer = setTimeout(open, delay);
    }

    const api = {
      presence(data) {
        presence = data;
        if (closed) return Promise.reject(Object.assign(new Error('left'), { code: 'left' }));
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          return Promise.reject(Object.assign(new Error('offline'), { code: 'offline' }));
        }
        const req = ++reqN;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingPresence.delete(req);
            reject(Object.assign(new Error('tempo esgotado'), { code: 'timeout' }));
          }, 5000);
          pendingPresence.set(req, {
            resolve: () => { clearTimeout(timer); resolve(); },
            reject: (err) => { clearTimeout(timer); reject(err); },
          });
          if (!send({ op: 'presence', presence: data, req })) {
            pendingPresence.delete(req);
            clearTimeout(timer);
            reject(Object.assign(new Error('offline'), { code: 'offline' }));
          }
        });
      },
      onPeers(fn) {
        peersHandler = fn;
        if (lastPeers) {
          try { fn(lastPeers); } catch {}
        }
      },
      on(event, fn) {
        handlers[event] = fn;
        const queued = queues[event];
        if (!queued || !queued.length) return;
        const batch = queued.splice(0, queued.length);
        for (const msg of batch) {
          try { fn(msg); } catch {}
        }
      },
      emit(event, data) {
        if (closed) return Promise.reject(Object.assign(new Error('left'), { code: 'left' }));
        if (!send({ op: 'emit', event, data })) {
          return Promise.reject(Object.assign(new Error('offline'), { code: 'offline' }));
        }
        return Promise.resolve();
      },
      leave() {
        if (closed) return;
        closed = true;
        clearTimeout(reconnectTimer);
        try { send({ op: 'leave' }); } catch {}
        try { if (ws) ws.close(1000); } catch {}
        ws = null;
        rejectPresence(Object.assign(new Error('left'), { code: 'left' }));
        const err = new Error('left');
        err.code = 'left';
        failJoin(err);
      },
    };

    const joinTimer = setTimeout(() => {
      if (opened || closed) return;
      closed = true;
      clearTimeout(reconnectTimer);
      try { if (ws) ws.close(); } catch {}
      const err = new Error('tempo esgotado');
      err.code = 'timeout';
      failJoin(err);
    }, 8000);
    joinDone.finally(() => clearTimeout(joinTimer));
    open();
    return joinDone;
  }

  root.TrucoRooms = { join: connect };
})(typeof window !== 'undefined' ? window : globalThis);
