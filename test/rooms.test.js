import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { start } from '../server.js';

let app;
before(async () => { app = await start({ host: '127.0.0.1', graceMs: 60, emptyMs: 60 }); });
after(() => app.close());

const id = (n) => String(n).padStart(16, '0');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function client(room, peer, extra = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const log = [];
  ws.on('message', (raw) => log.push(JSON.parse(raw)));
  await new Promise((r) => ws.once('open', r));
  const send = (o) => ws.send(JSON.stringify(o));
  send({ op: 'join', room, peer, ...extra });
  const until = async (fn) => {
    for (let i = 0; i < 200; i++) { const m = log.findLast(fn); if (m) return m; await wait(10); }
    throw new Error('mensagem não chegou');
  };
  return { ws, log, send, until };
}

async function table(room) {
  const host = await client(room, id(1), { create: true, presence: { r: 'h', n: 'Dona' } });
  await host.until((m) => m.op === 'hello');
  const a = await client(room, id(2), { presence: { r: 'g', n: 'A', cid: 'cidaaaa' } });
  const b = await client(room, id(3), { presence: { r: 'g', n: 'B', cid: 'cidbbbb' } });
  const list = await host.until((m) => m.op === 'peers' && m.peers.filter((p) => p.presence).length === 3);
  await b.until((m) => m.op === 'hello');
  const pub = (n) => list.peers.find((p) => p.presence.n === n).peer;
  return { host, a, b, pub };
}

test('cada visão da partida chega só ao dono da cadeira', async () => {
  const { host, a, b, pub } = await table('truco-1001');
  host.send({ op: 'emit', event: 'st', data: { gp: pub('A'), view: { hand: 'de A' } } });
  host.send({ op: 'emit', event: 'st', data: { gp: pub('B'), view: { hand: 'de B' } } });
  const got = await b.until((m) => m.event === 'st');
  await a.until((m) => m.event === 'st');
  assert.equal(got.data.view.hand, 'de B');
  assert.equal(got.data.gp, id(3), 'o convidado reconhece o próprio id');
  assert.equal(a.log.filter((m) => m.event === 'st').length, 1);
  assert.equal(b.log.filter((m) => m.event === 'st').length, 1);
});

test('convidado não vê id nem cid dos outros, e não se passa por anfitrião', async () => {
  const { host, a, b, pub } = await table('truco-1002');
  const seen = JSON.stringify(b.log);
  assert.ok(!seen.includes(id(1)) && !seen.includes(id(2)), 'ids privados');
  assert.ok(!seen.includes('cidaaaa'), 'cid privado');
  b.send({ op: 'presence', presence: { r: 'h', n: 'Falso' }, req: 7 });
  await b.until((m) => m.op === 'presence_ok' && m.req === 7);
  b.send({ op: 'emit', event: 'st', data: { gp: pub('A'), view: {} } });
  a.send({ op: 'emit', event: 'act', data: { id: 1, a: { t: 'truco' } } });
  const act = await host.until((m) => m.event === 'act');
  assert.equal(act.from, pub('A'));
  await wait(50);
  assert.ok(!a.log.some((m) => m.event === 'st'), 'só o anfitrião manda a partida');
  assert.ok(!b.log.some((m) => m.event === 'act'), 'jogadas só para o anfitrião');
});

test('código em uso é recusado; livre de novo depois que a mesa esvazia', async () => {
  const one = await client('truco-1003', id(1), { create: true });
  await one.until((m) => m.op === 'hello');
  const two = await client('truco-1003', id(2), { create: true });
  assert.equal((await two.until((m) => m.op === 'err')).code, 'taken');
  one.send({ op: 'leave' });
  await wait(200);
  const three = await client('truco-1003', id(3), { create: true });
  await three.until((m) => m.op === 'hello');
});

test('anfitrião que caiu volta para a própria mesa', async () => {
  const { host, a, pub } = await table('truco-1004');
  const pubA = pub('A');
  host.ws.terminate();
  await wait(150);
  const back = await client('truco-1004', id(1), { presence: { r: 'h', n: 'Dona' } });
  await back.until((m) => m.op === 'hello');
  back.send({ op: 'emit', event: 'st', data: { gp: pubA, view: 1 } });
  await a.until((m) => m.event === 'st');
});
