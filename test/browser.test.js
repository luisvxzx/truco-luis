import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { start } from '../server.js';

let app, browser, url;
before(async () => {
  app = await start({ host: '127.0.0.1', tables: { graceMs: 300 } });
  url = `http://127.0.0.1:${app.port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});
after(async () => { await browser?.close(); await app?.close(); });

async function player(name, path = '/', init) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  if (init) await ctx.addInitScript(init);
  if (name) await ctx.addInitScript((n) => { if (location.host) localStorage.setItem('truco.n', n); }, name);
  const page = await ctx.newPage();
  page.errors = [];
  page.views = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.sockets = 0;
  page.on('websocket', () => { page.sockets += 1; });
  page.on('websocket', (ws) => ws.on('framereceived', (f) => {
    const m = JSON.parse(f.payload);
    if (m.op === 'st') page.views.push(m.view);
  }));
  await page.goto(url + path);
  return page;
}
// Cada página recebe a sua visão no seu tempo: espera a última cumprir a condição.
async function seen(page, fn) {
  for (let i = 0; i < 200; i++) {
    const v = page.views.at(-1);
    if (v && fn(v)) return;
    await page.waitForTimeout(25);
  }
  assert.fail('visão não chegou: ' + fn);
}
async function open(host, four) {
  await host.click(four ? '#n4' : '#n2');
  await host.click('#btnCreate');
  return host.textContent('.codebig');
}

test('convite por link: com nome entra direto, sem nome só pede o nome', async () => {
  const host = await player('Dona');
  const code = await open(host, false);
  await host.evaluate(() => { window.open = (u) => { window.opened = u; }; });
  await host.click('#wInvite');
  const invite = new URL(await host.evaluate(() => window.opened));
  assert.equal(invite.host, 'wa.me');
  assert.ok(invite.searchParams.get('text').includes(`${url}/?mesa=${code}`));

  const novo = await player('', `/?mesa=${code}`);
  await novo.waitForFunction(() => document.getElementById('netNote').textContent.includes('convidado'));
  assert.equal(await novo.inputValue('#code'), code);
  await novo.fill('#nick', 'Beto');
  await novo.press('#nick', 'Enter');
  await novo.waitForSelector('#hand .card');
  await host.waitForSelector('#hand .card');
  assert.match(await host.textContent('#topWho'), /Beto/);

  await novo.reload(); // recarregar pelo link volta para a partida
  await novo.waitForSelector('#hand .card');
  await novo.click('#btnMenu');
  await novo.click('#sLeave');
  assert.equal(new URL(novo.url()).search, '');
  assert.deepEqual([...host.errors, ...novo.errors], []);
});

test('duplas: ninguém recebe cartas alheias, e quem volta retoma a cadeira', async () => {
  const host = await player('Dona');
  const code = await open(host, true);
  const guests = [];
  for (const n of ['Ana', 'Beto', 'Caio']) {
    const p = await player(n, `/?mesa=${code}`);
    await p.waitForSelector('.seat.you');
    guests.push(p);
  }
  await host.click('#wStart');
  for (const p of guests) await p.waitForSelector('#hand .card');
  for (const p of guests) {
    const hands = p.views.filter((v) => v.hand);
    assert.ok(hands.length && new Set(hands.map((v) => v.me)).size === 1);
  }

  const [ana] = guests;
  await ana.goto('about:blank');
  await host.waitForFunction(() => document.getElementById('banner').textContent.includes('Ana'));
  await seen(guests[1], (v) => v.bots?.filter(Boolean).length === 1);
  await ana.goto(`${url}/?mesa=${code}`);
  await ana.waitForSelector('#hand .card');
  await seen(ana, (v) => v.bots?.every((b) => !b)); // o computador devolveu a cadeira
  await host.waitForFunction(() => document.getElementById('banner').textContent.includes('Ana voltou'));
  assert.deepEqual([host, ...guests].flatMap((p) => p.errors), []);
});

test('se o código sorteado já tem mesa, a segunda ganha outro', async () => {
  const seq = () => { const r = Math.random; const fixed = [0.5]; window.fix = () => { Math.random = () => (fixed.length ? fixed.pop() : r()); }; };
  const codes = [];
  for (const n of ['Um', 'Dois']) {
    const p = await player(n, '/', seq);
    await p.waitForFunction(() => !document.getElementById('btnCreate').disabled);
    await p.evaluate(() => window.fix());
    codes.push(await open(p, false));
  }
  assert.equal(codes[0], '5500');
  assert.notEqual(codes[1], '5500');
});

test('o parceiro computador opina pelas cartas que tem', async () => {
  const weak = [{ r: 0, s: 0 }, { r: 1, s: 0 }, { r: 2, s: 0 }];
  const strong = [{ r: 0, s: 3 }, { r: 3, s: 2 }, { r: 9, s: 0 }];
  const good = [{ r: 9, s: 0 }, { r: 8, s: 0 }, { r: 0, s: 0 }];
  for (const [hand, answer] of [[weak, 'correr'], [good, 'aceitar'], [strong, 'pedir Seis']]) {
    const p = await player('Dona');
    await p.evaluate((h) => {
      const T = window.Truco, { newGame, bot } = T;
      T.newGame = (...a) => { const G = newGame(...a); G.hands[2] = h; return G; };
      T.bot = (G, seat) => (seat === 1 && !G.pending ? { t: 'truco' } : bot(G, seat, () => 0.99));
    }, hand);
    await p.click('#vMin');
    await p.click('#n4');
    await p.click('#btnBot');
    await p.locator('#hand .card').first().click();
    await p.click('[data-a=play]');
    await p.click('[data-h=ask]');
    await p.waitForFunction(() => document.getElementById('advice').textContent.includes('acha que devemos'));
    assert.ok((await p.textContent('#advice')).includes(answer));
  }
});

test('quem criou a mesa recarrega e a partida continua', async () => {
  const host = await player('Dona', '/', () => {
    const { WebSocket: WS } = window;
    window.WebSocket = class extends WS { constructor(...a) { super(...a); window.lastSocket = this; } };
  });
  const code = await open(host, false);
  const ana = await player('Ana', `/?mesa=${code}`);
  await ana.waitForSelector('#hand .card');
  await host.waitForSelector('#hand .card');
  const hand = await host.textContent('#hand');
  await host.reload();
  await host.waitForSelector('#hand .card');
  assert.equal(await host.textContent('#hand'), hand);

  // joga uma carta de cada lado
  const first = host.views.at(-1).turn === 0 ? host : ana;
  const second = first === host ? ana : host;
  for (const p of [first, second]) {
    await p.locator('#hand .card:not(:disabled)').first().click();
    await p.click('[data-a=play]:not(:disabled)');
    await p.waitForFunction(() => document.querySelectorAll('#hand .card').length === 2);
  }

  // conexão cai sem recarregar: avisa e volta sozinha
  const joins = host.sockets;
  await host.evaluate(() => window.lastSocket.close());
  await host.waitForFunction(() => document.getElementById('banner').textContent.includes('Sua conexão caiu'));
  await host.waitForFunction(() => document.getElementById('banner').classList.contains('hide'));
  assert.equal(host.sockets, joins + 1);

  await host.click('#btnMenu');
  await host.click('#sLeave');
  await ana.waitForFunction(() => document.getElementById('banner').textContent.includes('Dona'));
  assert.deepEqual([...host.errors, ...ana.errors], []);
});

test('no fim da mão as cartas que sobraram só aparecem no treino', async () => {
  const others = '#topCards .card, #sideL .card, #sideR .card';
  const ended = (p) => p.waitForFunction(() => document.getElementById('status').textContent.includes('levou'));

  const solo = await player('Dona');
  await solo.evaluate(() => {
    window.Truco.bot = (G) => (G.pending ? { t: 'resp', r: 'run' } : { t: 'play', i: 0 });
  });
  await solo.click('#n4');
  await solo.click('#btnBot');
  await solo.click('[data-a=truco]:not(:disabled)');
  await ended(solo);
  assert.ok(await solo.locator(others).count() > 0);
  assert.equal(await solo.locator(others).and(solo.locator('.back')).count(), 0);

  const host = await player('Dona');
  const ana = await player('Ana', `/?mesa=${await open(host, false)}`);
  await ana.waitForSelector('#hand .card');
  await host.waitForSelector('#hand .card');
  const [first, second] = host.views.at(-1).turn === 0 ? [host, ana] : [ana, host];
  await first.click('[data-a=truco]:not(:disabled)');
  await second.click('[data-a=run]');
  for (const p of [host, ana]) {
    await ended(p);
    assert.equal(await p.locator('#topCards .card.back').count(), 3);
  }
});

test('baralho escolhido: aparece para os outros, pode ser trocado na partida e fica salvo', async () => {
  const host = await player('Dona');
  await host.click('#decks [data-d=onca]');
  assert.equal(await host.locator('#fan .card.d-onca').count(), 3);
  const ana = await player('Ana', `/?mesa=${await open(host, false)}`);
  await ana.waitForSelector('#hand .card');
  await host.waitForSelector('#hand .card.d-onca');
  assert.equal(await ana.locator('#topCards .card.back.d-onca').count(), 3);
  assert.equal(await host.locator('#topCards .card[class*=" d-"]').count(), 0, 'Ana ficou no clássico');

  await ana.click('#btnMenu');
  await ana.click('#sDecks [data-d=cordel]');
  await ana.click('#sClose');
  await host.waitForSelector('#topCards .card.d-cordel');

  const [first, mine] = host.views.at(-1).turn === 0 ? [host, 'onca'] : [ana, 'cordel'];
  await first.locator('#hand .card').first().click();
  await first.click('[data-a=play]:not(:disabled)');
  for (const p of [host, ana]) await p.waitForSelector(`#cross .card.d-${mine}`);

  await ana.reload();
  await ana.waitForSelector('#hand .card.d-cordel');
  assert.deepEqual([...host.errors, ...ana.errors], []);
});

// Anota em window.played o nome de cada som que a página toca.
async function spySounds(p) {
  await p.evaluate(async () => {
    window.played = [];
    window.sizes = {};
    for (const n of ['carta', 'manilha']) window.sizes[n] = (await (await fetch(`sons/${n}.mp3`)).arrayBuffer()).byteLength;
    let making = '';
    for (const [k, make] of Object.entries(window.TrucoSounds)) {
      window.TrucoSounds[k] = (sr, arg) => { making = k + arg; return make(sr, arg); };
    }
    const { createBuffer } = BaseAudioContext.prototype, { start } = AudioBufferSourceNode.prototype;
    BaseAudioContext.prototype.createBuffer = function (...a) {
      const b = createBuffer.apply(this, a);
      b.sound = making; making = '';
      return b;
    };
    const { decodeAudioData } = BaseAudioContext.prototype;
    BaseAudioContext.prototype.decodeAudioData = function (data, ok, fail) {
      const sound = data.byteLength === window.sizes.manilha ? 'manilha' : 'carta';
      return decodeAudioData.call(this, data, (b) => { b.sound = sound; window.ready = (window.ready || 0) + 1; ok(b); }, fail);
    };
    AudioBufferSourceNode.prototype.start = function (...a) {
      if (this.buffer.sound) window.played.push(this.buffer.sound);
      return start.apply(this, a);
    };
  });
}

test('manilha tem som próprio, mas coberta soa como carta comum', async () => {
  const p = await player('Dona');
  await spySounds(p);
  await p.evaluate(() => {
    const T = window.Truco, { newGame } = T;
    T.newGame = (...a) => {
      const G = newGame(...a);
      G.turn = 0;
      G.vira = { r: 0, s: 0 }; G.man = 1; // manilha: 5
      G.hands = [[{ r: 2, s: 0 }, { r: 2, s: 1 }, { r: 2, s: 2 }], [{ r: 1, s: 3 }, { r: 1, s: 2 }, { r: 1, s: 1 }]];
      return G;
    };
    T.bot = (G) => ({ t: 'play', i: 0, down: G.rounds.length > 0 });
  });
  await p.click('#btnBot');
  await p.waitForFunction(() => window.ready === 2);
  await p.locator('#hand .card:not([disabled])').first().click();
  await p.click('[data-a=play]:not([disabled])');
  await p.waitForFunction(() => window.played.length === 3);
  assert.deepEqual(await p.evaluate(() => window.played), ['carta', 'manilha', 'carta']);
  assert.ok(await p.locator('#cross .card.back').count());
  assert.deepEqual(p.errors, []);
});

test('cada momento da mesa toca o seu som, e o mudo cala tudo', async () => {
  const p = await player('Dona');
  await spySounds(p);
  await p.evaluate(() => {
    const T = window.Truco, { newGame } = T;
    T.newGame = (...a) => { const G = newGame(...a); G.turn = 0;
      G.vira = { r: 0, s: 0 }; G.man = 1; // manilha: 5
      G.hands = [[{ r: 1, s: 3 }, { r: 2, s: 0 }, { r: 2, s: 1 }], [{ r: 3, s: 0 }, { r: 3, s: 1 }, { r: 3, s: 2 }]];
      return G;
    };
    // O adversário aceita o truco, pede seis e depois corre do nove.
    T.bot = (G, seat) => {
      if (!G.pending) return G.level === 1 && !window.plain ? { t: 'truco' } : { t: 'play', i: 0 };
      return { t: 'resp', r: G.pending.to === 1 ? 'ok' : 'run' };
    };
  });
  await p.click('#btnBot');
  await p.waitForFunction(() => window.ready === 2);
  await p.click('[data-a=truco]:not([disabled])');
  await p.waitForFunction(() => window.played.includes('accept0'));
  await p.locator('#hand .card:not([disabled])').first().click();
  await p.click('[data-a=play]:not([disabled])');
  await p.waitForFunction(() => window.played.includes('call1'));
  await p.click('[data-a=up]');
  await p.waitForFunction(() => window.played.includes('fold0'));
  const played = await p.evaluate(() => window.played);
  assert.deepEqual(played, ['call0', 'accept0', 'manilha', 'call1', 'call2', 'fold0']);

  await p.click('#btnMute');
  await p.evaluate(() => { window.played = []; });
  await p.click('[data-a=truco]:not([disabled])');
  await p.waitForFunction(() => document.getElementById('flash').textContent.includes('Aceito'));
  assert.deepEqual(await p.evaluate(() => window.played), []);
  assert.deepEqual(p.errors, []);
});

test('som no iPhone: libera ao soltar o dedo, toca no silencioso e descansa fora da tela', async () => {
  const p = await player('Dona');
  const seen = await p.evaluate(async () => {
    const session = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true });
    const states = [];
    const { resume, suspend } = AudioContext.prototype;
    AudioContext.prototype.resume = function () { states.push('resume'); return resume.call(this); };
    AudioContext.prototype.suspend = function () { states.push('suspend'); return suspend.call(this); };
    const fire = (type) => document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch' }));
    const out = {};
    const mute = document.getElementById('btnMute');
    mute.click(); out.mutedType = session.type;
    mute.click(); out.type = session.type;
    const hide = (v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
    hide(true); await new Promise((r) => setTimeout(r, 300));
    states.length = 0;
    fire('pointerdown'); out.down = states.length;
    fire('pointerup'); out.up = states.includes('resume');
    await new Promise((r) => setTimeout(r, 300));
    states.length = 0;
    hide(true); out.hidden = states.includes('suspend');
    await new Promise((r) => setTimeout(r, 300));
    hide(false); out.back = states.includes('resume');
    return out;
  });
  assert.deepEqual(seen, { mutedType: 'ambient', type: 'playback', down: 0, up: true, hidden: true, back: true });
  assert.deepEqual(p.errors, []);
});

test('carta coberta e tempo da jogada na mesa online', async () => {
  const host = await player('Dona');
  await host.click('#decks [data-d=onca]');
  const ana = await player('Ana', `/?mesa=${await open(host, false)}`);
  const pages = [host, ana];
  for (const p of pages) await p.waitForSelector('#hand .card');
  const turn = async (count) => {
    for (const p of pages) await p.waitForFunction((n) => document.querySelectorAll('#hand .card').length + document.querySelectorAll('#topCards .card').length === n, count);
    await Promise.race(pages.map((p) => p.waitForSelector('#hand .card:not(:disabled)')));
    return await host.locator('#hand .card:not(:disabled)').count() ? [host, ana] : [ana, host];
  };
  let [now, other] = await turn(6);
  assert.match(await now.textContent('#mine .clk'), /^(30|2\d) s$/);
  assert.match(await other.textContent('#topWho .clk'), /^(30|2\d) s$/);
  assert.equal(await now.locator('[data-a=cover]').count(), 0, 'na primeira rodada não aparece');
  for (const left of [5, 4]) {
    await now.locator('#hand .card').first().click();
    await now.click('[data-a=play]');
    [now, other] = await turn(left);
  }
  await now.locator('#hand .card').first().click();
  await now.click('[data-a=cover]');
  for (const p of pages) await p.waitForSelector(`#cross .card.back${now === host ? '.d-onca' : ':not([class*=" d-"])'}`); // o verso é do baralho de quem cobriu
  for (const p of pages) assert.deepEqual(p.views.at(-1).table.map((t) => t.c), [{ h: 1 }]);
  assert.deepEqual(pages.flatMap((p) => p.errors), []);
});

test('tempo esgotado: avisa e devolve a vez', async () => {
  const quick = await start({ host: '127.0.0.1', tables: { turnMs: 1500 } });
  try {
    const host = await player('Dona');
    await host.goto(`http://127.0.0.1:${quick.port}/`);
    const code = await open(host, false);
    const ana = await player('Ana');
    await ana.goto(`http://127.0.0.1:${quick.port}/?mesa=${code}`);
    for (const p of [host, ana]) await p.waitForFunction(() => document.getElementById('banner').textContent.includes('O tempo acabou'));
    assert.deepEqual([...host.errors, ...ana.errors], []);
  } finally { await quick.close(); }
});

test('provocar durante a partida e jogar a revanche', async () => {
  const host = await player('Dona');
  const ana = await player('Ana', `/?mesa=${await open(host, false)}`);
  await ana.waitForSelector('#hand .card');
  await host.waitForSelector('#hand .card');
  await host.click('#btnSay');
  await host.click('#says button:first-child');
  assert.equal(await ana.textContent('.bubble.t'), 'Tá com medo?');
  assert.equal(await host.textContent('.bubble.b'), 'Tá com medo?');
  assert.ok(await host.isHidden('#says') && await host.isDisabled('#btnSay'));

  // pedidos até o doze: quem leva a mão leva a partida
  const [first, second] = host.views.at(-1).turn === 0 ? [host, ana] : [ana, host];
  await first.click('[data-a=truco]:not(:disabled)');
  await second.click('[data-a=up]:not(:disabled)');
  await first.click('[data-a=up]:not(:disabled)');
  await second.click('[data-a=up]:not(:disabled)');
  await first.click('[data-a=ok]:not(:disabled)');
  const over = (p) => p.locator('#wAgain').isVisible();
  while (!(await over(host) && await over(ana))) {
    for (const p of [host, ana]) {
      const v = p.views.at(-1);
      if (v.phase === 'play' && v.turn === v.me && !(await over(p))) {
        await p.locator('#hand .card:not(:disabled)').first().click({ timeout: 500 }).catch(() => {});
        await p.click('[data-a=play]:not(:disabled)', { timeout: 500 }).catch(() => {});
      }
    }
    await host.waitForTimeout(100);
  }
  await host.click('#wAgain');
  await ana.waitForFunction(() => document.getElementById('wait').textContent.includes('Dona quer revanche!'));
  assert.ok(await host.isDisabled('#wAgain'));
  await ana.click('#wSay');
  await ana.click('#says button:nth-child(8)');
  await host.waitForSelector('.bubble.theirs');
  await ana.click('#wAgain');
  for (const p of [host, ana]) {
    await p.waitForSelector('#wait', { state: 'hidden' });
    assert.match(await p.textContent('#scoreSub'), /noite (1 × 0|0 × 1)/);
    assert.equal(await p.textContent('#scoreTxt'), '0 × 0');
  }
  assert.deepEqual([...host.errors, ...ana.errors], []);
});
