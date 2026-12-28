// Game: synthesized sound
// ------------------------------------------------------------ audio
const Sound = {
  ctx: null, on: true, voices: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.on ? 0.9 : 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(ctx.destination);
    // noise buffers
    const n = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, n, ctx.sampleRate);
    const e = this.brown.getChannelData(0);
    for (let i = 0; i < n; i++) { b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; e[i] = b * 3.5; }
    // continuous ball roll
    const src = ctx.createBufferSource(); src.buffer = this.brown; src.loop = true;
    this.rollLP = ctx.createBiquadFilter(); this.rollLP.type = 'lowpass'; this.rollLP.frequency.value = 200;
    this.rollBP = ctx.createBiquadFilter(); this.rollBP.type = 'peaking'; this.rollBP.frequency.value = 90; this.rollBP.gain.value = 9;
    this.rollGain = ctx.createGain(); this.rollGain.gain.value = 0;
    src.connect(this.rollLP); this.rollLP.connect(this.rollBP); this.rollBP.connect(this.rollGain); this.rollGain.connect(this.master);
    src.start();
    // gutter rattle layer
    const src2 = ctx.createBufferSource(); src2.buffer = this.noise; src2.loop = true;
    this.gutBP = ctx.createBiquadFilter(); this.gutBP.type = 'bandpass'; this.gutBP.frequency.value = 520; this.gutBP.Q.value = 2.5;
    this.gutGain = ctx.createGain(); this.gutGain.gain.value = 0;
    src2.connect(this.gutBP); this.gutBP.connect(this.gutGain); this.gutGain.connect(this.master);
    src2.start();
  },
  setOn(on) { this.on = on; if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05); },
  roll(speed, mode) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = clamp(speed / 8, 0, 1.4);
    this.rollGain.gain.setTargetAtTime(mode === 'lane' ? 0.55 * s : mode === 'gutter' ? 0.25 * s : 0, t, 0.05);
    this.rollLP.frequency.setTargetAtTime(140 + 160 * s, t, 0.1);
    this.gutGain.gain.setTargetAtTime(mode === 'gutter' ? 0.10 * s : 0, t, 0.05);
  },
  pan(x) { const p = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null; if (p) p.pan.value = clamp(x, -1, 1); return p; },
  out(node, x) { const p = this.pan(x); if (p) { node.connect(p); p.connect(this.master); } else node.connect(this.master); },
  burst(freq, q, dur, vol, x, type = 'bandpass') {
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noise;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f); f.connect(g); this.out(g, x);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
    this.voices++; s.onended = () => this.voices--;
  },
  tone(freq, dur, vol, x, type = 'sine', bend = 1) {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (bend !== 1) o.frequency.exponentialRampToValueAtTime(freq * bend, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); this.out(g, x);
    o.start(t); o.stop(t + dur + 0.02);
    this.voices++; o.onended = () => this.voices--;
  },
  // hard-maple pin "clack": noisy transient + a few inharmonic body modes
  pinClack(strength, x, heavy) {
    if (!this.ctx || this.voices > 40) return;
    const v = clamp(strength, 0.05, 1);
    const f0 = 900 + Math.random() * 500;
    this.burst(2600 + Math.random() * 1800, 1.1, 0.05 + 0.05 * v, 0.9 * v, x);
    this.tone(f0, 0.09 + 0.1 * v, 0.22 * v, x, 'triangle');
    this.tone(f0 * 1.71, 0.07 + 0.06 * v, 0.12 * v, x);
    this.tone(f0 * 2.63, 0.05, 0.06 * v, x);
    if (heavy) { this.tone(140, 0.22, 0.55 * v, x, 'sine', 0.6); this.burst(500, 0.8, 0.14, 0.5 * v, x); }
  },
  thud(strength, x, f = 700) {
    if (!this.ctx || this.voices > 40) return;
    const v = clamp(strength, 0.05, 1);
    this.burst(f, 0.9, 0.09 + 0.06 * v, 0.55 * v, x, 'lowpass');
    this.tone(f * 0.32, 0.1, 0.25 * v, x, 'sine', 0.7);
  },
  knock(strength, x) {
    if (!this.ctx || this.voices > 40) return;
    const v = clamp(strength, 0.05, 1);
    this.burst(950, 3, 0.08, 0.5 * v, x);
    this.tone(330, 0.12, 0.3 * v, x, 'triangle', 0.85);
  },
  release() {
    if (!this.ctx) return;
    this.tone(62, 0.35, 0.8, 0, 'sine', 0.7);
    this.burst(380, 0.7, 0.22, 0.5, 0, 'lowpass');
  },
  machine(dur) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.brown; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 180; f.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35, t + 0.25);
    g.gain.setValueAtTime(0.35, t + dur - 0.4); g.gain.linearRampToValueAtTime(0, t + dur);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 7; const lg = ctx.createGain(); lg.gain.value = 60;
    lfo.connect(lg); lg.connect(f.frequency);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t); s.stop(t + dur); lfo.start(t); lfo.stop(t + dur);
  },
};

function handleEvents() {
  const ev = world.events;
  if (!ev.length) return;
  if (Sound.ctx && Sound.on) {
    ev.sort((a, b) => b.impulse - a.impulse);
    let n = 0;
    for (const e of ev) {
      if (n >= 7) break;
      const x = clamp((e.x - S.camEye[0]) * 1.2, -1, 1);
      if (e.tag === 'ball-pin') { Sound.pinClack(e.impulse / 5, x, true); n++; }
      else if (e.tag === 'pin-pin') { if (e.speed > 0.35) { Sound.pinClack(e.impulse / 2.2, x, false); n++; } }
      else if (e.kind === 'pin' && (e.tag === 'deck' || e.tag === 'edge' || e.tag === 'gutter')) { if (e.speed > 0.6) { Sound.thud(e.impulse / 5, x, 900); n++; } }
      else if (e.kind === 'pin' && e.tag === 'kickback') { if (e.speed > 0.4) { Sound.knock(e.impulse / 3.5, x); n++; } }
      else if (e.tag === 'pit' || e.tag === 'cushion') { if (e.speed > 0.8) { Sound.thud(e.impulse / 12, x, 260); n++; } }
      else if (e.kind === 'ball' && e.speed > 0.4) { Sound.thud(e.impulse / 18, x, 300); n++; }
    }
  }
  ev.length = 0;
}
