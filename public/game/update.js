// Game: per-frame update and camera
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
    Sound.roll(0, 'none');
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
    Sound.roll(b.active && b.p[2] > L.pitZ ? spd : 0, inGutter ? 'gutter' : 'lane');
    if (done) {
      Sound.roll(0, 'none');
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
