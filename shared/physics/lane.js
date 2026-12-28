// Oil pattern, wear, friction, and collision with the lane, gutters and pit
((PH) => {
const { LANE, addContact } = PH;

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

Object.assign(PH, { OIL_COLS, OIL_ROWS, OIL_CELL, OIL_WEAR, OIL_FLOOR, oilCells, oilAt, laneMu, envSphere });
})(typeof require === 'function' ? require('./namespace.js') : window.BowlingPhysics);
