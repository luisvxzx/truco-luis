import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { start } from '../server.js';

const T = globalThis.Truco;
let app, quick;
before(async () => {
  app = await start({ host: '127.0.0.1', beatMs: 100, tables: { graceMs: 60, ownerMs: 200, emptyMs: 400, speed: 0.002 } });
  quick = await start({ host: '127.0.0.1', tables: { turnMs: 150 } });
});
after(() => Promise.all([app.close(), quick.close()]));

const id = (n) => String(n).padStart(16, '0');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let lastId = 0;

async function client(code, n, extra = {}, to = app) {
  const ws = new WebSocket(`ws://127.0.0.1:${to.port}/ws`);
  const log = [];
  let me = null;
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.op !== 'ping') log.push(m);
    else if (!me?.mute) ws.send('{"op":"pong"}'); // o primeiro ping pode chegar antes do join
  });
  await new Promise((r) => ws.once('open', r));
  const send = (o) => ws.send(JSON.stringify(o));
  send({ op: 'join', code, peer: id(n), cid: `cid${n}cid`, name: `J${n}`, ...extra });
  const until = async (fn) => {
    for (let i = 0; i < 300; i++) { const m = log.findLast(fn); if (m) return m; await wait(10); }
    throw new Error('mensagem não chegou: ' + fn);
  };
  me = {
    ws, log, send, until,
    state: (fn = () => true) => until((m) => m.op === 'st' && fn(m.view)).then((m) => m.view),
    view: () => log.findLast((m) => m.op === 'st')?.view,
    act: (a, seq) => { const msg = { op: 'act', id: ++lastId, seq: seq ?? me.view()?.seq, a }; send(msg); return msg; },
    done: (msg) => until((m) => m.op === 'st' && m.ack >= msg.id),
    err: () => until((m) => m.op === 'err').then((m) => m.code),
  };
  return me;
}

async function duel(code) {
  const a = await client(code, 1, { create: true, n: 2, v: 'paulista' });
  await a.state((v) => v.lobby);
  const b = await client(code, 2);
  await a.state((v) => !v.lobby);
  await b.state((v) => !v.lobby);
  return [a, b];
}
// Joga como o computador jogaria, mas só com o que a cadeira enxerga.
function simple(v) {
  const mine = v.me % 2;
  if (v.phase === 'onze') return v.onzeTeam === mine ? { t: 'onze', r: 'play' } : null;
  if (v.phase !== 'play') return null;
  if (v.pending) return v.pending.team === mine ? null : { t: 'resp', r: 'ok' };
  if (v.turn !== v.me) return null;
  return v.canTruco && v.seq % 5 === 0 ? { t: 'truco' } : { t: 'play', i: 0 };
}

test('partidas inteiras pelo servidor, sem nenhuma visão com carta alheia', async () => {
  for (const [k, n] of [2, 4].entries()) {
    const code = String(2000 + k);
    const ps = [await client(code, 1, { create: true, n, v: 'mineiro' })];
    await ps[0].state();
    for (let i = 2; i <= n; i++) ps.push(await client(code, i));
    if (n === 4) {
      await ps[0].state((v) => v.lobby && v.seats.every(Boolean));
      ps[0].act({ t: 'start' });
    }
    for (const p of ps) p.ws.on('message', () => {
      const v = p.view();
      const a = v && !v.lobby && v.seq !== p.played && simple(v);
      if (a) { p.played = v.seq; p.act(a); }
    });
    for (const p of ps) { const v = await p.state((x) => !x.lobby); const a = v.seq === 0 && p.played === undefined && simple(v); if (a) { p.played = 0; p.act(a); } }
    await ps[0].state((v) => v.phase === 'over');
    for (const p of ps) for (const m of p.log.filter((x) => x.op === 'st' && !x.view.lobby)) {
      const v = m.view;
      assert.equal(v.hands, undefined);
      assert.equal(v.open, null, 'nem no fim da mão');
      assert.equal(v.hand.length, v.counts[v.me]);
      if (v.partner) assert.ok(v.phase === 'onze' && v.onzeTeam === v.me % 2);
    }
    // a revanche só começa quando todos aceitam; pedidos ao mesmo tempo valem todos
    const { winner, sc } = ps[0].view();
    assert.equal(ps[0].view().wins[winner], 1);
    ps[1].act({ t: 'again' });
    const asked = await ps[0].state((v) => v.again?.length === 1);
    assert.equal(asked.phase, 'over');
    assert.deepEqual([asked.again, asked.sc], [[1], sc]);
    for (const p of ps) if (p !== ps[1]) p.act({ t: 'again' }, asked.seq);
    await ps[0].state((v) => !v.lobby && v.phase !== 'over' && v.sc[0] + v.sc[1] === 0 && v.seq > 5 && v.wins[winner] === 1 && !v.again.length);
    for (const p of ps) p.send({ op: 'leave' });
  }
});

test('jogada fora da vez, repetida ou atrasada não vale', async () => {
  const [a, b] = await duel('2010');
  const first = a.view().turn === 0 ? a : b;
  const other = first === a ? b : a;
  await other.done(other.act({ t: 'play', i: 0 }));
  assert.equal(a.view().table.length, 0);
  await first.done(first.act({ t: 'play', i: 0 }, first.view().seq + 1));
  assert.equal(a.view().table.length, 0, 'seq diferente');
  const msg = first.act({ t: 'play', i: 0 });
  first.send(msg);
  first.send(msg);
  await other.state((v) => v.table.length === 1);
  await wait(50);
  assert.equal(first.view().counts[first.view().me], 2);
  for (const bad of [null, 'x', { t: 'play', i: -4 }, { t: 'hint', r: 'zz' }]) other.act(bad);
  await wait(50);
  assert.equal(first.view().seq, other.view().seq);
  for (const p of [a, b]) p.send({ op: 'leave' });
});

test('quem criou a mesa cai e volta para a mesma partida, com as mesmas cartas', async () => {
  const [a, b] = await duel('2020');
  const { hand, vira } = a.view();
  a.ws.terminate();
  await b.state((v) => v.gone?.includes(0) && v.bots[0]); // o computador entrou sozinho
  // outra aba do mesmo aparelho: reconhecido pelo cid
  const back = await client('2020', 9, { cid: 'cid1cid', name: 'J1' });
  const v = await back.state();
  assert.equal(v.me, 0);
  assert.equal(v.bots[0], false, 'o computador devolveu a cadeira');
  assert.deepEqual(v.vira, vira);
  assert.ok(v.hand.every((c) => hand.some((h) => T.power(v, h) === T.power(v, c) && h.s === c.s)));
  back.send({ op: 'leave' });
  await b.state((x) => x.gone.includes(0) && x.bots[0]);
  b.send({ op: 'leave' });
  await wait(30);
  assert.equal(await (await client('2020', 3)).err(), 'none');
});

test('aparelho que some sem se despedir é substituído pelo computador', async () => {
  const [a, b] = await duel('2025');
  a.mute = true; // a conexão continua aberta (e responde ao ping do WebSocket), mas a página sumiu
  await b.state((v) => v.gone.includes(0) && v.bots[0]);
  assert.ok(!b.view().gone.includes(1), 'quem responde fica');
  const back = await client('2025', 1);
  await b.state((v) => !v.gone.length && !v.bots[0]);
  back.send({ op: 'bye' }); // fechou a página
  await b.state((v) => v.gone.includes(0));
  b.send({ op: 'leave' });
});

test('todos caem: a mesa espera um tempo e depois some', async () => {
  const [a, b] = await duel('2030');
  a.ws.terminate(); b.ws.terminate();
  await wait(150);
  const back = await client('2030', 2);
  assert.equal((await back.state()).me, 1);
  back.ws.terminate();
  await wait(700);
  assert.equal(await (await client('2030', 2)).err(), 'none');
});

test('sala de espera: criador ausente guarda o lugar, depois o comando passa', async () => {
  const a = await client('2040', 1, { create: true, n: 4 });
  await a.state();
  a.act({ t: 'bot', seat: 3 });
  await a.state((v) => v.seats[3]?.bot);
  a.ws.terminate();
  const b = await client('2040', 2);
  await b.state((v) => v.seats[0]?.away);
  b.act({ t: 'bot', seat: 2 });
  b.act({ t: 'start' });
  await wait(30);
  assert.ok(b.view().lobby && b.view().seats[2] === null, 'só quem comanda mexe nas cadeiras');
  await b.state((v) => v.seats[0] === null && v.owner === v.me);
  const back = await client('2040', 1, { create: true, reopen: true, n: 4 });
  assert.equal((await back.state()).me, 0, 'voltou como participante');
  assert.equal(back.view().owner, 1);
  back.act({ t: 'sit', seat: 2 });
  await b.state((v) => v.seats[0] === null && v.seats[2]?.name === 'J1');
  for (const p of [back, b]) p.send({ op: 'leave' });
});

test('códigos: em uso, inexistente, mesa cheia e mesa livre de novo', async () => {
  const [a, b] = await duel('2050');
  assert.equal(await (await client('2050', 5, { create: true })).err(), 'taken');
  assert.equal(await (await client('2050', 6)).err(), 'full');
  assert.equal(await (await client('2051', 6)).err(), 'none');
  assert.equal(await (await client('../x', 6)).err(), 'bad_join');
  const seen = JSON.stringify(b.log);
  assert.ok(!seen.includes(id(1)) && !seen.includes('cid1cid'), 'credenciais dos outros são privadas');
  a.send({ op: 'leave' }); b.send({ op: 'leave' });
  await wait(30);
  const again = await client('2050', 5, { create: true });
  assert.equal((await again.state()).lobby, 1);
  again.send({ op: 'leave' });
});

test('cada jogador vê o baralho dos outros, e a troca no meio da partida chega para todos', async () => {
  const a = await client('2080', 1, { create: true, n: 2, deck: 'onca' });
  await a.state((v) => v.lobby);
  const b = await client('2080', 2, { deck: '"><img src=x>' });
  assert.deepEqual((await b.state((v) => !v.lobby)).decks, ['onca', ''], 'nome inválido vira o clássico');
  const { seq } = b.view();
  b.send({ op: 'act', a: { t: 'deck', d: 'chita' } });
  assert.equal((await a.state((v) => v.decks?.[1] === 'chita')).seq, seq, 'não conta como jogada');
  a.ws.terminate();
  await b.state((v) => v.gone.includes(0));
  assert.equal(b.view().decks[0], 'onca', 'o computador joga com o baralho de quem saiu');
  b.send({ op: 'leave' });
});

test('tempo esgotado: o computador joga só aquela vez, sem pedir truco', async () => {
  const a = await client('2060', 1, { create: true, n: 2, v: 'paulista' }, quick);
  await a.state((v) => v.lobby);
  const b = await client('2060', 2, {}, quick);
  const v0 = await b.state((v) => !v.lobby);
  const slow = v0.turn;
  assert.deepEqual(v0.clock.seats, [slow]);
  assert.ok(v0.clock.left > 0 && v0.clock.left <= 150);
  const v1 = await b.state((v) => v.late);
  assert.deepEqual(v1.late, [slow]);
  assert.equal(v1.table.length, 1);
  assert.equal(v1.pending, null);
  assert.ok(!v1.bots.some(Boolean), 'a cadeira continua da pessoa');
  assert.deepEqual(v1.clock.seats, [1 - slow], 'o tempo passa para o próximo');
  const next = slow === 0 ? b : a;
  next.act({ t: 'truco' });
  const v2 = await b.state((v) => v.pending);
  assert.deepEqual(v2.clock.seats, [slow]);
  const v3 = await b.state((v) => v.late && v.seq === v2.seq + 1);
  assert.ok(v3.level === 1 || v3.result.reason === 'correu', 'aceita ou corre, nunca aumenta');
});

test('revanche: quem sai não segura os outros, e o placar da noite continua', async () => {
  const [a, b] = await duel('2060');
  for (const p of [a, b]) p.ws.on('message', () => {
    const v = p.view();
    const act = v && !v.lobby && v.seq !== p.played && simple(v);
    if (act) { p.played = v.seq; p.act(act); }
  });
  for (const p of [a, b]) { const act = simple(p.view()); if (act) p.act(act); }
  await a.state((v) => v.phase === 'over');
  a.act({ t: 'again' });
  await b.state((v) => v.again?.includes(0));
  await wait(30);
  assert.equal(a.view().phase, 'over');
  b.send({ op: 'leave' });
  const v = await a.state((x) => x.gone?.includes(1) && x.phase !== 'over' && x.wins[0] + x.wins[1] === 1);
  assert.deepEqual(v.again, []);
  a.send({ op: 'leave' });
});

test('provocação chega a todos, só com frase da lista e sem repetir em seguida', async () => {
  const [a, b] = await duel('2070');
  const said = (p) => p.log.filter((m) => m.op === 'say');
  const { seq } = a.view();
  for (const k of [99, -1, '0', 'constructor', null, 1.5]) a.send({ op: 'act', a: { t: 'say', k } });
  a.send({ op: 'act', a: { t: 'say', k: 3 } });
  a.send({ op: 'act', a: { t: 'say', k: 4 } });
  await b.until((m) => m.op === 'say');
  await wait(30);
  for (const p of [a, b]) assert.deepEqual(said(p), [{ op: 'say', seat: 0, k: 3 }]);
  assert.equal(b.view().seq, seq, 'provocar não mexe na partida');
  for (const p of [a, b]) p.send({ op: 'leave' });
});
