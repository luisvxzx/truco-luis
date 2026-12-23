/* Mesas online. A partida vive aqui: o servidor embaralha, valida as jogadas e manda
   para cada conexão só o que aquela cadeira pode ver. */
import { randomInt } from 'node:crypto';
import './public/engine.js';
import './public/match.js';

const { TrucoMatch } = globalThis;
const CODE_RE = /^\d{4}$/;
const PEER_RE = /^[a-f0-9]{16}$/;
const CID_RE = /^[a-z0-9]{4,20}$/i;
const DECK_RE = /^[a-z]{1,12}$/; // só o nome; quem não conhece o baralho mostra o clássico
const MAX_TABLES = 5000;
const IDLE_MS = 6 * 60 * 60 * 1000;

// Sorteio criptográfico: não dá para prever as próximas cartas pelas que já saíram.
const rnd = () => randomInt(2 ** 32) / 2 ** 32;

function cleanName(value) {
  const s = typeof value === 'string' ? value : '';
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, 14) || 'Jogador';
}

const cleanDeck = (value) => (typeof value === 'string' && DECK_RE.test(value) ? value : '');

/* Uma conexão é { send(obj), close(code, reason) }.
   graceMs: tolerância a quedas curtas (recarregar a página) antes de o computador assumir.
   ownerMs: na sala de espera, quanto tempo guardar o lugar de quem criou a mesa
            (no celular, ir ao WhatsApp mandar o convite costuma derrubar a conexão).
   turnMs: tempo de cada jogada antes de o computador jogar por aquela vez.
   emptyMs: quanto tempo a mesa sobrevive sem ninguém conectado. */
export function createTables({ graceMs = 10_000, ownerMs = 180_000, emptyMs = 600_000, turnMs = 30_000, speed = 1 } = {}) {
  const tables = new Map();
  const where = new Map(); // conexão -> { table, seat }

  const isHuman = (s) => !!s && !s.bot;
  const isPresent = (s) => !!s && (s.bot || !s.away);
  const humans = (t) => t.seats.filter(isHuman);

  function refuse(conn, code) {
    conn.send({ op: 'err', code });
    conn.close(4001, code);
  }

  function viewFor(t, i) {
    if (t.match) {
      const gone = t.seats.flatMap((s, k) => (isHuman(s) && s.away ? [k] : [])); // o computador joga por eles
      return { ...t.match.view(i), gone, decks: t.seats.map((s) => s.deck || '') };
    }
    return {
      lobby: 1, n: t.n, v: t.v, code: t.code, me: i, owner: t.seats.indexOf(t.owner),
      seats: t.seats.map((s) => (s ? { name: s.bot ? 'Computador' : s.name, bot: !!s.bot, away: !!s.away } : null)),
    };
  }

  function sendTo(t, i) {
    const s = t.seats[i];
    if (s && s.conn) s.conn.send({ op: 'st', ack: s.ack, view: viewFor(t, i) });
  }
  function broadcast(t) {
    for (let i = 0; i < t.n; i++) sendTo(t, i);
  }

  function removeTable(t) {
    clearTimeout(t.emptyTimer);
    t.match?.pause();
    for (const s of humans(t)) {
      clearTimeout(s.timer);
      if (s.conn) { where.delete(s.conn); refuse(s.conn, 'none'); s.conn = null; }
    }
    if (tables.get(t.code) === t) tables.delete(t.code);
  }

  // Sem ninguém conectado a partida para, e a mesa é descartada se ninguém voltar.
  function checkEmpty(t) {
    clearTimeout(t.emptyTimer);
    if (humans(t).some((s) => s.conn)) { t.match?.resume(); return; }
    t.match?.pause();
    t.emptyTimer = setTimeout(() => removeTable(t), emptyMs);
  }

  function startMatch(t) {
    if (t.match || !t.seats.every(isPresent)) return;
    t.match = TrucoMatch.create({
      v: t.v,
      names: t.seats.map((s) => (s.bot ? 'Computador' : s.name)),
      bots: t.seats.map((s) => !!s.bot),
      rnd,
      speed,
      turnMs,
      onChange: () => broadcast(t),
      onSay: (seat, k) => { for (const s of humans(t)) s.conn?.send({ op: 'say', seat, k }); },
    });
    t.match.resume();
  }

  // Sala de espera: libera a cadeira e, se era de quem mandava na mesa, passa a vez.
  function freeSeat(t, seat) {
    clearTimeout(seat.timer);
    t.seats[t.seats.indexOf(seat)] = null;
    if (t.owner === seat) t.owner = humans(t).find((s) => s.conn) || humans(t)[0] || null;
  }

  function holdOwner(t) {
    const seat = t.owner;
    clearTimeout(seat.timer);
    seat.timer = setTimeout(() => {
      seat.timer = null;
      if (t.match || !humans(t).some((s) => s.conn)) return;
      freeSeat(t, seat);
      broadcast(t);
    }, ownerMs);
  }

  function markAway(t, seat) {
    seat.timer = null;
    seat.away = true;
    if (t.match) t.match.setBot(t.seats.indexOf(seat), true);
    else if (t.owner === seat) holdOwner(t);
    else freeSeat(t, seat);
    broadcast(t);
  }

  // A cadeira é da aba (peer). O aparelho (cid) serve para quem fechou a aba e voltou pelo link;
  // na sala de espera, duas abas do mesmo aparelho são duas pessoas enquanto houver lugar.
  function findSeat(t, peer, cid) {
    const byPeer = t.seats.findIndex((s) => isHuman(s) && s.peer === peer);
    if (byPeer >= 0 || !cid) return byPeer;
    const dropped = t.seats.findIndex((s) => isHuman(s) && s.cid === cid && !s.conn);
    if (dropped >= 0 || (!t.match && t.seats.includes(null))) return dropped;
    return t.seats.findIndex((s) => isHuman(s) && s.cid === cid);
  }

  function join(conn, msg) {
    if (where.has(conn)) return;
    const { code, peer } = msg;
    if (typeof code !== 'string' || !CODE_RE.test(code) || typeof peer !== 'string' || !PEER_RE.test(peer)) {
      refuse(conn, 'bad_join');
      return;
    }
    const cid = typeof msg.cid === 'string' && CID_RE.test(msg.cid) ? msg.cid : null;
    const name = cleanName(msg.name);
    const deck = cleanDeck(msg.deck);
    const create = msg.create === true;
    const fresh = create && msg.reopen !== true; // mesa nova; reopen é quem criou voltando para a sala de espera
    let t = tables.get(code);
    let i = t ? findSeat(t, peer, fresh ? null : cid) : -1;

    if (fresh && t && i < 0) { refuse(conn, 'taken'); return; }
    if (!t) {
      if (!create) { refuse(conn, 'none'); return; }
      if (tables.size >= MAX_TABLES) { refuse(conn, 'busy'); return; }
      const n = msg.n === 4 ? 4 : 2;
      t = {
        code, n, v: msg.v === 'mineiro' ? 'mineiro' : 'paulista',
        seats: Array(n).fill(null), owner: null, match: null, emptyTimer: null, lastActive: 0,
      };
      tables.set(code, t);
    }
    if (i < 0) {
      i = t.match ? -1 : t.seats.indexOf(null);
      if (i < 0) { refuse(conn, 'full'); return; }
      t.seats[i] = { ack: 0, conn: null, timer: null };
      if (!t.owner) t.owner = t.seats[i];
      else if (t.owner.away && !t.owner.timer) holdOwner(t);
    }

    const seat = t.seats[i];
    clearTimeout(seat.timer);
    if (seat.conn) {
      where.delete(seat.conn);
      seat.conn.send({ op: 'err', code: 'replaced' });
      seat.conn.close(4000, 'replaced');
    }
    Object.assign(seat, { peer, cid, name, deck, conn, away: false, left: false, timer: null });
    where.set(conn, { table: t, seat });
    t.lastActive = Date.now();
    if (t.match) {
      t.match.rename(i, name);
      t.match.setBot(i, false); // voltou: o computador devolve a cadeira
    }
    checkEmpty(t);
    conn.send({ op: 'hello' });
    if (t.n === 2) startMatch(t);
    broadcast(t);
  }

  function lobbyAct(t, seat, a) {
    const i = a.seat;
    const target = Number.isInteger(i) && i >= 0 && i < t.n;
    if (a.t === 'sit' && target && t.seats[i] === null) {
      t.seats[t.seats.indexOf(seat)] = null;
      t.seats[i] = seat;
    }
    if (seat !== t.owner) return;
    if (a.t === 'bot' && target && !isHuman(t.seats[i])) t.seats[i] = t.seats[i] ? null : { bot: true };
    if (a.t === 'start') startMatch(t);
  }

  // Jogadas com id são reenviadas até o servidor confirmar (ack): cada id vale uma vez só.
  // seq é o momento da partida que a pessoa estava vendo; jogada atrasada não conta.
  function act(conn, msg) {
    const at = where.get(conn);
    if (!at) return;
    const { table: t, seat } = at;
    const a = msg.a;
    if (!a || typeof a !== 'object') return;
    t.lastActive = Date.now();
    const i = t.seats.indexOf(seat);
    if (a.t === 'ask' || a.t === 'hint' || a.t === 'say') { t.match?.act(i, a); return; }
    if (a.t === 'deck') { // trocar de baralho não é jogada
      const deck = cleanDeck(a.d);
      if (deck !== seat.deck) { seat.deck = deck; broadcast(t); }
      return;
    }
    if (!Number.isSafeInteger(msg.id)) return;
    if (msg.id <= seat.ack) { sendTo(t, i); return; }
    seat.ack = msg.id;
    if (!t.match) {
      lobbyAct(t, seat, a);
    } else if (msg.seq === t.match.seq && t.match.act(i, a)) {
      return; // onChange já avisou todo mundo
    }
    broadcast(t);
  }

  function leave(conn) {
    const at = where.get(conn);
    if (!at) return;
    const { table: t, seat } = at;
    where.delete(conn);
    clearTimeout(seat.timer);
    Object.assign(seat, { conn: null, away: true, left: true, timer: null });
    if (t.match) t.match.setBot(t.seats.indexOf(seat), true);
    else freeSeat(t, seat);
    if (humans(t).every((s) => s.left)) { removeTable(t); return; }
    checkEmpty(t);
    broadcast(t);
  }

  // silent: a conexão já estava muda há alguns segundos, então a tolerância que falta é menor.
  function drop(conn, silent) {
    const at = where.get(conn);
    if (!at) return;
    const { table: t, seat } = at;
    where.delete(conn);
    seat.conn = null;
    clearTimeout(seat.timer);
    seat.timer = setTimeout(() => markAway(t, seat), silent ? graceMs / 4 : graceMs);
    checkEmpty(t);
  }

  const idleTimer = setInterval(() => {
    const limit = Date.now() - IDLE_MS;
    for (const t of tables.values()) if (t.lastActive < limit) removeTable(t);
  }, 60_000);

  function close() {
    clearInterval(idleTimer);
    for (const t of tables.values()) {
      clearTimeout(t.emptyTimer);
      t.match?.pause();
      for (const s of humans(t)) clearTimeout(s.timer);
    }
    tables.clear();
    where.clear();
  }

  return { join, act, leave, drop, close };
}
