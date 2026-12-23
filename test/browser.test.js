import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { start } from '../server.js';

let app, browser, url;
before(async () => {
  app = await start({ host: '127.0.0.1', graceMs: 300 });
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
  page.on('websocket', (ws) => ws.on('framereceived', (f) => {
    const m = JSON.parse(f.payload);
    if (m.event === 'st' && m.data.view) page.views.push(m.data.view);
  }));
  await page.goto(url + path);
  return page;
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
  await host.click('#btnMenu');
  await host.click('[data-sub]');
  await guests[1].waitForTimeout(300);
  assert.equal(guests[1].views.at(-1).bots.filter(Boolean).length, 1);
  await ana.goto(`${url}/?mesa=${code}`);
  await ana.waitForSelector('#hand .card');
  assert.ok(ana.views.at(-1).bots.every((b) => !b), 'o computador devolveu a cadeira');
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
