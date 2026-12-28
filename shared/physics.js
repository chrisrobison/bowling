// ============================================================================
//  BOWLING PHYSICS — rigid bodies, sequential-impulse contact solver
//  Units: meters, kilograms, seconds. Lane runs along -Z (foul line at z = 0).
// ============================================================================
const BowlingPhysics = (() => {
  const IN = 0.0254;
  const G = 9.81;

  // ---------------- Regulation lane geometry ----------------
  const LANE = {
    halfWidth: (41.5 * IN) / 2,      // 41.5" wide, 39 boards
    boardW: (41.5 * IN) / 39,
    gutterW: 9.25 * IN,
    gutterDepth: 1.875 * IN,
    headPinZ: -18.288,               // 60 ft foul line -> head pin
    pitDepth: 0.42,
    oilLength: 12.19,                // 40 ft house pattern
  };
  LANE.pitZ = LANE.headPinZ - 0.868; // tail plank / pit edge
  LANE.backZ = LANE.pitZ - 0.82;     // pit cushion
  LANE.wallX = LANE.halfWidth + LANE.gutterW;
  {
    const c = LANE.gutterW / 2, d = LANE.gutterDepth;
    LANE.gutterR = (c * c + d * d) / (2 * d);
    LANE.gutterCX = LANE.halfWidth + c;
    LANE.gutterCY = LANE.gutterR - d;
  }

  // ---------------- Pin spots (12" triangle) ----------------
  const SPACING = 12 * IN;
  const ROWD = SPACING * Math.sqrt(3) / 2;
  const PIN_GRID = [[0, 0], [-0.5, 1], [0.5, 1], [-1, 2], [0, 2], [1, 2], [-1.5, 3], [-0.5, 3], [0.5, 3], [1.5, 3]];
  const PIN_SPOTS = PIN_GRID.map(([c, r]) => ({ x: c * SPACING, z: LANE.headPinZ - r * ROWD }));

  // ---------------- Pin shape (USBC profile, inches: height, diameter) ----------------
  const PIN_PROFILE_IN = [
    [0, 2.03], [0.25, 2.35], [0.75, 2.828], [1.5, 3.42], [2.25, 3.906], [3.375, 4.51], [4.5, 4.766],
    [5.875, 4.563], [7.25, 3.703], [8.625, 2.472], [9.375, 1.965], [10, 1.797], [10.875, 1.87],
    [11.75, 2.094], [12.625, 2.406], [13.5, 2.547], [13.75, 2.54], [14.05, 2.42], [14.375, 2.2],
    [14.6, 1.86], [14.8, 1.3], [14.93, 0.75], [15, 0],
  ];
  const PIN_H = 15 * IN;
  const PIN_MASS = 1.55;
  const PIN_COM = 5.8 * IN; // center of gravity above base
  const PIN_BASE_R = 1.015 * IN;
  // Collision spheres along axis (height in, radius in)
  const PIN_SPHERES_IN = [
    [1.45, 1.3], [2.6, 1.92], [4.5, 2.36], [6.6, 2.0], [8.3, 1.35],
    [9.9, 0.92], [11.5, 1.05], [13.25, 1.25], [14.35, 0.72],
  ];
  const PIN_SPHERES = PIN_SPHERES_IN.map(([h, r]) => [h * IN - PIN_COM, r * IN]);
  const BASE_PTS = 10;

  function pinRadiusAt(hIn) {
    const P = PIN_PROFILE_IN;
    if (hIn <= 0) return P[0][1] / 2;
    for (let i = 1; i < P.length; i++) {
      if (hIn <= P[i][0]) {
        const t = (hIn - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
        return (P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t) / 2;
      }
    }
    return 0;
  }

  // Inertia of the pin from its profile (solid of revolution), scaled to regulation mass
  const PIN_I = (() => {
    const N = 900, H = 15, hc = PIN_COM / IN;
    let vol = 0, ia = 0, it = 0;
    for (let i = 0; i < N; i++) {
      const h = (i + 0.5) / N * H, dh = H / N, r = pinRadiusAt(h);
      const dV = Math.PI * r * r * dh;
      vol += dV; ia += 0.5 * dV * r * r; it += dV * (r * r / 4 + (h - hc) * (h - hc));
    }
    const k = PIN_MASS / vol * IN * IN;
    return [it * k, ia * k, it * k];
  })();

  // ---------------- Ball ----------------
  const BALL_R = 4.27 * IN;
  const BALL_MASS = 6.8;          // 15 lb
  const BALL_RG = 2.5 * IN;       // radius of gyration (core)
  const BALL_I = BALL_MASS * BALL_RG * BALL_RG;

  // ---------------- Rigid body ----------------
  class Body {
    constructor(kind, mass, I) {
      this.kind = kind;
      this.m = mass; this.invM = 1 / mass;
      this.invIb = [1 / I[0], 1 / I[1], 1 / I[2]];
      this.p = [0, 0, 0]; this.q = [0, 0, 0, 1];
      this.v = [0, 0, 0]; this.w = [0, 0, 0];
      this.R = new Float64Array(9); this.invIw = new Float64Array(9);
      this.awake = true; this.active = true; this.stillT = 0;
      this.update();
    }
    update() {
      const [x, y, z, w] = this.q, R = this.R;
      R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
      R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
      R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
      const ib = this.invIb, M = this.invIw;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
        M[i * 3 + j] = R[i * 3] * ib[0] * R[j * 3] + R[i * 3 + 1] * ib[1] * R[j * 3 + 1] + R[i * 3 + 2] * ib[2] * R[j * 3 + 2];
    }
  }

  // ---------------- Contacts ----------------
  class Contact {
    constructor() { this.a = null; this.b = null; }
  }
  const pool = [];
  let nContacts = 0;
  function newContact() {
    if (nContacts >= pool.length) pool.push(new Contact());
    return pool[nContacts++];
  }

  function addContact(a, b, px, py, pz, nx, ny, nz, depth, mu, e, tag) {
    const c = newContact();
    c.a = a; c.b = b; c.px = px; c.py = py; c.pz = pz;
    c.nx = nx; c.ny = ny; c.nz = nz; c.depth = depth; c.mu = mu; c.e = e; c.tag = tag;
  }

  // effective inverse mass along direction d at contact
  function kAlong(c, dx, dy, dz) {
    let k = c.a.invM;
    {
      const rx = c.ray * dz - c.raz * dy, ry = c.raz * dx - c.rax * dz, rz = c.rax * dy - c.ray * dx;
      const M = c.a.invIw;
      const ix = M[0] * rx + M[1] * ry + M[2] * rz, iy = M[3] * rx + M[4] * ry + M[5] * rz, iz = M[6] * rx + M[7] * ry + M[8] * rz;
      k += rx * ix + ry * iy + rz * iz;
    }
    if (c.b) {
      k += c.b.invM;
      const rx = c.rby * dz - c.rbz * dy, ry = c.rbz * dx - c.rbx * dz, rz = c.rbx * dy - c.rby * dx;
      const M = c.b.invIw;
      const ix = M[0] * rx + M[1] * ry + M[2] * rz, iy = M[3] * rx + M[4] * ry + M[5] * rz, iz = M[6] * rx + M[7] * ry + M[8] * rz;
      k += rx * ix + ry * iy + rz * iz;
    }
    return k;
  }

  const tv = [0, 0, 0];
  function relVel(c) {
    const a = c.a, av = a.v, aw = a.w;
    let x = av[0] + aw[1] * c.raz - aw[2] * c.ray;
    let y = av[1] + aw[2] * c.rax - aw[0] * c.raz;
    let z = av[2] + aw[0] * c.ray - aw[1] * c.rax;
    if (c.b) {
      const bv = c.b.v, bw = c.b.w;
      x -= bv[0] + bw[1] * c.rbz - bw[2] * c.rby;
      y -= bv[1] + bw[2] * c.rbx - bw[0] * c.rbz;
      z -= bv[2] + bw[0] * c.rby - bw[1] * c.rbx;
    }
    tv[0] = x; tv[1] = y; tv[2] = z;
    return tv;
  }

  function applyImpulse(c, jx, jy, jz) {
    const a = c.a;
    a.v[0] += jx * a.invM; a.v[1] += jy * a.invM; a.v[2] += jz * a.invM;
    {
      const tx = c.ray * jz - c.raz * jy, ty = c.raz * jx - c.rax * jz, tz = c.rax * jy - c.ray * jx;
      const M = a.invIw;
      a.w[0] += M[0] * tx + M[1] * ty + M[2] * tz;
      a.w[1] += M[3] * tx + M[4] * ty + M[5] * tz;
      a.w[2] += M[6] * tx + M[7] * ty + M[8] * tz;
    }
    const b = c.b;
    if (b) {
      b.v[0] -= jx * b.invM; b.v[1] -= jy * b.invM; b.v[2] -= jz * b.invM;
      const tx = c.rby * jz - c.rbz * jy, ty = c.rbz * jx - c.rbx * jz, tz = c.rbx * jy - c.rby * jx;
      const M = b.invIw;
      b.w[0] -= M[0] * tx + M[1] * ty + M[2] * tz;
      b.w[1] -= M[3] * tx + M[4] * ty + M[5] * tz;
      b.w[2] -= M[6] * tx + M[7] * ty + M[8] * tz;
    }
  }

  // ---------------- Oil wear ----------------
  // Grid of oil remaining (1 = fresh, 0 = dry): one column per board, one row per slice of the pattern.
  const OIL_COLS = 39, OIL_ROWS = 40;
  const OIL_CELL = LANE.oilLength / OIL_ROWS;
  const OIL_WEAR = 0.02;     // fraction one pass removes from the boards under the ball (tune here)
  const OIL_FLOOR = 0.15;    // a track never goes completely dry

  // the cells around a lane position, with bilinear weights
  function oilCells(x, z, fn) {
    const c = clamp((x + LANE.halfWidth) / LANE.boardW - 0.5, 0, OIL_COLS - 1);
    const r = clamp(-z / OIL_CELL - 0.5, 0, OIL_ROWS - 1);
    const c0 = Math.floor(c), r0 = Math.floor(r), fc = c - c0, fr = r - r0;
    const c1 = Math.min(c0 + 1, OIL_COLS - 1), r1 = Math.min(r0 + 1, OIL_ROWS - 1);
    fn(r0 * OIL_COLS + c0, (1 - fr) * (1 - fc)); fn(r0 * OIL_COLS + c1, (1 - fr) * fc);
    fn(r1 * OIL_COLS + c0, fr * (1 - fc)); fn(r1 * OIL_COLS + c1, fr * fc);
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function oilAt(map, x, z) {
    let v = 0;
    oilCells(x, z, (i, w) => { v += map[i] * w; });
    return v;
  }

  // ---------------- Lane friction (oil pattern) ----------------
  function laneMu(x, z, remaining = 1) {
    const d = -z;
    const ax = Math.abs(x);
    // crown: outside boards hold a little more friction even in the oil
    const edge = Math.min(1, Math.max(0, (ax - 0.22) / 0.26));
    const fresh = 0.022 + 0.03 * edge * edge;
    const oil = fresh + (0.21 - fresh) * (1 - remaining);   // worn boards grip more
    if (d < LANE.oilLength) return oil;
    const t = Math.min(1, (d - LANE.oilLength) / 1.6);
    const s = t * t * (3 - 2 * t);
    return oil + (0.21 - oil) * s;
  }

  // ---------------- Environment collision for a sphere ----------------
  function envSphere(body, cx, cy, cz, r, isBall, oilMap) {
    const L = LANE;
    const ax = Math.abs(cx), sx = cx < 0 ? -1 : 1;
    const inPit = cz < L.pitZ || (cy < -0.06 && cz < L.pitZ + 0.35);
    if (!inPit) {
      if (ax <= L.halfWidth) {
        const d = r - cy;
        if (d > 0) {
          if (isBall) addContact(body, null, cx, 0, cz, 0, 1, 0, d, laneMu(cx, cz, oilAt(oilMap, cx, cz)), 0.0, 'lane');
          else addContact(body, null, cx, 0, cz, 0, 1, 0, d, 0.22, 0.32, 'deck');
        }
      } else {
        // lane edge (corner between lane surface and gutter)
        if (r > 0) {
          const ex = sx * L.halfWidth, dx = cx - ex, dy = cy, dd = Math.hypot(dx, dy);
          if (dd < r && dd > 1e-7) addContact(body, null, ex, 0, cz, dx / dd, dy / dd, 0, r - dd, 0.2, 0.1, 'edge');
        }
        // gutter (concave arc)
        if (ax < L.wallX) {
          const gx = sx * L.gutterCX, gy = L.gutterCY;
          const ox = cx - gx, oy = cy - gy, od = Math.hypot(ox, oy);
          if (od + r > L.gutterR && od > 1e-7) {
            const ux = ox / od, uy = oy / od;
            const py = gy + uy * L.gutterR;
            if (py <= 0.002) addContact(body, null, gx + ux * L.gutterR, py, cz, -ux, -uy, 0, od + r - L.gutterR,
              isBall ? 0.18 : 0.25, isBall ? 0.05 : 0.3, 'gutter');
          }
        }
      }
    } else {
      // tail plank edge
      if (r > 0 && ax <= L.wallX && cy > -r) {
        const dz = cz - L.pitZ, dy = cy, dd = Math.hypot(dy, dz);
        if (dd < r && dd > 1e-7 && dz < 0) addContact(body, null, cx, 0, L.pitZ, 0, dy / dd, dz / dd, r - dd, 0.3, 0.2, 'edge');
      }
      // vertical front face of the pit
      if (cy < 0 && cz + r > L.pitZ) addContact(body, null, cx, cy, L.pitZ, 0, 0, -1, cz + r - L.pitZ, 0.4, 0.1, 'pitwall');
      const d = r - (cy + L.pitDepth);
      if (d > 0) addContact(body, null, cx, -L.pitDepth, cz, 0, 1, 0, d, 0.7, 0.02, 'pit');
    }
    // pit cushion
    if (cz - r < L.backZ) addContact(body, null, cx, cy, L.backZ, 0, 0, 1, L.backZ - (cz - r), 0.8, 0.0, 'cushion');
    // side kickbacks / dividers
    if (ax + r > L.wallX) addContact(body, null, sx * L.wallX, cy, cz, -sx, 0, 0, ax + r - L.wallX, 0.25, isBall ? 0.1 : 0.42, 'kickback');
  }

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
      nContacts = 0;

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

  return {
    IN, LANE, PIN_SPOTS, PIN_PROFILE_IN, PIN_H, PIN_COM, PIN_MASS, PIN_I, PIN_SPHERES, PIN_BASE_R,
    BALL_R, BALL_MASS, World, Body, laneMu, pinRadiusAt,
  };
})();
if (typeof module !== 'undefined') module.exports = BowlingPhysics;
