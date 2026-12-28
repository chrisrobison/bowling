// Game: setup, constants and state
const { computeScores, freshRack10, isSplit, nextTurn, release, rollTracker } = BowlingRules;
const $ = (id) => document.getElementById(id);
const TEST = /[?&]test\b/.test(location.search);

const canvas = $('gl');
let R;
try { R = new GLRenderer(canvas); }
catch (e) { $('fatal').textContent = 'This game needs WebGL2: ' + e.message; $('fatal').style.display = 'flex'; throw e; }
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
