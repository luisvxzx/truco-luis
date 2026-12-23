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
