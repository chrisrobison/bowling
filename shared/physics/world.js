// The simulation: ball, pins and the step loop
((PH) => {
const { G, LANE, PIN_SPOTS, PIN_COM, PIN_MASS, PIN_I, PIN_SPHERES, PIN_BASE_R, BASE_PTS, BALL_R, BALL_MASS, BALL_I,
  Body, kAlong, relVel, applyImpulse, addContact, contactPool, contactCount, clearContacts,
  OIL_COLS, OIL_ROWS, OIL_CELL, OIL_WEAR, OIL_FLOOR, oilCells, oilAt, envSphere } = PH;

// ---------------- World ----------------
class World {
  constructor() {
    this.ball = new Body('ball', BALL_MASS, [BALL_I, BALL_I, BALL_I]);
    this.ball.active = false;
    this.pins = PIN_SPOTS.map((s, i) => {
      const b = new Body('pin', PIN_MASS, PIN_I);
      b.index = i; b.spot = s;
      b.ws = new Float64Array(PIN_SPHERES.length * 3);
      return b;
    });
    this.time = 0;
    this.events = [];
    this.substep = 1 / 720;
    this.iterations = 12;
    this.acc = 0;
    this.oil = new Float32Array(OIL_COLS * OIL_ROWS);
    this.wear = new Float32Array(OIL_COLS * OIL_ROWS);  // from the current roll, applied before the next
    this.resetOil();
    this.resetRack();
  }

  resetOil() { this.oil.fill(1); this.wear.fill(0); }

  applyWear() {
    for (let i = 0; i < this.oil.length; i++) this.oil[i] = Math.max(OIL_FLOOR, this.oil[i] - this.wear[i]);
    this.wear.fill(0);
  }

  // the ball picks up oil from the boards it rolls over
  trackWear(dt) {
    const b = this.ball, x = b.p[0], z = b.p[2];
    if (!b.active || b.p[1] > BALL_R + 0.003 || Math.abs(x) > LANE.halfWidth || -z > LANE.oilLength) return;
    const amount = OIL_WEAR * Math.hypot(b.v[0], b.v[2]) * dt / OIL_CELL;
    // contact track is spread across three boards
    for (const [off, share] of [[-1, 0.5], [0, 1], [1, 0.5]])
      oilCells(x + off * LANE.boardW, z, (i, w) => { this.wear[i] += amount * share * w; });
  }

  resetRack() {
    for (const p of this.pins) this.placePin(p, p.spot.x, p.spot.z, true);
  }

  placePin(p, x, z, on) {
    p.p[0] = x; p.p[1] = PIN_COM; p.p[2] = z;
    p.q[0] = 0; p.q[1] = 0; p.q[2] = 0; p.q[3] = 1;
    p.v.fill(0); p.w.fill(0);
    p.awake = false; p.active = on; p.stillT = 0; p.touched = false;
    p.update();
  }

  launch(x, angle, speed, hook, revs) {
    this.applyWear();
    const b = this.ball;
    b.active = true; b.awake = true;
    const dx = Math.sin(angle), dz = -Math.cos(angle);
    b.p[0] = x; b.p[1] = BALL_R; b.p[2] = -0.3;
    b.q[0] = 0; b.q[1] = 0; b.q[2] = 0; b.q[3] = 1;
    b.v[0] = dx * speed; b.v[1] = 0; b.v[2] = dz * speed;
    // rotation: axis rotation theta between pure forward roll (0) and pure side roll (90deg)
    const W = revs != null ? revs : 29 + 10 * Math.abs(hook);   // rev rate rad/s (~275 - 370 rpm)
    const th = hook * 1.05;                     // axis rotation, up to 60 degrees
    // forward-roll axis = up x d = (dz, 0, -dx); side-roll axis = d
    const rx = dz, rz = -dx;
    b.w[0] = W * (Math.cos(th) * rx + Math.sin(th) * dx);
    b.w[1] = 0;
    b.w[2] = W * (Math.cos(th) * rz + Math.sin(th) * dz);
    b.update();
    this.time = 0;
  }

  pinWorldSpheres(p) {
    const R = p.R, ux = R[1], uy = R[4], uz = R[7];
    const ws = p.ws;
    for (let i = 0; i < PIN_SPHERES.length; i++) {
      const h = PIN_SPHERES[i][0];
      ws[i * 3] = p.p[0] + ux * h; ws[i * 3 + 1] = p.p[1] + uy * h; ws[i * 3 + 2] = p.p[2] + uz * h;
    }
  }

  wake(p) {
    if (!p.awake) { p.awake = true; p.stillT = 0; p.touched = true; }
  }

  step(dt) {
    const ball = this.ball, pins = this.pins;
    clearContacts();

    // gravity
    if (ball.active) ball.v[1] -= G * dt;
    for (const p of pins) if (p.active && p.awake) p.v[1] -= G * dt;

    for (const p of pins) if (p.active) this.pinWorldSpheres(p);

    // --- wake pass (ball and awake pins wake overlapping sleepers)
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const p of pins) {
        if (!p.active || p.awake) continue;
        if (ball.active) {
          const dx = ball.p[0] - p.p[0], dy = ball.p[1] - p.p[1], dz = ball.p[2] - p.p[2];
          if (dx * dx + dy * dy + dz * dz < (BALL_R + 0.27) ** 2 && this.ballPin(p, false)) { this.wake(p); changed = true; continue; }
        }
        for (const o of pins) {
          if (o === p || !o.active || !o.awake) continue;
          const dx = o.p[0] - p.p[0], dy = o.p[1] - p.p[1], dz = o.p[2] - p.p[2];
          if (dx * dx + dy * dy + dz * dz < 0.25 && this.pinPin(o, p, false)) { this.wake(p); changed = true; break; }
        }
      }
      if (!changed) break;
    }

    // --- contact generation
    if (ball.active) {
      envSphere(ball, ball.p[0], ball.p[1], ball.p[2], BALL_R, true, this.oil);
      for (const p of pins) {
        if (!p.active || !p.awake) continue;
        const dx = ball.p[0] - p.p[0], dy = ball.p[1] - p.p[1], dz = ball.p[2] - p.p[2];
        if (dx * dx + dy * dy + dz * dz < (BALL_R + 0.27) ** 2) this.ballPin(p, true);
      }
    }
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      if (!p.active || !p.awake) continue;
      const ws = p.ws;
      for (let s = 0; s < PIN_SPHERES.length; s++) envSphere(p, ws[s * 3], ws[s * 3 + 1], ws[s * 3 + 2], PIN_SPHERES[s][1], false);
      // base rim points
      const R = p.R, hb = -PIN_COM;
      for (let k = 0; k < BASE_PTS; k++) {
        const a = k / BASE_PTS * Math.PI * 2;
        const lx = Math.cos(a) * PIN_BASE_R, lz = Math.sin(a) * PIN_BASE_R;
        const wx = p.p[0] + R[0] * lx + R[1] * hb + R[2] * lz;
        const wy = p.p[1] + R[3] * lx + R[4] * hb + R[5] * lz;
        const wz = p.p[2] + R[6] * lx + R[7] * hb + R[8] * lz;
        envSphere(p, wx, wy, wz, 0, false);
      }
      for (let j = i + 1; j < pins.length; j++) {
        const o = pins[j];
        if (!o.active || !o.awake) continue;
        const dx = o.p[0] - p.p[0], dy = o.p[1] - p.p[1], dz = o.p[2] - p.p[2];
        if (dx * dx + dy * dy + dz * dz < 0.25) this.pinPin(p, o, true);
      }
    }

    // --- prepare
    const pool = contactPool(), nContacts = contactCount();
    const beta = 0.25, slop = 0.0004;
    for (let i = 0; i < nContacts; i++) {
      const c = pool[i];
      c.rax = c.px - c.a.p[0]; c.ray = c.py - c.a.p[1]; c.raz = c.pz - c.a.p[2];
      if (c.b) { c.rbx = c.px - c.b.p[0]; c.rby = c.py - c.b.p[1]; c.rbz = c.pz - c.b.p[2]; }
      c.kN = 1 / kAlong(c, c.nx, c.ny, c.nz);
      const vr = relVel(c);
      const vn = vr[0] * c.nx + vr[1] * c.ny + vr[2] * c.nz;
      c.vn0 = vn;
      const bounce = vn < -0.35 ? -c.e * vn : 0;
      const push = Math.min(0.8, beta * Math.max(0, c.depth - slop) / dt);
      c.target = Math.max(bounce, push);
      // tangent basis
      let tx = vr[0] - vn * c.nx, ty = vr[1] - vn * c.ny, tz = vr[2] - vn * c.nz;
      let tl = Math.hypot(tx, ty, tz);
      if (tl < 1e-6) {
        if (Math.abs(c.nx) < 0.9) { tx = 0; ty = c.nz; tz = -c.ny; } else { tx = -c.nz; ty = 0; tz = c.nx; }
        tl = Math.hypot(tx, ty, tz);
      }
      tx /= tl; ty /= tl; tz /= tl;
      c.t1x = tx; c.t1y = ty; c.t1z = tz;
      c.t2x = c.ny * tz - c.nz * ty; c.t2y = c.nz * tx - c.nx * tz; c.t2z = c.nx * ty - c.ny * tx;
      c.kT1 = 1 / kAlong(c, c.t1x, c.t1y, c.t1z);
      c.kT2 = 1 / kAlong(c, c.t2x, c.t2y, c.t2z);
      c.accN = 0; c.accT1 = 0; c.accT2 = 0;
      // impact events (for audio)
      if (vn < -0.25 && c.tag !== 'lane') {
        const mred = c.b ? 1 / (c.a.invM + c.b.invM) : c.a.m;
        this.events.push({ tag: c.tag, kind: c.b ? c.a.kind + '-' + c.b.kind : c.a.kind, speed: -vn, impulse: -vn * mred, x: c.px, y: c.py, z: c.pz });
      }
    }

    // --- solve
    for (let it = 0; it < this.iterations; it++) {
      for (let i = 0; i < nContacts; i++) {
        const c = pool[i];
        let vr = relVel(c);
        const vn = vr[0] * c.nx + vr[1] * c.ny + vr[2] * c.nz;
        let dl = (c.target - vn) * c.kN;
        const nAcc = Math.max(0, c.accN + dl);
        dl = nAcc - c.accN; c.accN = nAcc;
        if (dl !== 0) applyImpulse(c, c.nx * dl, c.ny * dl, c.nz * dl);
        // friction (circular cone)
        vr = relVel(c);
        const v1 = vr[0] * c.t1x + vr[1] * c.t1y + vr[2] * c.t1z;
        const v2 = vr[0] * c.t2x + vr[1] * c.t2y + vr[2] * c.t2z;
        let n1 = c.accT1 - v1 * c.kT1, n2 = c.accT2 - v2 * c.kT2;
        const maxF = c.mu * c.accN, mag = Math.hypot(n1, n2);
        if (mag > maxF) { const s = maxF / mag; n1 *= s; n2 *= s; }
        const d1 = n1 - c.accT1, d2 = n2 - c.accT2;
        c.accT1 = n1; c.accT2 = n2;
        if (d1 !== 0 || d2 !== 0)
          applyImpulse(c, c.t1x * d1 + c.t2x * d2, c.t1y * d1 + c.t2y * d2, c.t1z * d1 + c.t2z * d2);
      }
    }

    // --- integrate
    if (ball.active) {
      const inPit = ball.p[2] < LANE.pitZ;
      this.integrate(ball, dt, inPit ? 1.5 : 0, inPit ? 1.5 : 0);
    }
    for (const p of pins) {
      if (!p.active || !p.awake) continue;
      // lying pins lose energy quickly (rolling resistance on an uneven profile)
      const lying = Math.abs(p.R[4]) < 0.6;
      this.integrate(p, dt, lying ? 0.6 : 0.05, lying ? 2.2 : 0.35);
      // sleep detection
      const sv = p.v[0] ** 2 + p.v[1] ** 2 + p.v[2] ** 2, sw = p.w[0] ** 2 + p.w[1] ** 2 + p.w[2] ** 2;
      if (sv < 0.0004 && sw < 0.01) { p.stillT += dt; if (p.stillT > 0.6) { p.awake = false; p.v.fill(0); p.w.fill(0); } }
      else p.stillT = 0;
      if (p.p[1] < -1.5) { p.active = false; }
      if (p.p[2] < LANE.pitZ - 0.05 && p.p[1] < -0.2) { // pit: heavy damping (curtain + pit mat)
        const f = Math.exp(-3 * dt); p.v[0] *= f; p.v[2] *= f; p.w[0] *= f; p.w[1] *= f; p.w[2] *= f;
      }
    }
    if (ball.active && (ball.p[1] < -1.2 || ball.p[2] < LANE.backZ - 1)) ball.active = false;
    this.trackWear(dt);
    this.time += dt;
  }

  integrate(b, dt, linDamp, angDamp) {
    if (linDamp) { const f = Math.exp(-linDamp * dt); b.v[0] *= f; b.v[1] *= f; b.v[2] *= f; }
    if (angDamp) { const f = Math.exp(-angDamp * dt); b.w[0] *= f; b.w[1] *= f; b.w[2] *= f; }
    b.p[0] += b.v[0] * dt; b.p[1] += b.v[1] * dt; b.p[2] += b.v[2] * dt;
    const [wx, wy, wz] = b.w, q = b.q;
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3], h = 0.5 * dt;
    q[0] = qx + h * (wx * qw + wy * qz - wz * qy);
    q[1] = qy + h * (wy * qw + wz * qx - wx * qz);
    q[2] = qz + h * (wz * qw + wx * qy - wy * qx);
    q[3] = qw + h * (-wx * qx - wy * qy - wz * qz);
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
    b.update();
  }

  // sphere-sphere tests (create=false only checks overlap)
  ballPin(p, create) {
    const b = this.ball, ws = p.ws;
    let hit = false;
    for (let s = 0; s < PIN_SPHERES.length; s++) {
      const r = PIN_SPHERES[s][1];
      const dx = b.p[0] - ws[s * 3], dy = b.p[1] - ws[s * 3 + 1], dz = b.p[2] - ws[s * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz, rr = BALL_R + r + (create ? 0 : 0.004);
      if (d2 < rr * rr) {
        hit = true;
        if (!create) return true;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d;
        const px = ws[s * 3] + nx * r, py = ws[s * 3 + 1] + ny * r, pz = ws[s * 3 + 2] + nz * r;
        addContact(b, p, px, py, pz, nx, ny, nz, BALL_R + r - d, 0.12, 0.62, 'ball-pin');
        p.touched = true;
      }
    }
    return hit;
  }

  pinPin(p, o, create) {
    const a = p.ws, c = o.ws;
    let hit = false;
    for (let i = 0; i < PIN_SPHERES.length; i++) {
      const ri = PIN_SPHERES[i][1];
      for (let j = 0; j < PIN_SPHERES.length; j++) {
        const rj = PIN_SPHERES[j][1];
        const dx = a[i * 3] - c[j * 3], dy = a[i * 3 + 1] - c[j * 3 + 1], dz = a[i * 3 + 2] - c[j * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz, rr = ri + rj + (create ? 0 : 0.003);
        if (d2 < rr * rr) {
          hit = true;
          if (!create) return true;
          const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d, nz = dz / d;
          const px = c[j * 3] + nx * rj, py = c[j * 3 + 1] + ny * rj, pz = c[j * 3 + 2] + nz * rj;
          addContact(p, o, px, py, pz, nx, ny, nz, ri + rj - d, 0.28, 0.45, 'pin-pin');
        }
      }
    }
    return hit;
  }

  advance(frameDt, maxSteps = 40) {
    this.acc += Math.min(frameDt, 0.05);
    let n = 0;
    while (this.acc >= this.substep && n < maxSteps) { this.step(this.substep); this.acc -= this.substep; n++; }
    if (n >= maxSteps) this.acc = 0;
    return n;
  }

  isPinDown(p) {
    if (!p.active) return true;
    if (p.p[2] < LANE.pitZ - 0.02) return true;
    if (Math.abs(p.p[0]) > LANE.halfWidth + 0.01) return true;
    if (p.R[4] < Math.cos(28 * Math.PI / 180)) return true;
    if (p.p[1] < PIN_COM - 0.04) return true;
    return false;
  }

  // settled = every pin still on the deck has (nearly) stopped
  allSettled() {
    for (const p of this.pins) {
      if (!p.active || !p.awake) continue;
      const offDeck = p.p[2] < LANE.pitZ || Math.abs(p.p[0]) > LANE.halfWidth + 0.03 || p.p[1] < -0.05;
      if (offDeck) continue;
      const sv = Math.hypot(p.v[0], p.v[1], p.v[2]), sw = Math.hypot(p.w[0], p.w[1], p.w[2]);
      if (sv > 0.04 || sw > 0.4) return false;
    }
    return true;
  }
}

Object.assign(PH, { World });
})(typeof require === 'function' ? require('./namespace.js') : window.BowlingPhysics);
