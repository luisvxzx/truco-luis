/* Condução de uma partida: tempos entre rodadas, jogadas do computador e opinião
   do parceiro. O servidor usa nas mesas online; a página usa no treino. */
(function (root) {
  const T = root.Truco;
  const REVEAL_MS = 1400;
  const HANDOVER_MS = 2700;
  const HINT_MS = 900;
  const LATE_MS = 700; // folga para a jogada feita no último segundo chegar
  const SAY_MS = 2000; // intervalo mínimo entre provocações da mesma cadeira
  // O servidor só repassa o número da frase: ninguém manda texto livre para a mesa.
  const SAYS = ['Tá com medo?', 'Pede truco, vai!', 'Só isso?', 'Essa já é minha!', 'Vai correr de novo?', 'Tô com o zap!', 'Joga logo!', 'Chora não!', '😂', '🐔', '😱', '👏'];
  const REPLIES = [0, 1, 2, 7, 8, 11]; // o que o computador responde; nada que fale das cartas dele
  const botDelay = () => 750 + Math.random() * 550;

  // Nasce pausada: quem cria chama resume() quando estiver pronto para receber onChange.
  // reveal: mostra as cartas de todos no fim da mão (só no treino).
  // turnMs: tempo de cada jogada; se acabar, o computador joga só aquela vez. 0 é sem limite.
  function create({ v, names, bots, rnd, onChange, onSay = () => {}, speed = 1, reveal = false, turnMs = 0 }) {
    const G = T.newGame(v, names, names.length, rnd, bots);
    const machines = names.flatMap((_, i) => (bots[i] ? [i] : [])); // não conta quem só está substituindo alguém
    const saidAt = [];
    const wins = [0, 0];       // placar da noite: partidas ganhas por lado nesta mesa
    const again = new Set();   // cadeiras que pediram revanche
    let advice = null;
    let replyTimer = null;
    let paused = true;
    let stepTimer = null, botTimer = null, hintTimer = null, turnTimer = null;
    let clock = null; // { seq, seats, end }: de quem é a vez e até quando
    let late = null;  // { seq, seats }: por quem o computador acabou de jogar

    function stopTimers() {
      clearTimeout(stepTimer); clearTimeout(botTimer); clearTimeout(hintTimer); clearTimeout(turnTimer);
      stepTimer = botTimer = hintTimer = turnTimer = null;
    }

    let counted = false;
    function changed() {
      G.seq++;
      syncClock();
      if (G.phase === 'over' && !counted) { counted = true; wins[G.winner]++; }
      onChange();
      schedule();
    }

    // O prazo só recomeça em jogada nova: alguém sair ou voltar no meio não dá mais tempo a quem está pensando.
    function syncClock() {
      const seats = turnMs && !paused ? T.waitingFor(G) : [];
      if (!seats.length) clock = null;
      else clock = { seq: G.seq, seats, end: clock && clock.seq === G.seq ? clock.end : Date.now() + turnMs };
    }
    function timeUp() {
      const { seats } = clock;
      // sorteio fixo: por outra pessoa, o computador não blefa, não aumenta e não pede truco
      const a = T.bot(G, seats[0], () => 0.99);
      if (!a || !T.act(G, seats[0], a, rnd)) return;
      late = { seq: G.seq + 1, seats };
      changed();
    }

    function schedule() {
      stopTimers();
      syncClock();
      if (paused) return;
      if (clock) turnTimer = setTimeout(timeUp, clock.end - Date.now() + LATE_MS);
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

    // --- revanche: começa quando todas as pessoas presentes aceitam ---
    // Pedir não muda o seq, para dois pedidos ao mesmo tempo valerem os dois.
    function tryRematch(seat) {
      const people = G.bots.flatMap((b, i) => (b ? [] : [i]));
      if (G.phase !== 'over' || !people.length || !people.every((i) => again.has(i))) return false;
      T.act(G, seat, { t: 'again' }, rnd);
      again.clear();
      counted = false;
      changed();
      return true;
    }

    // --- provocações ---
    function say(seat, k) {
      const now = Date.now();
      if (!Number.isInteger(k) || !SAYS[k] || now - (saidAt[seat] || 0) < SAY_MS * speed) return false;
      saidAt[seat] = now;
      onSay(seat, k);
      const rivals = machines.filter((i) => T.team(i) !== T.team(seat));
      if (!G.bots[seat] && rivals.length && Math.random() < 0.6) {
        clearTimeout(replyTimer);
        const pick = (list) => list[Math.floor(Math.random() * list.length)];
        replyTimer = setTimeout(() => say(pick(rivals), pick(REPLIES)), 1300 * speed);
      }
      return true;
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
        const r = T.advise(G, advice.to);
        if (r && hint(advice.to, { t: 'hint', r })) onChange();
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
        if (a.t === 'say') return say(seat, a.k);
        if (a.t === 'again') {
          if (G.phase !== 'over') return false;
          again.add(seat);
          if (!tryRematch(seat)) onChange();
          return true;
        }
        if (!T.act(G, seat, a, rnd)) return false;
        changed();
        return true;
      },
      // O que a cadeira pode ver: só as próprias cartas.
      view(seat) {
        const view = T.view(G, seat, reveal);
        if (clock) view.clock = { seats: clock.seats, left: Math.max(0, clock.end - Date.now()) };
        if (late && late.seq === G.seq) view.late = late.seats;
        view.wins = wins.slice();
        view.again = [...again];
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
      setBot(seat, on) {
        if (!!G.bots[seat] === on) return;
        G.bots[seat] = on;
        if (!tryRematch(seat)) schedule(); // quem saiu não segura a revanche dos outros
      },
      rename(seat, name) { G.names[seat] = name; },
      pause() { paused = true; clock = null; stopTimers(); clearTimeout(replyTimer); },
      resume() { if (paused) { paused = false; schedule(); } },
    };
  }

  root.TrucoMatch = { create, SAYS, SAY_MS };
})(typeof window !== 'undefined' ? window : globalThis);
