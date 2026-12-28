// Lane, pin and ball dimensions
((PH) => {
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

Object.assign(PH, { IN, G, LANE, PIN_SPOTS, PIN_PROFILE_IN, PIN_H, PIN_MASS, PIN_COM, PIN_BASE_R, PIN_SPHERES, BASE_PTS, PIN_I, BALL_R, BALL_MASS, BALL_I, pinRadiusAt });
})(typeof require === 'function' ? require('./namespace.js') : window.BowlingPhysics);
