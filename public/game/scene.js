// Game: what gets drawn each frame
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
