// ============================================================================
//  GAME — state machine, controls, cameras, scoring, pinsetter, audio, HUD
// ============================================================================
(() => {
  const PH = BowlingPhysics, L = PH.LANE;
  const { computeScores, freshRack10, isSplit, nextTurn, release, rollTracker } = BowlingRules;
  const { GLRenderer, M4, LANE_SPACING, KICK_Z0, MASK_Z } = Renderer;
  const $ = (id) => document.getElementById(id);
  const TEST = /[?&]test\b/.test(location.search);

  const canvas = $('gl');
  let R;
  try { R = new GLRenderer(canvas); }
  catch (e) { $('fatal').textContent = 'This game needs WebGL2: ' + e.message; $('fatal').style.display = 'flex'; console.error(e); return; }
  const world = new PH.World();

  // ------------------------------------------------------------ helpers
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const boardX = (b) => L.halfWidth - (b - 0.5) * L.boardW;
  const MPS_TO_MPH = 2.23694;
  const RELEASE_Z = -0.3;

  const BALLS = [
    { name: 'Cosmic Purple', c1: [0.30, 0.10, 0.62], c2: [0.06, 0.45, 0.85] },
    { name: 'Ruby Pearl', c1: [0.62, 0.04, 0.08], c2: [0.95, 0.55, 0.15] },
    { name: 'Ocean Swirl', c1: [0.02, 0.22, 0.48], c2: [0.25, 0.80, 0.85] },
    { name: 'Emerald', c1: [0.02, 0.35, 0.16], c2: [0.70, 0.85, 0.30] },
    { name: 'Onyx', c1: [0.03, 0.03, 0.04], c2: [0.35, 0.34, 0.40] },
  ];

  // finger holes (ball local frame): thumb toward the bowler, two fingers ahead
  const holeDir = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
  const HOLES = new Float32Array([
    ...holeDir(0, Math.cos(0.55), Math.sin(0.55)), 0.125,
    ...holeDir(-0.17, Math.cos(0.42), -Math.sin(0.42)), 0.102,
    ...holeDir(0.17, Math.cos(0.42), -Math.sin(0.42)), 0.102,
  ]);

  // ------------------------------------------------------------ game state
  const S = {
    phase: 'intro',
    stance: 12,          // board (1 = right edge, right-handed numbering)
    aim: 0.0095,         // radians, + = toward the right
    hook: -0.45,         // -1 hooks left (right-hander), +1 hooks right
    ballIdx: 0,
    power: 0, charging: false, chargeT: 0,
    frames: [], splits: [],
    frame: 0, roll: 0,
    standingBefore: 10,
    t: 0, contactT: null, passT: null, wentGutter: false,
    releaseT: 0, releaseFrom: null, speed: 0,
    sweep: null, msgT: 0,
    strikeRun: 0,
    camEye: [0, 1, 3], camTgt: [0, 0, -18],
    holdBob: 0,
    online: null, standing: null,
  };

  // ------------------------------------------------------------ audio
  const Audio = {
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
    if (Audio.ctx && Audio.on) {
      ev.sort((a, b) => b.impulse - a.impulse);
      let n = 0;
      for (const e of ev) {
        if (n >= 7) break;
        const x = clamp((e.x - S.camEye[0]) * 1.2, -1, 1);
        if (e.tag === 'ball-pin') { Audio.pinClack(e.impulse / 5, x, true); n++; }
        else if (e.tag === 'pin-pin') { if (e.speed > 0.35) { Audio.pinClack(e.impulse / 2.2, x, false); n++; } }
        else if (e.kind === 'pin' && (e.tag === 'deck' || e.tag === 'edge' || e.tag === 'gutter')) { if (e.speed > 0.6) { Audio.thud(e.impulse / 5, x, 900); n++; } }
        else if (e.kind === 'pin' && e.tag === 'kickback') { if (e.speed > 0.4) { Audio.knock(e.impulse / 3.5, x); n++; } }
        else if (e.tag === 'pit' || e.tag === 'cushion') { if (e.speed > 0.8) { Audio.thud(e.impulse / 12, x, 260); n++; } }
        else if (e.kind === 'ball' && e.speed > 0.4) { Audio.thud(e.impulse / 18, x, 300); n++; }
      }
    }
    ev.length = 0;
  }

  // ------------------------------------------------------------ scoring
  function frameMarks(f) {
    const fr = S.frames[f] || [];
    const sp = S.splits[f] || [];
    const cell = (v, split) => ({ t: v, split });
    if (f < 9) {
      if (fr[0] === 10) return [cell(''), cell('X')];
      const a = fr[0] == null ? '' : fr[0] === 0 ? '-' : String(fr[0]);
      const b = fr[1] == null ? '' : fr[0] + fr[1] === 10 ? '/' : fr[1] === 0 ? '-' : String(fr[1]);
      return [cell(a, sp[0]), cell(b)];
    }
    const m = [];
    for (let i = 0; i < 3; i++) {
      const v = fr[i];
      if (v == null) { m.push(cell('')); continue; }
      if (freshRack10(fr, i)) m.push(cell(v === 10 ? 'X' : v === 0 ? '-' : String(v), sp[i]));
      else m.push(cell(fr[i - 1] + v === 10 ? '/' : v === 0 ? '-' : String(v)));
    }
    return m;
  }

  // ------------------------------------------------------------ HUD
  function buildScoreboard() {
    const fr = $('frames');
    fr.innerHTML = '';
    for (let f = 0; f < 10; f++) {
      const d = document.createElement('div');
      d.className = 'frame' + (f === 9 ? ' tenth' : '');
      d.innerHTML = `<div class="fnum">${f + 1}</div><div class="balls">${'<span></span>'.repeat(f === 9 ? 3 : 2)}</div><div class="fscore"></div>`;
      fr.appendChild(d);
    }
    const pm = $('pinmap');
    pm.innerHTML = '';
    for (const row of [[7, 8, 9, 10], [4, 5, 6], [2, 3], [1]]) {
      const r = document.createElement('div'); r.className = 'pinrow';
      for (const p of row) { const s = document.createElement('i'); s.dataset.pin = p; r.appendChild(s); }
      pm.appendChild(r);
    }
  }

  function updateScoreboard() {
    const scores = computeScores(S.frames);
    const els = $('frames').children;
    for (let f = 0; f < 10; f++) {
      const el = els[f];
      const marks = frameMarks(f);
      const spans = el.querySelectorAll('.balls span');
      marks.forEach((m, i) => { spans[i].textContent = m.t; spans[i].classList.toggle('split', !!m.split); spans[i].classList.toggle('x', m.t === 'X'); });
      el.querySelector('.fscore').textContent = scores[f] != null ? scores[f] : '';
      el.classList.toggle('cur', f === S.frame && S.phase !== 'over');
    }
    const last = scores.length ? scores[scores.length - 1] : 0;
    $('total').textContent = last;
    // max possible
    $('frameinfo').textContent = S.phase === 'over' ? 'Final' : `Frame ${S.frame + 1} · Ball ${S.roll + 1}`;
  }

  function updatePinmap(standingSet) {
    for (const el of $('pinmap').querySelectorAll('i')) el.classList.toggle('up', standingSet.has(+el.dataset.pin));
  }

  function showMsg(big, small = '', cls = '') {
    const m = $('msg');
    m.innerHTML = `<div class="big ${cls}">${big}</div>${small ? `<div class="small">${small}</div>` : ''}`;
    m.classList.remove('show'); void m.offsetWidth; m.classList.add('show');
  }

  function hookLabel(h) {
    const a = Math.abs(h);
    if (a < 0.08) return 'Straight';
    const s = a < 0.35 ? 'Light' : a < 0.7 ? 'Medium' : 'Big';
    return `${s} ${h < 0 ? '↰ left' : '↱ right'}`;
  }

  function syncControls() {
    $('board').textContent = `Board ${S.stance}`;
    $('hook').value = Math.round(S.hook * 100);
    $('hookval').textContent = hookLabel(S.hook);
  }

  // ------------------------------------------------------------ flow
  function newGame(keepOil = false) {
    if (!keepOil) world.resetOil();
    S.contactT = null;
    S.frames = []; S.splits = []; S.frame = 0; S.roll = 0; S.strikeRun = 0;
    world.resetRack();
    world.ball.active = false;
    S.standingBefore = 10;
    updatePinmap(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    $('over').classList.remove('show');
    S.phase = 'aim';
    enterAim();
    updateScoreboard();
  }

  function enterAim() {
    S.phase = 'aim';
    S.power = 0; S.charging = false; S.chargeT = 0;
    S.standing = null; net = null;
    $('meter').classList.remove('on');
    $('fill').style.width = '0%';
    $('msg').classList.remove('show');
    const x0 = boardX(S.stance);
    const portrait = innerWidth < innerHeight;
    S.camEye = [x0 * 0.6, portrait ? 1.5 : 1.32, 3.0];
    S.camTgt = [x0 * 0.15, portrait ? -2.2 : -0.5, -18];
    $('controls').classList.remove('dim');
  }

  function startCharge() {
    if (S.phase !== 'aim' || S.charging) return;
    Audio.init();
    S.charging = true; S.chargeT = 0;
    $('meter').classList.add('on');
  }

  function releaseBall() {
    if (S.phase !== 'aim' || !S.charging) return;
    S.charging = false;
    S.speed = 5.4 + S.power * 4.3;
    if (S.online) sendRoll();
    S.phase = 'release'; S.releaseT = 0;
    S.releaseFrom = heldBallPos();
    $('controls').classList.add('dim');
    $('hint').classList.add('gone');
    $('speed').textContent = (S.speed * MPS_TO_MPH).toFixed(1) + ' mph';
  }

  let tracker = null;   // practice: local simulation
  let net = null;       // signed in: the server's answer and how far we've played it

  function launch() {
    world.events.length = 0;
    if (S.online) {
      if (!net || !net.reply) return;          // still waiting for the server
      net.i = 0; net.clock = 0;
    } else {
      const r = release(PH, { stance: S.stance, aim: S.aim, power: S.power, hook: S.hook });
      world.launch(r.x, r.aim, r.speed, r.hook);
      tracker = rollTracker(PH, world);
    }
    S.phase = 'rolling';
    Audio.release();
  }

  function heldBallPos() {
    const x0 = boardX(S.stance);
    const p = S.power * (S.charging ? 1 : 0);
    const bob = Math.sin(S.holdBob * 2.2) * 0.008;
    return [x0, 0.46 + 0.2 * p + bob, 0.42 + 0.3 * p];
  }

  function standingPins() {
    if (S.standing) return world.pins.filter(p => S.standing.has(p.index));   // the server's call
    return world.pins.filter(p => p.active && !world.isPinDown(p));
  }

  function finishRoll(wentGutter) {
    const standing = standingPins();
    const knocked = S.standingBefore - standing.length;
    const f = S.frame, b = S.roll;
    S.frames[f] = S.frames[f] || []; S.splits[f] = S.splits[f] || [];
    S.frames[f][b] = knocked;
    const fr = S.frames[f];
    const standNums = standing.map(p => p.index + 1).sort((a, c) => a - c);
    const fresh = f < 9 ? b === 0 : freshRack10(fr, b);
    const split = fresh && knocked < 10 && isSplit(standNums);
    S.splits[f][b] = split;
    updatePinmap(new Set(standNums));

    // message
    let spare = false;
    if (!fresh && standing.length === 0) spare = true;
    if (fresh && knocked === 10) {
      S.strikeRun++;
      const names = ['STRIKE!', 'DOUBLE!', 'TURKEY!', 'HAMBONE!', 'FIVE-BAGGER!', 'SIX-PACK!', 'SEVEN-BAGGER!', 'EIGHT-BAGGER!', 'NINE IN A ROW!', 'TEN IN A ROW!', 'ELEVEN!', 'PERFECT GAME!'];
      showMsg(names[Math.min(S.strikeRun - 1, names.length - 1)], S.strikeRun > 1 ? `${S.strikeRun} strikes in a row` : '', 'strike');
    } else {
      S.strikeRun = 0;
      if (spare) showMsg('SPARE!', '', 'spare');
      else if (knocked === 0 && wentGutter) showMsg('GUTTER BALL', '', 'dim');
      else if (knocked === 0) showMsg('MISS', '', 'dim');
      else if (split) {
        const key = standNums.join('-');
        const named = { '7-10': 'BEDPOSTS', '4-6-7-10': 'BIG FOUR', '4-6-7-9-10': 'GREEK CHURCH', '4-6-7-8-10': 'GREEK CHURCH' }[key];
        showMsg(`${key} SPLIT`, named ? named.toLowerCase() : `${knocked} pins`, 'split');
      } else showMsg(`${knocked}`, knocked === 1 ? 'pin' : 'pins', 'count');
    }

    S.next = nextTurn(S.frames[f], f, b, knocked);
    S.phase = 'result'; S.msgT = 0;
    updateScoreboard();
  }

  function startSweep() {
    const keep = S.next.rack === 'keep';
    const grip = keep ? standingPins().map(p => ({ p, x: p.p[0], z: p.p[2] })) : [];
    for (const p of world.pins) { p.awake = false; p.v.fill(0); p.w.fill(0); }
    world.ball.active = false;
    S.sweep = { t: 0, keep, grip, barZ: L.headPinZ + 0.24, barY: 0.8, tableY: 1.2, dropped: new Set(), clunk1: false, clunk2: false };
    S.phase = 'sweep';
    Audio.machine(3.3);
  }

  const SW = { barDown: [0, 0.45], tableDown: [0.35, 0.85], tableUp: [0.9, 1.3], sweepBack: [1.3, 1.95], sweepFwd: [1.95, 2.45], setDown: [2.45, 2.95], liftAll: [2.95, 3.35] };
  const ph = (t, [a, b]) => ease((t - a) / (b - a));

  function updateSweep(dt) {
    const s = S.sweep; s.t += dt;
    const t = s.t;
    const front = L.headPinZ + 0.24, back = L.pitZ - 0.3;
    const TOP = 1.2, GRIP = 0.392, HOLD = 0.75;
    // sweep bar
    s.barY = t < SW.liftAll[0] ? lerp(0.8, 0.0, ph(t, SW.barDown)) : lerp(0.0, 0.8, ph(t, SW.liftAll));
    if (!s.clunk1 && t > SW.barDown[1]) { s.clunk1 = true; Audio.knock && Audio.ctx && Audio.knock(0.5, 0); }
    if (t < SW.sweepBack[0]) s.barZ = front;
    else if (t < SW.sweepFwd[0]) s.barZ = lerp(front, back, ph(t, SW.sweepBack));
    else s.barZ = lerp(back, front, ph(t, SW.sweepFwd));
    // table
    if (t < SW.tableUp[0]) s.tableY = lerp(TOP, GRIP, ph(t, SW.tableDown));
    else if (t < SW.setDown[0]) s.tableY = lerp(GRIP, HOLD, ph(t, SW.tableUp));
    else if (t < SW.liftAll[0]) s.tableY = lerp(HOLD, GRIP, ph(t, SW.setDown));
    else s.tableY = lerp(GRIP, TOP, ph(t, SW.liftAll));

    const gripped = new Set(s.grip.map(g => g.p));
    // gripped pins ride with the table
    if (t >= SW.tableUp[0] - 0.05 && t < SW.liftAll[0]) {
      for (const g of s.grip) {
        const p = g.p;
        p.q[0] = p.q[1] = p.q[2] = 0; p.q[3] = 1; p.update();
        p.p[0] = g.x; p.p[2] = g.z; p.p[1] = PH.PIN_COM + (s.tableY - GRIP);
      }
    }
    // deadwood pushed back into the pit by the sweep bar
    if (t >= SW.sweepBack[0] && t < SW.sweepFwd[0]) {
      for (const p of world.pins) {
        if (!p.active || gripped.has(p)) continue;
        if (p.p[2] > s.barZ - 0.09) p.p[2] = s.barZ - 0.09;
        if (p.p[2] < L.pitZ - 0.05) p.active = false;
      }
    }
    if (t >= SW.sweepFwd[0] && t < SW.setDown[0]) for (const p of world.pins) if (!gripped.has(p)) p.active = false;
    // a fresh rack comes down with the table
    if (!s.keep && t >= SW.setDown[0] && t < SW.liftAll[0]) {
      for (const p of world.pins) {
        p.active = true; p.awake = false;
        p.q[0] = p.q[1] = p.q[2] = 0; p.q[3] = 1; p.update();
        p.p[0] = p.spot.x; p.p[2] = p.spot.z; p.p[1] = PH.PIN_COM + (s.tableY - GRIP);
      }
    }
    if (t >= SW.liftAll[0] && !s.placed) {
      s.placed = true;
      if (s.keep) {
        for (const p of world.pins) if (!gripped.has(p)) p.active = false;
        for (const g of s.grip) world.placePin(g.p, g.x, g.z, true);
      } else world.resetRack();
    }
    if (t >= SW.liftAll[1] + 0.1) {
      S.sweep = null;
      const match = S.online && S.online.state.match;
      if (S.next.over && !match) { gameOver(); return; }
      if (S.next.over) { waitTurn(); updateScoreboard(); return; }
      S.frame = S.next.frame; S.roll = S.next.roll;
      S.standing = null;          // the new rack is in place
      S.standingBefore = standingPins().length;
      updatePinmap(new Set(standingPins().map(p => p.index + 1)));
      updateScoreboard();
      enterAim();
      if (match && !match.yourTurn) waitTurn();
    }
  }

  function gameOver() {
    S.phase = 'over';
    const scores = computeScores(S.frames);
    const total = scores[9] || 0;
    let best = 0;
    try { best = +(localStorage.getItem('bowl.best') || 0); if (total > best) { localStorage.setItem('bowl.best', total); } } catch (e) { /* storage unavailable */ }
    $('finalscore').textContent = total;
    const strikes = S.frames.reduce((n, fr, f) => n + fr.filter((v, i) => v === 10 && (f < 9 ? i === 0 : freshRack10(fr, i))).length, 0);
    $('finalnote').textContent = (total > best && best > 0 ? 'New personal best! ' : best ? `Best: ${Math.max(best, total)} · ` : '') + `${strikes} strike${strikes === 1 ? '' : 's'}`;
    $('over').classList.add('show');
    updateScoreboard();
    enterAimCameraOnly();
  }
  function enterAimCameraOnly() {
    const x0 = boardX(S.stance);
    const portrait = innerWidth < innerHeight;
    S.camEye = [x0 * 0.6, portrait ? 1.5 : 1.32, 3.0]; S.camTgt = [x0 * 0.15, portrait ? -2.2 : -0.5, -18];
  }

  // ------------------------------------------------------------ online play
  // Motion is one record per 1/60 s: the ball then 10 pins, each [active, x, y, z, qx, qy, qz, qw].
  async function api(method, path, body) {
    const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
    return data;
  }

  async function decodeMotion(b64) {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Float32Array(await new Response(stream).arrayBuffer());
  }

  async function sendRoll() {
    const request = net = { reply: null };
    const input = { seq: S.online.seq, stance: S.stance, aim: S.aim, power: S.power, hook: S.hook, ball: S.ballIdx };
    try {
      const reply = await api('POST', `/api/games/${S.online.gameId}/rolls`, input);
      reply.frames = await decodeMotion(reply.motion);
      if (net === request) request.reply = reply;
    } catch (e) {
      enterAim();                               // throwing again resends the same roll number
      if (e.status === 409) window.Lobby.moved();   // closed week, not your turn, or another tab got there first
      showMsg('NOT SENT', e.message, 'dim');
    }
  }

  function playFrames(dt) {
    const { frames, events } = net.reply;
    const STRIDE = 88, count = frames.length / STRIDE;
    net.clock += dt;
    const target = Math.min(count, Math.floor(net.clock * 60) + 1);
    for (; net.i < target; net.i++) {
      const at = net.i * STRIDE;
      [world.ball, ...world.pins].forEach((body, k) => {
        const o = at + k * 8;
        body.active = !!frames[o];
        for (let n = 0; n < 3; n++) { body.v[n] = net.i ? (frames[o + 1 + n] - body.p[n]) * 60 : 0; body.p[n] = frames[o + 1 + n]; }
        for (let n = 0; n < 4; n++) body.q[n] = frames[o + 4 + n];
        body.update();
      });
      for (const e of events[net.i] || []) world.events.push(e);
      if (S.contactT == null && net.i >= net.reply.contactFrame && net.reply.contactFrame >= 0) S.contactT = net.i / 60;
    }
    return net.i >= count;
  }

  function applyServerPins() {
    const { standing } = net.reply;
    S.standing = new Set(standing.map(p => p.i));
    for (const p of standing) world.placePin(world.pins[p.i], p.x, p.z, true);
    S.online.seq++;
    S.online.state = net.reply.state;
  }

  // put the table back the way the server has it
  function loadGame(state) {
    newGame();
    S.watching = null;
    S.online = { gameId: state.gameId, seq: state.seq, state };
    S.frames = state.frames; S.splits = state.splits; S.frame = state.frame; S.roll = state.roll;
    if (state.pins) {
      for (const p of world.pins) p.active = false;
      for (const p of state.pins) world.placePin(world.pins[p.i], p.x, p.z, true);
    }
    S.standingBefore = standingPins().length;
    updatePinmap(new Set(standingPins().map(p => p.index + 1)));
    $('restart').hidden = true;                 // saved games can't be thrown away
    if (state.over || (state.match && !state.match.yourTurn)) waitTurn();
    updateScoreboard();
  }

  // nothing to throw right now: watching, or the other bowler's turn
  function waitTurn() {
    S.phase = 'waiting'; S.charging = false;
    $('meter').classList.remove('on'); $('controls').classList.add('dim');
    enterAimCameraOnly();
  }

  async function play(context = {}) {
    const { state } = await api('POST', '/api/play', context);
    $('intro').classList.remove('show'); $('over').classList.remove('show');
    loadGame(state);
  }

  // play back a recorded roll; calls done() when the ball has finished
  async function watch(roll, done) {
    const frames = await decodeMotion(roll.motion);
    enterAim();
    S.contactT = null; world.events.length = 0;
    S.watching = done; S.ballBefore = S.ballIdx; S.ballIdx = roll.ball;
    net = { reply: { ...roll, frames }, i: 0, clock: 0 };
    $('controls').classList.add('dim');
    S.phase = 'rolling';
    Audio.release();
  }

  async function signIn(path) {
    $('autherr').textContent = '';
    try {
      await api('POST', path, { username: $('username').value, password: $('password').value });
      $('password').value = '';
      Audio.init();
      $('login').hidden = true; $('continue').hidden = false; $('menu').hidden = false;
      $('intro').classList.remove('show');
      window.Lobby.open();
    } catch (e) { $('autherr').textContent = e.message; }
  }

  // ------------------------------------------------------------ update
  const damp = (cur, tgt, k, dt) => { const f = 1 - Math.exp(-k * dt); for (let i = 0; i < 3; i++) cur[i] += (tgt[i] - cur[i]) * f; };

  function update(dt) {
    S.holdBob += dt;
    if (S.phase === 'aim') {
      if (S.charging) {
        S.chargeT += dt;
        S.power = 0.5 - 0.5 * Math.cos(S.chargeT * Math.PI * 2 / 1.6);
        $('fill').style.width = (S.power * 100).toFixed(1) + '%';
        $('meterval').textContent = ((5.4 + S.power * 4.3) * MPS_TO_MPH).toFixed(1) + ' mph';
      }
      Audio.roll(0, 'none');
    } else if (S.phase === 'release') {
      S.releaseT = Math.min(0.2, S.releaseT + dt);
      if (S.releaseT >= 0.2) launch();
    } else if (S.phase === 'rolling') {
      const b = world.ball;
      let done = false, gutter = false;
      if (S.watching || S.online) done = playFrames(dt);
      else { done = tracker.step(dt); gutter = tracker.wentGutter; S.contactT = tracker.contactT; }
      handleEvents();
      const spd = Math.hypot(b.v[0], b.v[2]);
      const inGutter = Math.abs(b.p[0]) > L.halfWidth && b.p[1] < PH.BALL_R - 0.01;
      Audio.roll(b.active && b.p[2] > L.pitZ ? spd : 0, inGutter ? 'gutter' : 'lane');
      if (done) {
        Audio.roll(0, 'none');
        if (S.watching) {
          const after = S.watching;
          S.watching = null; S.ballIdx = S.ballBefore;
          waitTurn();
          after();
        } else {
          if (S.online) { applyServerPins(); gutter = net.reply.wentGutter; }
          finishRoll(gutter);
        }
      }
    } else if (S.phase === 'result') {
      S.msgT += dt;
      if (!S.online) { world.advance(dt); handleEvents(); }
      if (S.msgT > 1.5) startSweep();
    } else if (S.phase === 'sweep') {
      updateSweep(dt);
    }
    updateCamera(dt);
  }

  function updateCamera(dt) {
    const b = world.ball;
    if (S.phase === 'rolling' || S.phase === 'release') {
      if (S.phase === 'release') return;
      const bz = b.p[2], bx = b.p[0];
      const near = clamp((-bz - 9) / 6, 0, 1);
      const eye = [bx * 0.7 * (1 - near), lerp(0.62, 0.78, near), Math.max(bz + 2.2, -14.6)];
      const tgt = [lerp(bx * 0.6, 0, near), lerp(0.1, 0.16, near), lerp(bz - 6, L.headPinZ - 0.45, near)];
      if (S.contactT != null) { eye[0] = 0; eye[1] = 0.95; eye[2] = -15.0; tgt[0] = 0; tgt[1] = 0.08; tgt[2] = L.headPinZ - 0.55; }
      damp(S.camEye, eye, S.contactT != null ? 2.0 : 5.5, dt);
      damp(S.camTgt, tgt, 5.5, dt);
    } else if (S.phase === 'result' || S.phase === 'sweep') {
      damp(S.camEye, [0, 1.0, -15.2], 2.0, dt);
      damp(S.camTgt, [0, 0.05, L.headPinZ - 0.6], 3.0, dt);
    }
  }

  // ------------------------------------------------------------ scene
  const static_ = [];
  const neighborOcc = (() => {
    const a = [];
    for (const s of PH.PIN_SPOTS) a.push(s.x, s.z, 0.085, 0.5);
    return new Float32Array(a);
  })();

  function buildStatic() {
    const m = R.m;
    const T = M4.translate;
    const mat0 = (color, gloss = 0) => ({ mat: 0, color, gloss });
    for (let k = -2; k <= 2; k++) {
      const x = k * LANE_SPACING;
      static_.push({ mesh: m.lane, model: T(x, 0, 0), mat: 3, lane: true, laneMode: 0, occ: k === 0 ? null : neighborOcc, ownLane: k === 0 });
      static_.push({ mesh: m.gutterL, model: T(x, 0, 0), mat: 7, color: [0.075, 0.075, 0.08], gloss: 0.14 });
      static_.push({ mesh: m.gutterR, model: T(x, 0, 0), mat: 7, color: [0.075, 0.075, 0.08], gloss: 0.14 });
      static_.push({ mesh: m.pitFloor, model: T(x, 0, 0), mat: 8, color: [0.02, 0.02, 0.02] });
      if (k !== 0) for (const s of PH.PIN_SPOTS) {
        static_.push({ mesh: m.pinLo, model: T(x + s.x, 0, s.z), mat: 1, shadow: Math.abs(k) === 1, mirror: true });
      }
    }
    for (let k = -3; k <= 2; k++) {
      const x = (k + 0.5) * LANE_SPACING;
      static_.push({ mesh: m.cap, model: T(x, 0, 0), ...mat0([0.035, 0.032, 0.036], 0.12) });
      static_.push({ mesh: m.kick, model: T(x, 0, 0), ...mat0([0.10, 0.08, 0.07], 0.3), mirror: true });
    }
    static_.push({ mesh: m.approach, model: M4.ident(), mat: 3, lane: true, laneMode: 1 });
    static_.push({ mesh: m.curtain, model: M4.ident(), mat: 8, color: [0.01, 0.01, 0.012] });
    static_.push({ mesh: m.mask, model: M4.ident(), mat: 5, tex: R.maskTex, mirror: true });
    static_.push({ mesh: m.maskFrame, model: M4.ident(), ...mat0([0.02, 0.02, 0.025]) });
    static_.push({ mesh: m.maskLip, model: M4.ident(), ...mat0([0.03, 0.03, 0.035], 0.4), mirror: true });
    static_.push({ mesh: m.ceiling, model: M4.ident(), mat: 8, color: [0.02, 0.02, 0.025], noCull: true });
    for (let k = -2; k <= 2; k++) for (let z = 2.6; z > -16; z -= 2.6) {
      static_.push({ mesh: m.ceilLight, model: T(k * LANE_SPACING, 0, z), mat: 4, color: [5.5, 5.2, 4.7], noCull: true, mirror: true });
    }
    // ball return between our lane and the left neighbor
    const bx = -LANE_SPACING / 2;
    static_.push({ mesh: m.hood, model: T(bx, 0.02, 1.85), ...mat0([0.35, 0.03, 0.05], 0.8), shadow: true, mirror: true });
    static_.push({ mesh: m.returnBase, model: T(bx, 0, 1.9), ...mat0([0.06, 0.06, 0.07], 0.5), mirror: true });
    static_.push({ mesh: m.ballRack, model: T(bx, 0, 1.9), ...mat0([0.5, 0.5, 0.52], 0.9), mirror: true });
    const spare = [[1, 2.35], [3, 2.62]];
    for (const [ci, z] of spare) {
      const c = BALLS[ci];
      static_.push({ mesh: m.ball, model: M4.mul(T(bx, 0.16 + PH.BALL_R, z), rotY(ci * 1.3)), mat: 2, color: c.c1, color2: c.c2, holes: HOLES, shadow: true, mirror: true });
    }
  }

  function rotY(a) { const m = M4.ident(); const c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }

  const pinModels = world.pins.map(() => new Float32Array(16));
  const ballModel = new Float32Array(16);

  function buildScene() {
    const items = static_.slice();
    const m = R.m;
    // occluders for contact shadows on our lane
    const occ = [];
    for (const p of world.pins) {
      if (!p.active) continue;
      if (p.R[4] > 0.85 && p.p[1] < PH.PIN_COM + 0.02) occ.push(p.p[0], p.p[2], 0.085, 0.55);
      else if (p.p[1] < 0.12 && p.p[1] > -0.02) occ.push(p.p[0] + p.R[1] * 0.02, p.p[2] + p.R[7] * 0.02, 0.11, 0.3);
    }
    const b = world.ball;
    let ballPos = null;
    if (S.phase === 'aim' || S.phase === 'intro' || S.phase === 'over') ballPos = heldBallPos();
    else if (S.phase === 'release') {
      const t = ease(S.releaseT / 0.2), f = S.releaseFrom, x0 = boardX(S.stance);
      ballPos = [lerp(f[0], x0, t), lerp(f[1], PH.BALL_R, t * t), lerp(f[2], RELEASE_Z, t)];
    } else if (b.active && S.phase !== 'sweep') ballPos = null;
    if (b.active && (S.phase === 'rolling' || S.phase === 'result')) {
      M4.fromBody(b.R, b.p, 0, ballModel);
      if (b.p[1] > -0.05 && b.p[1] < 0.2) occ.push(b.p[0], b.p[2], 0.15, 0.55);
    } else if (ballPos) {
      ballModel.set(M4.translate(ballPos[0], ballPos[1], ballPos[2]));
    }
    const occArr = new Float32Array(occ.slice(0, 14 * 4));
    for (const it of items) if (it.ownLane) it.occ = occArr;

    const bc = BALLS[S.ballIdx];
    if ((b.active && (S.phase === 'rolling' || S.phase === 'result')) || ballPos) {
      items.push({ mesh: m.ball, model: ballModel, mat: 2, color: bc.c1, color2: bc.c2, holes: HOLES, shadow: true, mirror: true });
    }
    world.pins.forEach((p, i) => {
      if (!p.active) return;
      M4.fromBody(p.R, p.p, -PH.PIN_COM, pinModels[i]);
      items.push({ mesh: m.pin, model: pinModels[i], mat: 1, shadow: true, mirror: true });
    });
    // pinsetter
    if (S.sweep) {
      const s = S.sweep;
      items.push({ mesh: m.sweep, model: M4.translate(0, s.barY, s.barZ), mat: 0, color: [0.12, 0.12, 0.13], gloss: 0.5, shadow: true, mirror: true });
      items.push({ mesh: m.table, model: M4.translate(0, s.tableY, 0), mat: 0, color: [0.05, 0.05, 0.055], gloss: 0.2, shadow: true, mirror: true });
    }
    // aim guide
    if (S.phase === 'aim') {
      const x0 = boardX(S.stance);
      const len = 4.6;
      const model = M4.mul(M4.translate(x0, 0.004, RELEASE_Z), M4.mul(rotY(-S.aim), M4.scale(1, 1, len)));
      items.push({ mesh: m.aim, model, mat: 6, color: [0.35, 0.9, 1.0], alpha: 0.75, overlay: true });
      const tz = -4.57, tx = x0 + Math.tan(S.aim) * (-(tz - RELEASE_Z));
      items.push({ mesh: m.ring, model: M4.translate(tx, 0.005, tz), mat: 9, color: [0.35, 0.9, 1.0], alpha: 0.85, overlay: true });
    }
    return { items };
  }

  // ------------------------------------------------------------ input
  let pointerAiming = false;
  function aimFromPointer(e) {
    if (S.phase !== 'aim') return;
    R.setCamera(S.camEye, S.camTgt);
    const hit = R.pickLane(e.clientX, e.clientY);
    if (!hit) return;
    const x0 = boardX(S.stance);
    const hz = Math.min(hit[2], RELEASE_Z - 2.0);
    S.aim = clamp(Math.atan2(hit[0] - x0, -(hz - RELEASE_Z)), -0.085, 0.085);
  }
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || pointerAiming) aimFromPointer(e);
  });
  canvas.addEventListener('pointerdown', (e) => {
    Audio.init();
    if (e.button !== 0 || S.phase !== 'aim') return;
    pointerAiming = true;
    canvas.setPointerCapture(e.pointerId);
    aimFromPointer(e);
    startCharge();
  });
  const up = (e) => { if (pointerAiming) { pointerAiming = false; releaseBall(); } };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { pointerAiming = false; S.charging = false; $('meter').classList.remove('on'); });

  function moveStance(d) {
    if (S.phase !== 'aim' || S.charging) return;
    S.stance = clamp(S.stance + d, 3, 37);
    syncControls(); enterAim();
  }
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'SELECT'].includes(e.target.tagName) && (e.key !== ' ' || e.target.type !== 'range')) return;
    if (S.phase === 'intro' || $('lobby').classList.contains('show')) return;
    switch (e.key) {
      case 'ArrowLeft': moveStance(1); e.preventDefault(); break;
      case 'ArrowRight': moveStance(-1); e.preventDefault(); break;
      case 'a': case 'A': if (S.phase === 'aim') S.aim = clamp(S.aim - 0.002, -0.085, 0.085); break;
      case 'd': case 'D': if (S.phase === 'aim') S.aim = clamp(S.aim + 0.002, -0.085, 0.085); break;
      case 'q': case 'Q': S.hook = clamp(Math.round((S.hook - 0.05) * 100) / 100, -1, 1); syncControls(); break;
      case 'e': case 'E': S.hook = clamp(Math.round((S.hook + 0.05) * 100) / 100, -1, 1); syncControls(); break;
      case 'm': case 'M': toggleMute(); break;
      case ' ': if (!e.repeat) { Audio.init(); startCharge(); } e.preventDefault(); break;
    }
  });
  window.addEventListener('keyup', (e) => { if (e.key === ' ' && S.phase !== 'intro' && !$('lobby').classList.contains('show')) { releaseBall(); e.preventDefault(); } });

  $('left').addEventListener('click', () => moveStance(1));
  $('right').addEventListener('click', () => moveStance(-1));
  $('hook').addEventListener('input', (e) => { S.hook = e.target.value / 100; $('hookval').textContent = hookLabel(S.hook); });
  $('hook').addEventListener('change', (e) => e.target.blur());
  $('hook').addEventListener('pointerup', (e) => e.target.blur());
  function toggleMute() { Audio.setOn(!Audio.on); $('mute').textContent = Audio.on ? '🔊' : '🔇'; }
  $('mute').addEventListener('click', toggleMute);
  $('again').addEventListener('click', () => {
    if (!S.online) { newGame(true); return; }
    const league = S.online.state.league;
    play(league ? { leagueId: league.id } : {}).catch(e => window.Lobby.open().then(() => window.Lobby.say(e.message)));
  });
  $('restart').addEventListener('click', () => { if (S.phase === 'aim' || S.phase === 'over') newGame(); });
  $('start').addEventListener('click', () => { Audio.init(); $('intro').classList.remove('show'); S.online = null; $('restart').hidden = false; newGame(); });
  $('signin').addEventListener('click', () => signIn('/api/login'));
  $('register').addEventListener('click', () => signIn('/api/register'));
  // accounts only exist when the page comes from the game server
  api('GET', '/api/me').then(({ user }) => {
    $('account').hidden = false;
    if (user) { $('autherr').textContent = `Signed in as ${user}`; $('login').hidden = true; $('continue').hidden = false; $('menu').hidden = false; }
  }).catch(() => {});
  $('continue').addEventListener('click', () => { Audio.init(); $('intro').classList.remove('show'); window.Lobby.open(); });
  $('menu').addEventListener('click', () => { if (['aim', 'over', 'waiting', 'intro'].includes(S.phase)) window.Lobby.open(); });
  const sw = $('swatches');
  BALLS.forEach((b, i) => {
    const d = document.createElement('button');
    d.className = 'sw' + (i === 0 ? ' sel' : '');
    d.title = b.name;
    const c = (v) => `rgb(${v.map(x => Math.round(Math.pow(x, 1 / 1.6) * 255)).join(',')})`;
    d.style.background = `radial-gradient(circle at 35% 30%, ${c(b.c2)}, ${c(b.c1)} 70%)`;
    d.addEventListener('click', () => { S.ballIdx = i; [...sw.children].forEach((x, j) => x.classList.toggle('sel', j === i)); });
    sw.appendChild(d);
  });

  // ------------------------------------------------------------ main loop
  buildScoreboard();
  buildStatic();
  syncControls();
  updateScoreboard();
  enterAimCameraOnly();
  updatePinmap(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));

  function renderFrame(dt) {
    R.setCamera(S.camEye, S.camTgt, 0.62);
    R.render(buildScene(), dt);
  }

  // adaptive resolution: drop render scale if the GPU can't keep up
  let last = performance.now(), perfAcc = 0, perfN = 0, perfSkip = 30;
  function loop(now) {
    const raw = (now - last) / 1000; last = now;
    const dt = Math.min(0.05, raw);
    update(dt);
    renderFrame(dt);
    if (perfSkip > 0) perfSkip--;
    else if (!document.hidden && raw < 0.25) {
      perfAcc += raw; perfN++;
      if (perfN >= 90) {
        if (perfAcc / perfN > 0.026 && R.quality > 0.5) { R.quality -= 0.25; perfSkip = 30; }
        perfAcc = 0; perfN = 0;
      }
    }
    requestAnimationFrame(loop);
  }
  if (!TEST) { $('intro').classList.add('show'); requestAnimationFrame(loop); }

  // what the menus need from the game
  window.Game = {
    api, play, watch,
    load: (state) => { $('over').classList.remove('show'); loadGame(state); },
    phase: () => S.phase,
    current: () => S.online && S.online.state,
    seq: () => S.online && S.online.seq,
    show: (player) => { S.frames = player.frames; S.splits = player.splits; updateScoreboard(); },
    forget: () => { S.online = null; },
    signedIn: () => { $('menu').hidden = false; },
  };

  // hooks for automated testing
  window.__bowl = {
    S, world, R, computeScores, frameMarks, isSplit,
    tick(dt, n = 1) { for (let i = 0; i < n; i++) update(dt); },
    render(dt = 1 / 60) { renderFrame(dt); },
    start() { $('intro').classList.remove('show'); newGame(); },
    throwBall(stance, aim, power, hook) {
      S.stance = stance; S.aim = aim; S.hook = hook; enterAim();
      S.charging = true; S.power = power; releaseBall();
    },
  };
})();
