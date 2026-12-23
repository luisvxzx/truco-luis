/* Condução de uma partida: tempos entre rodadas, jogadas do computador e opinião
   do parceiro. O servidor usa nas mesas online; a página usa no treino. */
(function (root) {
  const T = root.Truco;
  const REVEAL_MS = 1400;
  const HANDOVER_MS = 2700;
  const HINT_MS = 900;
  const botDelay = () => 750 + Math.random() * 550;

  // Nasce pausada: quem cria chama resume() quando estiver pronto para receber onChange.
  // reveal: mostra as cartas de todos no fim da mão (só no treino).
  function create({ v, names, bots, rnd, onChange, speed = 1, reveal = false }) {
    const G = T.newGame(v, names, names.length, rnd, bots);
    let advice = null;
    let paused = true;
    let stepTimer = null, botTimer = null, hintTimer = null;

    function stopTimers() {
      clearTimeout(stepTimer); clearTimeout(botTimer); clearTimeout(hintTimer);
      stepTimer = botTimer = hintTimer = null;
    }

    function changed() {
      G.seq++;
      onChange();
      schedule();
    }

    function schedule() {
      stopTimers();
      if (paused) return;
      if (G.phase === 'reveal' || G.phase === 'handover') {
        const ms = G.phase === 'reveal' ? REVEAL_MS : HANDOVER_MS;
        stepTimer = setTimeout(() => { T.advance(G, rnd); changed(); }, ms * speed);
      }
      const p = T.botTurn(G);
      if (p >= 0) {
        botTimer = setTimeout(() => {
          const a = T.bot(G, p);
          if (a && T.act(G, p, a, rnd)) changed();
        }, botDelay() * speed);
      }
      scheduleBotHint();
    }

    // --- opinião do parceiro (duplas, enquanto há um pedido na mesa) ---
    const callKey = () => (G.pending ? G.pending.by + ':' + G.pending.to + ':' + G.pending.team : '');
    function syncAdvice() {
      if (advice && (G.phase !== 'play' || !G.pending || advice.callId !== callKey())) advice = null;
    }
    function scheduleBotHint() {
      clearTimeout(hintTimer);
      syncAdvice();
      if (paused || !advice || advice.suggestion || !G.bots[advice.to]) return;
      hintTimer = setTimeout(() => {
        syncAdvice();
        if (!advice) return;
        const a = T.bot(G, advice.to); // opina pelas próprias cartas, com o mesmo critério de quando decide
        if (a && a.t === 'resp' && hint(advice.to, { t: 'hint', r: a.r })) onChange();
      }, HINT_MS * speed);
    }
    function hint(seat, a) {
      if (G.n !== 4 || G.phase !== 'play' || !G.pending || T.team(seat) === G.pending.team) return false;
      syncAdvice();
      if (a.t === 'ask') {
        if (advice) return false;
        advice = { callId: callKey(), from: seat, to: (seat + 2) % 4, suggestion: null };
        scheduleBotHint();
        return true;
      }
      if (!advice || advice.to !== seat || advice.suggestion === a.r) return false;
      if (a.r !== 'ok' && a.r !== 'run' && !(a.r === 'up' && G.pending.to < 4)) return false;
      advice.suggestion = a.r;
      return true;
    }

    return {
      get seq() { return G.seq; },
      act(seat, a) {
        if (!a || typeof a !== 'object') return false;
        if (a.t === 'ask' || a.t === 'hint') {
          if (!hint(seat, a)) return false;
          onChange();
          return true;
        }
        if (!T.act(G, seat, a, rnd)) return false;
        changed();
        return true;
      },
      // O que a cadeira pode ver: só as próprias cartas.
      view(seat) {
        const view = T.view(G, seat, reveal);
        syncAdvice();
        if (advice && (seat === advice.from || seat === advice.to)) {
          view.advice = {
            role: seat === advice.from ? 'ask' : 'answer',
            from: advice.from,
            suggestion: advice.suggestion,
            canUp: G.pending.to < 4,
            up: T.CALLS[G.pending.to + 1] || '',
          };
        }
        return view;
      },
      isBot: (seat) => !!G.bots[seat],
      setBot(seat, on) {
        if (!!G.bots[seat] === on) return;
        G.bots[seat] = on;
        schedule();
      },
      rename(seat, name) { G.names[seat] = name; },
      pause() { paused = true; stopTimers(); },
      resume() { if (paused) { paused = false; schedule(); } },
    };
  }

  root.TrucoMatch = { create };
})(typeof window !== 'undefined' ? window : globalThis);
