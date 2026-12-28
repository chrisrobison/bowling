// Game: the sweep and pinsetter animation
function startSweep() {
  const keep = S.next.rack === 'keep';
  const grip = keep ? standingPins().map(p => ({ p, x: p.p[0], z: p.p[2] })) : [];
  for (const p of world.pins) { p.awake = false; p.v.fill(0); p.w.fill(0); }
  world.ball.active = false;
  S.sweep = { t: 0, keep, grip, barZ: L.headPinZ + 0.24, barY: 0.8, tableY: 1.2, dropped: new Set(), clunk1: false, clunk2: false };
  S.phase = 'sweep';
  Sound.machine(3.3);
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
  if (!s.clunk1 && t > SW.barDown[1]) { s.clunk1 = true; Sound.knock && Sound.ctx && Sound.knock(0.5, 0); }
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
