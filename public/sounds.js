/* Efeitos sonoros do jogo. Tudo é calculado aqui, sem arquivos de áudio:
   cada função devolve as amostras prontas, que a página guarda e toca. */
(function (root) {
  const TAU = Math.PI * 2;
  const semi = (n) => Math.pow(2, n / 12);

  // --- ferramentas ---
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2147483648 - 1; };
  }
  function canvas(sr, seconds) {
    const n = Math.ceil(sr * seconds);
    return { sr, n, d: new Float32Array(n) };
  }
  // Ruído passado por um filtro de banda que desliza de f0 a f1; env recebe o tempo em segundos.
  function noise(o, at, dur, f0, f1, q, env, seed) {
    const r = rng(seed), start = Math.floor(at * o.sr), len = Math.floor(dur * o.sr);
    let low = 0, band = 0;
    for (let i = 0; i < len && start + i < o.n; i++) {
      const t = i / o.sr;
      const f = 2 * Math.sin(Math.PI * Math.min(0.16, f0 * Math.pow(f1 / f0, i / len) / o.sr));
      low += f * band;
      band += f * (r() - low - q * band);
      o.d[start + i] += band * env(t);
    }
  }
  // Som de batida: tons que somem rápido, com a altura caindo um pouco no começo.
  function thump(o, at, tones, drop) {
    const start = Math.floor(at * o.sr);
    for (const [freq, amp, decay] of tones) {
      const len = Math.min(o.n - start, Math.floor(decay * 7 * o.sr));
      let ph = 0;
      for (let i = 0; i < len; i++) {
        const t = i / o.sr;
        ph += TAU * freq * (1 + drop * Math.exp(-t / 0.018)) / o.sr;
        o.d[start + i] += Math.sin(ph) * amp * Math.min(1, t / 0.0008) * Math.exp(-t / decay);
      }
    }
  }
  // Metal (trompete, trombone): harmônicos que abrem no ataque; bend muda a altura no tempo.
  function brass(o, at, dur, freq, amp, bright, bend) {
    const start = Math.floor(at * o.sr), len = Math.floor((dur + 0.12) * o.sr);
    for (const det of [-0.004, 0.003]) {
      let ph = 0;
      for (let i = 0; i < len && start + i < o.n; i++) {
        const t = i / o.sr;
        const vib = 1 + 0.006 * Math.sin(TAU * 5.6 * t) * Math.min(1, t / 0.3);
        const f = freq * (1 + det) * vib * (bend ? bend(t) : 1);
        ph += TAU * f / o.sr;
        const open = Math.min(1, t / 0.035) * (0.55 + 0.45 * Math.exp(-t / 0.25));
        const env = Math.min(1, t / 0.014) * (t > dur ? Math.exp(-(t - dur) / 0.03) : 1);
        // sin(h·ph) sai do harmônico anterior, sem recalcular o seno: fica leve no celular.
        const c = 2 * Math.cos(ph), fall = Math.exp(-1 / (1 + bright * open));
        let s = 0, prev = 0, cur = Math.sin(ph), g = fall;
        for (let h = 1; h <= 12 && h * f < o.sr * 0.42; h++) {
          s += cur * g / h;
          const next = c * cur - prev;
          prev = cur; cur = next; g *= fall;
        }
        o.d[start + i] += s * env * amp;
      }
    }
  }
  function room(o, mix, decay) {
    const wet = new Float32Array(o.n);
    for (const ms of [29.7, 37.1, 41.1, 43.7]) {
      const len = Math.floor(ms / 1000 * o.sr), buf = new Float32Array(len), g = Math.pow(0.001, ms / 1000 / decay);
      let k = 0, lp = 0;
      for (let i = 0; i < o.n; i++) {
        const y = buf[k];
        lp += 0.45 * (y - lp);
        buf[k] = o.d[i] + lp * g;
        wet[i] += y * 0.25;
        k = (k + 1) % len;
      }
    }
    for (let i = 0; i < o.n; i++) o.d[i] += wet[i] * mix;
  }
  // Satura de leve, acerta o volume e apaga o fim para não estalar.
  function finish(o, peak, drive) {
    let max = 1e-9;
    for (const x of o.d) max = Math.max(max, Math.abs(x));
    const k = drive / max, top = Math.tanh(drive), fade = Math.floor(o.sr * 0.04);
    for (let i = 0; i < o.n; i++) o.d[i] = Math.tanh(o.d[i] * k) / top * peak * Math.min(1, (o.n - 1 - i) / fade);
    return o.d;
  }

  // --- peças ---
  const swell = (peak, amp) => (t) => amp * (t < peak ? Math.pow(t / peak, 2) : Math.exp(-(t - peak) / 0.02));
  const decay = (tau, amp) => (t) => amp * Math.min(1, t / 0.0006) * Math.exp(-t / tau);
  function woodHit(o, at, amp, seed) {
    noise(o, at, 0.05, 3200, 1500, 0.9, decay(0.007, amp * 1.3), seed);
    thump(o, at, [[118, amp, 0.075], [236, amp * 0.8, 0.045], [415, amp * 0.5, 0.026], [690, amp * 0.25, 0.014]], 0.5);
  }
  function drum(o, at, amp, tune, seed) {
    noise(o, at, 0.12, 2400, 700, 1, decay(0.02, amp * 0.9), seed);
    thump(o, at, [[82 * tune, amp, 0.2], [164 * tune, amp * 0.75, 0.12], [262 * tune, amp * 0.4, 0.07], [395 * tune, amp * 0.22, 0.045]], 0.9);
  }

  // Carta: desliza no ar, estala e bate na madeira. take muda um pouco cada jogada.
  function card(sr, take) {
    const o = canvas(sr, 0.36), p = [1, 1.07, 0.94, 1.03][take % 4], s = 11 + take * 97;
    noise(o, 0, 0.12, 1100 * p, 4600 * p, 0.8, swell(0.062, 0.34), s);
    noise(o, 0.062, 0.03, 5200 * p, 3000 * p, 0.7, decay(0.0035, 1.5), s + 1);
    noise(o, 0.064, 0.08, 2100 * p, 1200 * p, 0.6, decay(0.014, 0.8), s + 2);
    thump(o, 0.063, [[150 * p, 0.6, 0.05], [310 * p, 0.55, 0.032], [540 * p, 0.3, 0.018]], 0.6);
    noise(o, 0.09, 0.13, 2600 * p, 1500 * p, 0.9, (t) => 0.07 * Math.exp(-t / 0.04), s + 3);
    room(o, 0.1, 0.25);
    return finish(o, 0.62, 1.6);
  }

  // Pedido: dois tambores de aviso e o golpe com metais. Cada aumento sobe o tom e ganha batidas.
  function call(sr, level) {
    const lead = 2 + level, gap = 0.105 - level * 0.008, hit = lead * gap, up = semi([0, 2, 4, 7][level]);
    const o = canvas(sr, hit + 1.25);
    for (let i = 0; i < lead; i++) drum(o, i * gap, 0.4 + 0.35 * i / lead, 1 + i * 0.09, 40 + i);
    drum(o, hit, 1.15, 0.92, 60);
    woodHit(o, hit, 0.8, 61);
    noise(o, hit, 0.8, 6200, 4200, 1.1, decay(0.2, 0.22 + level * 0.05), 62);
    const slide = (t) => 1 - 0.07 * Math.exp(-t / 0.03);
    for (const [f, a] of [[146.8, 0.34], [220, 0.3], [293.7, 0.32], [370, 0.24], [440, 0.2]]) brass(o, hit, 0.13, f * up, a, 5, slide);
    for (const [f, a] of [[196, 0.34], [293.7, 0.3], [392, 0.34], [493.9, 0.26], [587.3, 0.24]]) brass(o, hit + 0.2, 0.42 + level * 0.05, f * up, a, 6 + level, slide);
    drum(o, hit + 0.2, 0.8, 1, 63);
    room(o, 0.3, 0.8);
    return finish(o, 0.85, 1.9);
  }

  // Aceito: duas batidas firmes na mesa e um acorde curto subindo.
  function accept(sr) {
    const o = canvas(sr, 0.95);
    woodHit(o, 0, 0.7, 70);
    woodHit(o, 0.13, 1, 71);
    for (const [f, a] of [[293.7, 0.22], [440, 0.2]]) brass(o, 0.13, 0.09, f, a, 4);
    for (const [f, a] of [[392, 0.24], [493.9, 0.2], [587.3, 0.22], [784, 0.12]]) brass(o, 0.27, 0.26, f, a, 5);
    room(o, 0.22, 0.6);
    return finish(o, 0.72, 1.4);
  }

  // Correu: as cartas são largadas e o trombone desanima.
  function fold(sr) {
    const o = canvas(sr, 1.3);
    for (let i = 0; i < 3; i++) noise(o, i * 0.05, 0.1, 3400 - i * 500, 1300, 0.7, swell(0.03, 0.4), 80 + i);
    const notes = [[0.16, 0.15, 293.7], [0.36, 0.15, 277.2], [0.56, 0.42, 261.6]];
    notes.forEach(([at, dur, f], i) => {
      const bend = i === 2 ? (t) => 1 - 0.16 * Math.pow(Math.min(1, t / 0.5), 1.6) : (t) => 1 - 0.03 * t / dur;
      brass(o, at, dur, f, 0.4, 3.2, bend);
      brass(o, at, dur, f / 2, 0.26, 3, bend);
    });
    room(o, 0.2, 0.6);
    return finish(o, 0.62, 1.2);
  }

  root.TrucoSounds = { card, call, accept, fold  };
})(typeof window !== 'undefined' ? window : globalThis);
