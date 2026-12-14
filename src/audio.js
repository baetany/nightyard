// 소리: 파일 없이 직접 합성 (빗소리, 총소리, 천둥, 좀비, 스킬)
export class Sound {
  constructor() {
    this.ctx = null;
    this.listener = { x: 0, z: 0 };
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // 야외 반사음 (짧은 잔향)
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._impulse(1.6, 2.6);
    this.verbIn = ctx.createGain();
    this.verbIn.gain.value = 0.35;
    this.verbIn.connect(this.verb).connect(this.master);
    this.noise = this._noiseBuffer(2);
    this._rain();
  }

  _noiseBuffer(sec) {
    const ctx = this.ctx;
    const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _impulse(sec, decay) {
    const ctx = this.ctx;
    const len = ctx.sampleRate * sec;
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // 초반 반사 몇 개 + 감쇠 꼬리
        const early = (i > len * 0.02 && i < len * 0.022) || (i > len * 0.05 && i < len * 0.052) ? 0.6 : 0;
        d[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.5) + early * (Math.random() - 0.5);
      }
    }
    return b;
  }

  _rain() {
    const ctx = this.ctx;
    const mk = (lo, hi, gain, rate = 1) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise; src.loop = true; src.playbackRate.value = rate;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = lo;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = hi;
      const g = ctx.createGain(); g.gain.value = gain;
      src.connect(hp).connect(lp).connect(g).connect(this.master);
      src.start();
      return g;
    };
    mk(300, 2200, 0.07, 0.9);
    mk(2000, 9000, 0.025, 1.1);
    // 지붕/컨테이너 두드리는 낮은 빗소리
    mk(80, 400, 0.05, 0.5);
  }

  _env(node, t, a, peak, d) {
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(peak, t + a);
    node.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  _spatial(x, z) {
    const ctx = this.ctx;
    const dx = x - this.listener.x, dz = z - this.listener.z;
    const dist = Math.hypot(dx, dz);
    const vol = 1 / (1 + dist * 0.09);
    const g = ctx.createGain(); g.gain.value = vol;
    let out = g;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.8, Math.min(0.8, dx / 18));
      g.connect(p);
      out = p;
    }
    out.connect(this.master);
    out.connect(this.verbIn);
    return { input: g, dist };
  }

  gun(kind, x, z) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const { input } = this._spatial(x, z);
    const P = {
      pistol: { body: 150, crack: 3200, len: 0.11, vol: 0.6 },
      rifle: { body: 110, crack: 2600, len: 0.13, vol: 0.7 },
      smg: { body: 140, crack: 3400, len: 0.08, vol: 0.5 },
      shotgun: { body: 70, crack: 1500, len: 0.3, vol: 1.0 },
      dmr: { body: 80, crack: 2200, len: 0.32, vol: 0.95 },
      turret: { body: 180, crack: 3800, len: 0.06, vol: 0.32 },
    }[kind] || { body: 120, crack: 2500, len: 0.12, vol: 0.7 };
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    n.playbackRate.value = 0.8 + Math.random() * 0.3;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(P.crack * 2.2, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + P.len);
    const ng = ctx.createGain();
    this._env(ng, t, 0.002, P.vol, P.len);
    n.connect(lp).connect(ng).connect(input);
    n.start(t, Math.random()); n.stop(t + P.len + 0.05);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(P.body * 1.8, t);
    o.frequency.exponentialRampToValueAtTime(P.body * 0.4, t + 0.12);
    const og = ctx.createGain();
    this._env(og, t, 0.002, P.vol * 0.9, kind === 'dmr' ? 0.3 : 0.16);
    o.connect(og).connect(input);
    o.start(t); o.stop(t + 0.35);
    if (kind === 'turret') return;
    const c = ctx.createBufferSource(); c.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 4200; bp.Q.value = 6;
    const cg = ctx.createGain();
    this._env(cg, t + 0.03, 0.001, 0.12, 0.03);
    c.connect(bp).connect(cg).connect(input);
    c.start(t + 0.03, 0.5); c.stop(t + 0.08);
  }

  _tone(type, f0, f1, dur, vol, out, delay = 0, q) {
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain(); this._env(g, t, Math.min(0.02, dur * 0.2), vol, dur);
    let node = o;
    if (q) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = q; node = o.connect(f); }
    node.connect(g).connect(out || this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  _noise(lo, hi, dur, vol, out, delay = 0, rate = 1, attack = 0.005) {
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.playbackRate.value = rate;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = lo;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = hi;
    const g = ctx.createGain(); this._env(g, t, attack, vol, dur);
    n.connect(hp).connect(lp).connect(g).connect(out || this.master);
    n.start(t, Math.random()); n.stop(t + attack + dur + 0.05);
  }

  // 스킬 소리
  skill(kind, x, z) {
    if (!this.ctx) return;
    const { input } = this._spatial(x ?? this.listener.x, z ?? this.listener.z);
    switch (kind) {
      case 'charge':
        this._noise(200, 3000, 0.4, 0.6, input, 0, 0.6, 0.05);
        this._tone('sawtooth', 90, 45, 0.35, 0.3, input, 0, 600);
        break;
      case 'overdrive':
        this._tone('sawtooth', 70, 220, 0.6, 0.35, input, 0, 1400);
        this._tone('square', 440, 880, 0.3, 0.08, input, 0.35, 3000);
        break;
      case 'heal':
        [523, 659, 784].forEach((f, i) => this._tone('sine', f, f * 1.01, 0.5, 0.12, input, i * 0.08));
        break;
      case 'defib':
        this._tone('sine', 1200, 1200, 0.5, 0.08, input, 0);
        this._noise(100, 5000, 0.3, 0.9, input, 0.55, 1, 0.002);
        this._tone('sine', 120, 40, 0.5, 0.8, input, 0.55);
        [523, 784, 1046].forEach((f, i) => this._tone('triangle', f, f, 0.6, 0.12, input, 0.7 + i * 0.07));
        break;
      case 'turret':
        this._noise(800, 4000, 0.1, 0.3, input, 0);
        this._tone('square', 300, 900, 0.25, 0.06, input, 0.1, 2000);
        this._noise(1500, 5000, 0.05, 0.25, input, 0.4);
        break;
      case 'emp':
        this._tone('sawtooth', 60, 30, 0.9, 0.6, input, 0, 800);
        this._noise(1000, 9000, 0.7, 0.5, input, 0, 1.5, 0.002);
        this._tone('square', 2400, 200, 0.5, 0.08, input, 0, 5000);
        break;
      case 'mark':
        this._tone('sine', 1800, 1800, 0.06, 0.1, input, 0);
        this._tone('sine', 2400, 2400, 0.06, 0.1, input, 0.09);
        this._noise(300, 1200, 0.5, 0.08, input, 0, 2);
        break;
      case 'railcharge':
        this._tone('sawtooth', 200, 2400, 0.6, 0.12, input, 0, 4000);
        break;
      case 'rail':
        this._noise(60, 8000, 0.6, 1.0, input, 0, 0.7, 0.002);
        this._tone('sine', 160, 30, 0.6, 0.9, input, 0);
        this._tone('sawtooth', 3000, 300, 0.4, 0.12, input, 0, 6000);
        break;
      case 'dash':
        this._noise(400, 3000, 0.16, 0.18, input, 0, 1.4, 0.02);
        break;
      default:
        break;
    }
  }

  ui(kind) {
    if (!this.ctx) return;
    if (kind === 'select') this._tone('triangle', 660, 990, 0.08, 0.08);
    else if (kind === 'start') { this._tone('triangle', 440, 440, 0.12, 0.1); this._tone('triangle', 660, 660, 0.18, 0.1, null, 0.1); }
    else if (kind === 'join') this._tone('sine', 880, 1320, 0.12, 0.08);
    else if (kind === 'pickup') { this._tone('triangle', 700, 1400, 0.1, 0.1); }
    else if (kind === 'ready') this._tone('sine', 1320, 1320, 0.1, 0.07);
    else if (kind === 'kill') this._tone('square', 1500, 1500, 0.025, 0.025, null, 0, 3000);
  }

  revive() {
    if (!this.ctx) return;
    [392, 523, 659, 784].forEach((f, i) => this._tone('triangle', f, f, 0.35, 0.1, null, i * 0.07));
  }

  downed() {
    if (!this.ctx) return;
    this._tone('sine', 220, 70, 1.2, 0.4);
    this._noise(100, 600, 0.8, 0.2);
  }

  gate() {
    if (!this.ctx) return;
    this._noise(60, 500, 2.6, 0.25, null, 0, 0.4, 0.3);
    [0, 0.8, 1.6].forEach((d) => this._tone('square', 880, 880, 0.25, 0.05, null, d, 2000));
  }

  roar(x, z, big = false) {
    if (!this.ctx) return;
    const { input } = this._spatial(x, z);
    this._tone('sawtooth', big ? 70 : 140, big ? 40 : 80, big ? 1.6 : 0.8, big ? 0.9 : 0.25, input, 0, big ? 500 : 900);
    this._noise(80, big ? 900 : 1500, big ? 1.4 : 0.6, big ? 0.6 : 0.2, input, 0, 0.5, 0.1);
  }

  slam(x, z) {
    if (!this.ctx) return;
    const { input } = this._spatial(x, z);
    this._tone('sine', 90, 25, 0.8, 1.0, input);
    this._noise(40, 1200, 0.7, 0.8, input, 0, 0.5, 0.002);
    this.verbIn && this._noise(40, 600, 1.2, 0.4, this.verbIn, 0, 0.4);
  }

  groan(x, z) {
    if (!this.ctx) return;
    const { input, dist } = this._spatial(x, z);
    if (dist > 26) return;
    const f = 90 + Math.random() * 60;
    this._tone('sawtooth', f, f * 0.7, 0.7 + Math.random() * 0.5, 0.06, input, 0, 500);
    this._noise(200, 800, 0.6, 0.04, input, 0, 0.6, 0.1);
  }

  heli(on) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    if (on && !this.heliNode) {
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.35;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
      const g = ctx.createGain(); g.gain.value = 0;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 11;
      const lg = ctx.createGain(); lg.gain.value = 0.18;
      lfo.connect(lg).connect(g.gain);
      src.connect(lp).connect(g).connect(this.master);
      src.start(); lfo.start();
      this.heliNode = { src, g, lfo };
    }
    if (!on && this.heliNode) {
      const n = this.heliNode; this.heliNode = null;
      try { n.src.stop(ctx.currentTime + 0.1); n.lfo.stop(ctx.currentTime + 0.1); } catch (_) { /* 이미 멈춤 */ }
    }
  }

  heliLevel(v) {
    if (this.heliNode) this.heliNode.g.gain.setTargetAtTime(Math.max(0, Math.min(0.5, v)), this.ctx.currentTime, 0.2);
  }

  click() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 1800;
    const g = ctx.createGain(); this._env(g, t, 0.001, 0.05, 0.025);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.04);
  }

  reload() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    [0, 0.35, 0.9].forEach((dt, i) => {
      const t = ctx.currentTime + dt;
      const c = ctx.createBufferSource(); c.buffer = this.noise;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = [2400, 1600, 3200][i]; bp.Q.value = 5;
      const g = ctx.createGain(); this._env(g, t, 0.001, 0.25, 0.05);
      c.connect(bp).connect(g).connect(this.master); c.start(t, Math.random()); c.stop(t + 0.08);
    });
  }

  hit(x, z) {
    if (!this.ctx) return;
    const { input } = this._spatial(x, z);
    // 살에 맞는 둔탁한 소리
    this._tone('sine', 160 + Math.random() * 40, 60, 0.08, 0.22, input);
    this._noise(600, 2600, 0.06, 0.12, input, 0, 0.8, 0.002);
  }

  enemyDie(x, z, big) {
    if (!this.ctx) return;
    const { input } = this._spatial(x, z);
    this._noise(150, big ? 700 : 1100, big ? 0.6 : 0.35, big ? 0.6 : 0.35, input, 0, 0.6, 0.005);
    this._tone('sawtooth', big ? 120 : 210, big ? 40 : 70, big ? 0.7 : 0.45, big ? 0.2 : 0.1, input, 0, 700);
  }

  spit(x, z) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const { input } = this._spatial(x, z);
    const o = ctx.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(200, t + 0.25);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    const g = ctx.createGain(); this._env(g, t, 0.005, 0.18, 0.25);
    o.connect(lp).connect(g).connect(input); o.start(t); o.stop(t + 0.3);
  }

  hurt() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    const g = ctx.createGain(); this._env(g, t, 0.005, 0.7, 0.3);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.35);
  }

  thunder(delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.playbackRate.value = 0.25;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(120, t + 3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.6, t + 1.0);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    n.connect(lp).connect(g).connect(this.master); n.connect(lp).connect(this.verbIn);
    n.start(t); n.stop(t + 4.2);
  }

  wave() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    // 낮은 경보음 두 번
    [0, 0.7].forEach((d) => {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(110, t + d); o.frequency.linearRampToValueAtTime(82, t + d + 0.6);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600;
      const g = ctx.createGain(); this._env(g, t + d, 0.05, 0.25, 0.55);
      o.connect(lp).connect(g).connect(this.master); o.connect(lp).connect(this.verbIn);
      o.start(t + d); o.stop(t + d + 0.7);
    });
  }
}
