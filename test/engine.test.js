import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/engine.js';

const T = globalThis.Truco;
const c = (r, s) => ({ r: T.RANKS.indexOf(r), s: T.SUITS.indexOf(s) });

test('força das manilhas no paulista e no mineiro', () => {
  const paulista = { v: 'paulista', man: T.RANKS.indexOf('5') };
  const p = (r, s) => T.power(paulista, c(r, s));
  assert.ok(p('5', '♣') > p('5', '♥') && p('5', '♥') > p('5', '♠') && p('5', '♠') > p('5', '♦'));
  assert.ok(p('5', '♦') > p('3', '♣'));
  const mineiro = { v: 'mineiro', man: -1 };
  const m = (r, s) => T.power(mineiro, c(r, s));
  assert.ok(m('4', '♣') > m('7', '♥') && m('7', '♥') > m('A', '♠') && m('A', '♠') > m('7', '♦'));
  assert.ok(m('7', '♦') > m('3', '♣'));
});

test('quem leva a mão, com empates', () => {
  assert.equal(T.handWinner([0]), null);
  assert.equal(T.handWinner([0, 0]), 0);
  assert.equal(T.handWinner([-1, 1]), 1);
  assert.equal(T.handWinner([1, -1]), 1);
  assert.equal(T.handWinner([0, 1]), null);
  assert.equal(T.handWinner([0, 1, -1]), 0);
  assert.equal(T.handWinner([-1, -1, -1]), -1);
});

test('correr do truco dá o valor que a mão já tinha', () => {
  const G = T.newGame('paulista', [], 2);
  const p = G.turn;
  assert.ok(T.act(G, p, { t: 'truco' }));
  assert.equal(T.act(G, p, { t: 'resp', r: 'ok' }), false, 'quem pediu não responde');
  assert.ok(T.act(G, 1 - p, { t: 'resp', r: 'run' }));
  assert.equal(G.sc[p % 2], 1);
});

test('a visão de cada cadeira não traz a mão dos outros, nem no fim da mão', () => {
  const G = T.newGame('paulista', [], 4);
  const check = () => {
    const v = T.view(G, 1);
    assert.deepEqual(v.hand, G.hands[1]);
    const seen = JSON.stringify(v);
    for (const p of [0, 2, 3]) for (const card of G.hands[p]) {
      const same = (x) => x && x.r === card.r && x.s === card.s;
      assert.ok(!same(v.vira) && !seen.includes(JSON.stringify(card)), 'carta alheia na visão');
    }
  };
  check();
  const p = G.turn;
  T.act(G, p, { t: 'truco' });
  T.act(G, (p + 1) % 4, { t: 'resp', r: 'run' });
  assert.equal(G.phase, 'handover');
  check();
  G.sc = [11, 0];
  G.phase = 'over';
  check();
});

test('partidas entre computadores terminam sem jogada inválida', () => {
  for (const variant of ['paulista', 'mineiro']) for (const n of [2, 4]) for (let g = 0; g < 200; g++) {
    const G = T.newGame(variant, [], n, null, Array(n).fill(true));
    let steps = 0;
    while (G.phase !== 'over') {
      assert.ok(++steps < 5000, 'partida travou');
      const p = T.botTurn(G);
      assert.ok(p >= 0 ? T.act(G, p, T.bot(G, p)) : T.advance(G));
    }
    assert.equal(G.sc[G.winner], 12);
  }
});

test('o parceiro só aconselha a ir com carta forte, sem sorteio', () => {
  // mineiro: zap é o 4 de paus, copas o 7 de copas; a cadeira 1 pede e a 2 aconselha
  const ask = (hand, { rounds = [], table = [], to = 1 } = {}) => {
    const G = T.newGame('mineiro', [], 4);
    Object.assign(G, { rounds, table, pending: { by: 1, team: 1, to } });
    G.hands[2] = hand;
    const seen = new Set(Array.from({ length: 50 }, () => T.advise(G, 2)));
    assert.equal(seen.size, 1, 'mesma situação, mesmo conselho');
    return [...seen][0];
  };
  const zap = c('4', '♣'), copas = c('7', '♥'), ouros = c('7', '♦');
  const junk = [c('4', '♦'), c('5', '♦'), c('6', '♦')];
  assert.equal(ask(junk), 'run');
  assert.equal(ask([c('J', '♦'), c('J', '♠'), c('4', '♦')]), 'run', 'dois valetes não bastam');
  assert.equal(ask([c('3', '♦'), c('2', '♦'), c('4', '♦')]), 'ok');
  assert.equal(ask([zap, copas, c('4', '♦')]), 'up');
  assert.equal(ask([zap, copas, c('4', '♦')], { to: 4 }), 'ok', 'depois do doze não há aumento');
  assert.equal(ask([c('4', '♦'), c('6', '♦')], { rounds: [0] }), 'run', 'ganhar a primeira não basta sem carta');
  assert.equal(ask([c('3', '♦'), c('4', '♦')], { rounds: [0] }), 'ok');
  assert.equal(ask([ouros, c('4', '♦')], { rounds: [1] }), 'run', 'precisa ganhar as duas e só tem uma carta');
  assert.equal(ask([c('3', '♦')], { rounds: [0, 1], table: [{ p: 1, c: zap }] }), 'run', 'a mesa já está perdida');
  assert.equal(ask([], { rounds: [0, 1], table: [{ p: 1, c: ouros }, { p: 2, c: zap }] }), 'up', 'a carta dele já ganha a mesa');
});

test('carta coberta: só da segunda rodada em diante, perde para qualquer outra e fica em segredo', () => {
  const G = T.newGame('mineiro', [], 2, null, []);
  G.hands = [[c('5', '♦'), c('4', '♣'), c('3', '♦')], [c('6', '♦'), c('4', '♦'), c('5', '♠')]];
  G.turn = 0;
  assert.equal(T.act(G, 0, { t: 'play', i: 0, down: true }), false, 'na primeira rodada não vale');
  assert.equal(G.hands[0].length, 3);
  T.act(G, 0, { t: 'play', i: 0 });
  T.act(G, 1, { t: 'play', i: 0 });
  T.advance(G);
  assert.equal(T.view(G, 1).canCover, true);
  T.act(G, 1, { t: 'play', i: 0 }); // 4 de ouros, a mais fraca
  assert.ok(T.act(G, 0, { t: 'play', i: 0, down: true })); // o zap, coberto
  assert.equal(G.roundW, 1);
  T.advance(G);
  assert.equal(G.sc[1], 2);
  for (const p of [0, 1]) assert.ok(!JSON.stringify(T.view(G, p, true)).includes(JSON.stringify(c('4', '♣'))), 'nem no treino');
});

test('todas cobertas empatam a rodada; na mão de ferro não se cobre', () => {
  const G = T.newGame('paulista', [], 4);
  G.rounds = [0];
  for (let k = 0; k < 4; k++) assert.ok(T.act(G, G.turn, { t: 'play', i: 0, down: true }));
  assert.equal(G.roundW, -1);
  const F = T.newGame('paulista', [], 2);
  Object.assign(F, { ferro: true, rounds: [0] });
  assert.equal(T.act(F, F.turn, { t: 'play', i: 0, down: true }), false);
});
