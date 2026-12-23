/* Motor do truco — paulista e mineiro, 1x1 ou em duplas (4 jogadores).
   Cadeiras 0..n-1 no sentido da jogada. Dupla de cada cadeira = cadeira % 2 (0 e 2 contra 1 e 3). */
(function (root) {
  const RANKS = ['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'];
  const SUITS = ['♦', '♠', '♥', '♣']; // ouros, espadas, copas, paus (ordem de força das manilhas)
  const SUIT_NAMES = ['ouros', 'espadas', 'copas', 'paus'];
  const VALUES = { paulista: [1, 3, 6, 9, 12], mineiro: [2, 4, 6, 10, 12] };
  const CALLS = ['', 'Truco', 'Seis', 'Nove', 'Doze'];
  const team = (p) => p % 2;

  function power(G, c) {
    if (c.h) return -1; // carta coberta perde para qualquer outra
    if (G.v === 'mineiro') {
      if (c.r === 0 && c.s === 3) return 13; // zap: 4 de paus
      if (c.r === 3 && c.s === 2) return 12; // 7 de copas
      if (c.r === 7 && c.s === 1) return 11; // espadilha: A de espadas
      if (c.r === 3 && c.s === 0) return 10; // pica-fumo: 7 de ouros
      return c.r;
    }
    if (c.r === G.man) return 10 + c.s;
    return c.r;
  }

  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function newGame(v, names, n, rnd, bots) {
    n = n === 4 ? 4 : 2;
    const G = {
      v, n, names: names || [], bots: bots || [], sc: [0, 0], dealer: n - 1, seq: 0, ack: {},
      fx: null, fxId: 0, winner: -1, result: null,
    };
    for (let i = 0; i < n; i++) if (!G.names[i]) G.names[i] = 'Jogador ' + (i + 1);
    deal(G, rnd);
    return G;
  }

  function fx(G, text, by, kind) {
    G.fxId++;
    G.fx = { id: G.fxId, text, by, kind: kind || 'call' };
  }

  function deal(G, rnd) {
    rnd = rnd || Math.random;
    const deck = [];
    for (let r = 0; r < 10; r++) for (let s = 0; s < 4; s++) deck.push({ r, s });
    shuffle(deck, rnd);
    G.hands = [];
    for (let i = 0; i < G.n; i++) G.hands.push(deck.splice(0, 3));
    if (G.v === 'paulista') {
      G.vira = deck.shift();
      G.man = (G.vira.r + 1) % 10;
    } else {
      G.vira = null;
      G.man = -1;
    }
    G.rounds = [];
    G.table = [];
    G.level = 0;
    G.lastRaiser = -1; // dupla que fez o último pedido aceito
    G.pending = null;
    G.noTruco = false;
    G.ferro = false;
    G.onzeTeam = -1;
    G.result = null;
    G.roundW = -1;
    G.roundTop = -1;
    G.lead = (G.dealer + 1) % G.n;
    G.turn = G.lead;
    const thr = 12 - VALUES[G.v][0];
    const a = G.sc[0] === thr, b = G.sc[1] === thr;
    if (a && b) {
      G.ferro = true;
      G.noTruco = true;
      G.phase = 'play';
      fx(G, 'Mão de ferro', -1, 'info');
    } else if (a || b) {
      G.onzeTeam = a ? 0 : 1;
      G.noTruco = true;
      G.phase = 'onze';
      fx(G, G.v === 'mineiro' ? 'Mão de dez' : 'Mão de onze', -1, 'info');
    } else {
      G.phase = 'play';
    }
  }

  function canTruco(G, p) {
    return G.phase === 'play' && !G.pending && G.turn === p && !G.noTruco &&
      G.lastRaiser !== team(p) && G.level < 4;
  }

  // Carta coberta: só da segunda rodada em diante. Na mão de ferro ninguém vê as cartas, então não há o que esconder.
  function canCover(G, p) {
    return G.phase === 'play' && !G.pending && G.turn === p && G.rounds.length > 0 && !G.ferro;
  }

  function handValue(G) { return VALUES[G.v][G.level]; }

  function endHand(G, w, pts, reason) {
    if (w >= 0) G.sc[w] = Math.min(12, G.sc[w] + pts);
    G.result = { w, pts: w >= 0 ? pts : 0, reason };
    G.pending = null;
    if (w >= 0 && G.sc[w] >= 12) {
      G.phase = 'over';
      G.winner = w;
    } else {
      G.phase = 'handover';
    }
  }

  // Dupla que ganhou a mão pelas rodadas (-1 empate total, null ainda indefinido)
  function handWinner(r) {
    if (r.length >= 2) {
      if (r[0] === -1 && r[1] !== -1) return r[1];
      if (r[0] !== -1 && r[1] === -1) return r[0];
      if (r[0] !== -1 && r[0] === r[1]) return r[0];
    }
    if (r.length === 3) {
      if (r[2] !== -1) return r[2];
      if (r[0] !== -1) return r[0];
      return -1;
    }
    return null;
  }

  function act(G, p, a, rnd) {
    if (!a || typeof a !== 'object' || !(p >= 0 && p < G.n)) return false;
    const t = team(p);
    switch (a.t) {
      case 'play': {
        if (G.phase !== 'play' || G.pending || G.turn !== p) return false;
        const i = a.i | 0;
        const h = G.hands[p];
        if (i < 0 || i >= h.length) return false;
        if (a.down && !canCover(G, p)) return false;
        const c = h.splice(i, 1)[0];
        G.table.push({ p, c: a.down ? { h: 1 } : c }); // coberta: a partida esquece qual era, ninguém fica sabendo
        if (G.table.length < G.n) {
          G.turn = (p + 1) % G.n;
        } else {
          let best = -1;
          for (const x of G.table) best = Math.max(best, power(G, x.c));
          const tops = G.table.filter((x) => power(G, x.c) === best);
          const teams = new Set(tops.map((x) => team(x.p)));
          const w = teams.size === 1 ? team(tops[0].p) : -1;
          G.rounds.push(w);
          G.roundW = w;
          G.roundTop = w === -1 ? -1 : tops[0].p;
          G.phase = 'reveal';
        }
        return true;
      }
      case 'truco': {
        if (!canTruco(G, p)) return false;
        G.pending = { by: p, team: t, to: G.level + 1 };
        fx(G, CALLS[G.level + 1] + '!', p);
        return true;
      }
      case 'resp': {
        if (!G.pending || G.pending.team === t || G.phase !== 'play') return false;
        if (a.r === 'ok') {
          G.level = G.pending.to;
          G.lastRaiser = G.pending.team;
          G.pending = null;
          fx(G, 'Aceito', p, 'ok');
          return true;
        }
        if (a.r === 'run') {
          const w = G.pending.team;
          fx(G, 'Correu', p, 'run');
          endHand(G, w, handValue(G), 'correu');
          return true;
        }
        if (a.r === 'up') {
          if (G.pending.to >= 4) return false;
          G.level = G.pending.to;
          G.lastRaiser = G.pending.team;
          G.pending = { by: p, team: t, to: G.level + 1 };
          fx(G, CALLS[G.level + 1] + '!', p);
          return true;
        }
        return false;
      }
      case 'onze': {
        if (G.phase !== 'onze' || G.onzeTeam !== t) return false;
        if (a.r === 'play') {
          G.level = 1;
          G.phase = 'play';
          fx(G, 'Vai jogar valendo ' + handValue(G), p, 'ok');
          return true;
        }
        if (a.r === 'run') {
          fx(G, 'Correu', p, 'run');
          endHand(G, 1 - t, VALUES[G.v][0], 'correu');
          return true;
        }
        return false;
      }
      case 'again': {
        if (G.phase !== 'over') return false;
        G.sc = [0, 0];
        G.winner = -1;
        G.dealer = (G.dealer + 1) % G.n;
        deal(G, rnd);
        return true;
      }
    }
    return false;
  }

  // Avança fases automáticas: revelar a rodada e trocar de mão
  function advance(G, rnd) {
    if (G.phase === 'reveal') {
      const w = handWinner(G.rounds);
      if (w !== null) {
        endHand(G, w, handValue(G), w === -1 ? 'empate' : 'rodadas');
        return true;
      }
      const leader = G.roundW === -1 ? G.table[0].p : G.roundTop;
      G.table = [];
      G.turn = leader;
      G.phase = 'play';
      return true;
    }
    if (G.phase === 'handover') {
      G.dealer = (G.dealer + 1) % G.n;
      deal(G, rnd);
      return true;
    }
    return false;
  }

  // O que cada cadeira pode ver. As cartas que sobraram na mão dos outros só aparecem no fim
  // da mão com reveal (treino): entre pessoas, mostrar entregaria o blefe.
  function view(G, me, reveal) {
    const ended = G.phase === 'over' || G.phase === 'handover';
    const hand = G.hands[me].map((c) => (G.ferro ? { h: 1 } : c));
    const pp = (me + 2) % G.n;
    const partner = G.n === 4 && G.phase === 'onze' && G.onzeTeam === team(me) ? G.hands[pp] : null;
    return {
      v: G.v, n: G.n, me, names: G.names, bots: G.bots, sc: G.sc, phase: G.phase, turn: G.turn,
      vira: G.vira, rounds: G.rounds, table: G.table, roundW: G.roundW, roundTop: G.roundTop,
      level: G.level, val: handValue(G), pending: G.pending, noTruco: G.noTruco, ferro: G.ferro,
      onzeTeam: G.onzeTeam, lastRaiser: G.lastRaiser, result: G.result, winner: G.winner,
      fx: G.fx, hand, counts: G.hands.map((h) => h.length), partner,
      open: reveal && ended ? G.hands : null,
      seq: G.seq, canTruco: canTruco(G, me), canCover: canCover(G, me),
    };
  }

  // Computador simples
  function bot(G, p, rnd) {
    rnd = rnd || Math.random;
    const t = team(p);
    const h = G.hands[p];
    const pw = h.map((c) => power(G, c));
    const sorted = pw.slice().sort((a, b) => b - a);
    const won = G.rounds.filter((r) => r === t).length;
    const lost = G.rounds.filter((r) => r === 1 - t).length;
    let str = (sorted[0] || 0) + (sorted[1] || 0) * 0.5 + won * 6 - lost * 6;
    if (G.n === 4) {
      const ph = G.hands[(p + 2) % 4].map((c) => power(G, c));
      if (G.phase === 'onze') str += Math.max(0, ...ph) * 0.5;
      else str += 1.5; // parceiro ajuda
    }
    if (G.phase === 'onze' && G.onzeTeam === t) return { t: 'onze', r: str >= 11 ? 'play' : 'run' };
    if (G.phase !== 'play') return null;
    if (G.pending && G.pending.team !== t) {
      if (str >= 16 && G.pending.to < 4 && rnd() < 0.4) return { t: 'resp', r: 'up' };
      if (str >= 9 || rnd() < 0.15) return { t: 'resp', r: 'ok' };
      return { t: 'resp', r: 'run' };
    }
    if (G.pending || G.turn !== p) return null;
    if (canTruco(G, p) && (str >= 15 ? rnd() < 0.45 : rnd() < 0.06)) return { t: 'truco' };
    if (G.ferro) return { t: 'play', i: Math.floor(rnd() * h.length) };
    const idx = pw.map((x, i) => i);
    const low = () => idx.slice().sort((a, b) => pw[a] - pw[b])[0];
    const high = () => idx.slice().sort((a, b) => pw[b] - pw[a])[0];
    if (G.table.length) {
      let best = -1, bestP = -1;
      for (const x of G.table) { const q = power(G, x.c); if (q > best) { best = q; bestP = x.p; } }
      const ours = team(bestP) === t && !G.table.some((x) => team(x.p) !== t && power(G, x.c) === best);
      const last = G.table.length === G.n - 1;
      if (ours && (last || best >= 8)) return { t: 'play', i: low() };
      const winners = idx.filter((i) => pw[i] > best).sort((a, b) => pw[a] - pw[b]);
      if (winners.length) return { t: 'play', i: winners[0] };
      const tie = idx.find((i) => pw[i] === best);
      if (tie !== undefined && G.rounds[0] === t) return { t: 'play', i: tie };
      const i = low();
      if (pw[i] < best && canCover(G, p) && rnd() < 0.35) return { t: 'play', i, down: true }; // já perdeu: esconde
      return { t: 'play', i };
    }
    if (G.rounds.length === 0 && h.length === 3) {
      const mid = idx.slice().sort((a, b) => pw[a] - pw[b])[1];
      return { t: 'play', i: sorted[0] >= 10 ? mid : high() };
    }
    return { t: 'play', i: high() };
  }

  /* Conselho do computador ao parceiro diante de um pedido: só manda ir com carta forte na mão.
     Sem sorteio nem blefe, e só com o que esta cadeira pode ver: as próprias cartas, a mesa e as rodadas. */
  function advise(G, p) {
    const t = team(p);
    if (G.phase !== 'play' || !G.pending || G.pending.team === t) return null;
    const cards = G.hands[p].map((c) => power(G, c)).sort((a, b) => b - a);
    const won = G.rounds.filter((r) => r === t).length;
    const tied = G.rounds.includes(-1);
    let lost = G.rounds.filter((r) => r === 1 - t).length;
    let ours = -1, theirs = -1, mine = -1, played = false;
    for (const x of G.table) {
      const q = power(G, x.c);
      if (x.p === p) { mine = q; played = true; }
      if (team(x.p) === t) ours = Math.max(ours, q); else theirs = Math.max(theirs, q);
    }
    if (ours > theirs) {
      // a carta que está ganhando a mesa conta; a do parceiro, só se esta rodada pode fechar a mão
      if (ours === mine || won || tied) cards.push(ours);
    } else if (theirs >= 0 && (played || !(cards[0] >= theirs))) {
      lost++; // não tem como ajudar nesta rodada: conta como perdida
      if (!played) cards.pop();
    }
    cards.sort((a, b) => b - a);
    const [a = -1, b = -1] = cards;
    let go, up;
    if (lost > 1 || (lost && tied)) go = up = false;
    else if (won && !lost) { go = a >= 8; up = a >= 12; } // falta uma rodada, com duas chances
    else if (won || tied) { go = a >= 9; up = a >= 12; } // a próxima rodada decide
    else if (lost) { go = a >= 10 && b >= 8; up = a >= 12 && b >= 10; } // precisa ganhar as duas
    else { go = a >= 12 || (a >= 10 && b >= 7) || b >= 8; up = a >= 12 && b >= 10; }
    if (up && G.pending.to < 4) return 'up';
    return go ? 'ok' : 'run';
  }

  // Qual computador deve agir agora (só age quem não tem humano decidindo pela dupla)
  function botTurn(G) {
    const isBot = (p) => !!G.bots[p];
    const allBots = (tm) => { for (let p = 0; p < G.n; p++) if (team(p) === tm && !isBot(p)) return false; return true; };
    const firstBot = (tm) => { for (let p = 0; p < G.n; p++) if (team(p) === tm && isBot(p)) return p; return -1; };
    if (G.phase === 'onze') return allBots(G.onzeTeam) ? firstBot(G.onzeTeam) : -1;
    if (G.phase !== 'play') return -1;
    if (G.pending) { const tm = 1 - G.pending.team; return allBots(tm) ? firstBot(tm) : -1; }
    return isBot(G.turn) ? G.turn : -1;
  }

  // Pessoas que a mesa está esperando agora: quem tem a vez ou, num pedido, a dupla que responde.
  function waitingFor(G) {
    let seats = [];
    if (G.phase === 'play' && !G.pending) seats = [G.turn];
    else if (G.phase === 'play' || G.phase === 'onze') {
      const tm = G.phase === 'onze' ? G.onzeTeam : 1 - G.pending.team;
      for (let p = tm; p < G.n; p += 2) seats.push(p);
    }
    return seats.filter((p) => !G.bots[p]);
  }

  const api = { RANKS, SUITS, SUIT_NAMES, VALUES, CALLS, team, power, newGame, deal, act, advance, view, bot, advise, botTurn, handWinner, canTruco, waitingFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Truco = api;
})(typeof window !== 'undefined' ? window : globalThis);
