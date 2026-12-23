/* Conexão com a mesa: entra, reconecta sozinha quando cai e entrega o que o servidor manda. */
(function (root) {
  const PEER_KEY = 'truco.peer';
  const JOIN_MS = 8000;
  const PING_MS = 5000;   // também mantém o servidor acordado durante a partida
  const SILENCE_MS = 8000; // sem resposta por esse tempo, a conexão morreu

  function peerId() {
    try {
      const cur = sessionStorage.getItem(PEER_KEY);
      if (cur && /^[a-f0-9]{16}$/.test(cur)) return cur;
    } catch {}
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem(PEER_KEY, id); } catch {}
    return id;
  }
  const self = peerId();

  const fail = (code) => Object.assign(new Error(code), { code });

  /* hello(): dados enviados a cada entrada ou volta (nome, cid, create…).
     onState(msg): nova visão da partida. onSay(msg): alguém provocou. onLink(ok): caiu ou voltou.
     onEnd(code): o servidor encerrou de vez; não há o que reconectar. */
  function join(code, { hello, onState, onSay, onLink, onEnd }) {
    return new Promise((resolve, reject) => {
      let ws = null, opened = false, closed = false, attempt = 0;
      let retryTimer = null, pingAt = 0;

      function send(obj) {
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(obj));
        return true;
      }

      function stop() {
        closed = true;
        clearTimeout(retryTimer); clearTimeout(joinTimer); clearInterval(pingTimer);
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('online', wake);
        window.removeEventListener('pagehide', bye);
        const sock = ws;
        ws = null;
        if (sock) { try { sock.close(1000); } catch {} }
      }
      function end(why) {
        if (closed) return;
        stop();
        if (opened) onEnd(why); else reject(fail(why));
      }

      function onMessage(raw) {
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        pingAt = 0;
        if (msg.op === 'ping') send({ op: 'pong' });
        else if (msg.op === 'st') onState(msg);
        else if (msg.op === 'say') onSay(msg);
        else if (msg.op === 'err') end(msg.code);
        else if (msg.op === 'hello') {
          attempt = 0;
          clearTimeout(joinTimer);
          if (opened) onLink(true);
          else { opened = true; resolve(api); }
        }
      }

      function lost(sock) {
        if (sock !== ws || closed) return;
        ws = null;
        pingAt = 0;
        attempt += 1;
        if (opened) onLink(false);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(open, Math.min(5000, 300 * 2 ** Math.min(attempt - 1, 4)));
      }

      function open() {
        clearTimeout(retryTimer);
        const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
        ws = sock;
        pingAt = Date.now(); // vale também para uma conexão que não abre
        sock.onopen = () => { if (sock === ws) send({ op: 'join', code, peer: self, ...hello() }); };
        sock.onmessage = (ev) => { if (sock === ws) onMessage(ev.data); };
        sock.onclose = () => lost(sock);
      }

      function beat() {
        if (!ws) return;
        if (pingAt) {
          if (Date.now() - pingAt < SILENCE_MS) return;
          const sock = ws;
          lost(sock);
          try { sock.close(); } catch {}
        } else if (send({ op: 'ping' })) pingAt = Date.now();
      }
      // Voltou para a tela ou para a internet: não espera o próximo ciclo.
      function wake() {
        if (document.visibilityState === 'hidden') return;
        if (ws) beat(); else open();
      }

      // Fechou ou recarregou a página: avisa na hora, sem perder o direito à cadeira.
      function bye() { send({ op: 'bye' }); }

      const joinTimer = setTimeout(() => end('timeout'), JOIN_MS);
      const pingTimer = setInterval(beat, PING_MS);
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('online', wake);
      window.addEventListener('pagehide', bye);

      const api = {
        send,
        leave() {
          if (closed) return;
          send({ op: 'leave' });
          stop();
        },
      };
      open();
    });
  }

  root.TrucoRooms = { join };
})(window);
