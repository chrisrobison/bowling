// ============================================================================
//  RENDERER — raw WebGL2: shadow map, planar lane reflections, procedural
//  materials (maple/pine lane, lacquered pins, marbled reactive-resin ball)
// ============================================================================
const Renderer = (() => {
  const PH = BowlingPhysics, L = PH.LANE, IN = PH.IN;
  const CAP_W = 0.14;
  const LANE_SPACING = 2 * L.wallX + CAP_W;
  const KICK_Z0 = L.headPinZ + 0.62;      // where kickbacks begin
  const MASK_Z = L.headPinZ + 0.34;       // masking unit front
  const MASK_Y0 = 0.64, MASK_Y1 = 2.05;
  const CEIL_Y = 3.1;

  // -------------------------------------------------------------- math
  const M4 = {
    ident() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    mul(a, b, out = new Float32Array(16)) {
      const t = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        t[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      out.set(t); return out;
    },
    perspective(fovy, aspect, n, f) {
      const m = new Float32Array(16), t = 1 / Math.tan(fovy / 2);
      m[0] = t / aspect; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
      return m;
    },
    ortho(l, r, b, t, n, f) {
      const m = new Float32Array(16);
      m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
      m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); m[15] = 1;
      return m;
    },
    lookAt(e, c, up) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      const m = new Float32Array(16);
      m[0] = xx; m[4] = xy; m[8] = xz; m[1] = yx; m[5] = yy; m[9] = yz; m[2] = zx; m[6] = zy; m[10] = zz;
      m[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
      m[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
      m[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
      m[15] = 1;
      return m;
    },
    invert(m) {
      const inv = new Float32Array(16);
      inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
      inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
      inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
      inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
      inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
      inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
      inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
      inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
      inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
      inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
      inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
      inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
      inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
      inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
      inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
      inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
      let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
      det = 1 / det;
      for (let i = 0; i < 16; i++) inv[i] *= det;
      return inv;
    },
    translate(x, y, z) { const m = M4.ident(); m[12] = x; m[13] = y; m[14] = z; return m; },
    scale(x, y, z) { const m = M4.ident(); m[0] = x; m[5] = y; m[10] = z; return m; },
    // model from physics body (row-major R, position p), with local y offset
    fromBody(R, p, offY = 0, out = new Float32Array(16)) {
      out[0] = R[0]; out[1] = R[3]; out[2] = R[6]; out[3] = 0;
      out[4] = R[1]; out[5] = R[4]; out[6] = R[7]; out[7] = 0;
      out[8] = R[2]; out[9] = R[5]; out[10] = R[8]; out[11] = 0;
      out[12] = p[0] + R[1] * offY; out[13] = p[1] + R[4] * offY; out[14] = p[2] + R[7] * offY; out[15] = 1;
      return out;
    },
  };

  // -------------------------------------------------------------- geometry
  class Geo {
    constructor() { this.v = []; this.i = []; }
    vert(px, py, pz, nx, ny, nz, u, v) { this.v.push(px, py, pz, nx, ny, nz, u, v); return this.v.length / 8 - 1; }
    tri(a, b, c) { this.i.push(a, b, c); }
    quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  }

  function box(x0, x1, y0, y1, z0, z1) {
    const g = new Geo();
    const faces = [
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]],
      [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]],
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]],
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
    ];
    for (const f of faces) {
      const n = f[4];
      const uvOf = (p) => Math.abs(n[0]) > 0.5 ? [p[2], p[1]] : Math.abs(n[1]) > 0.5 ? [p[0], p[2]] : [p[0], p[1]];
      const idx = f.slice(0, 4).map(p => { const uv = uvOf(p); return g.vert(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]); });
      g.quad(idx[0], idx[1], idx[2], idx[3]);
    }
    return g;
  }

  // horizontal plane (y), uv = local (x, z)
  function planeXZ(x0, x1, z0, z1, y = 0) {
    const g = new Geo();
    const a = g.vert(x0, y, z1, 0, 1, 0, x0, z1), b = g.vert(x1, y, z1, 0, 1, 0, x1, z1);
    const c = g.vert(x1, y, z0, 0, 1, 0, x1, z0), d = g.vert(x0, y, z0, 0, 1, 0, x0, z0);
    g.quad(a, b, c, d);
    return g;
  }

  // vertical plane facing +z (normal +z) or -z
  function planeXY(x0, x1, y0, y1, z, nz = 1) {
    const g = new Geo();
    const a = g.vert(x0, y0, z, 0, 0, nz, 0, 0), b = g.vert(x1, y0, z, 0, 0, nz, 1, 0);
    const c = g.vert(x1, y1, z, 0, 0, nz, 1, 1), d = g.vert(x0, y1, z, 0, 0, nz, 0, 1);
    if (nz > 0) g.quad(a, b, c, d); else g.quad(b, a, d, c);
    return g;
  }

  function sphere(r, seg = 64, rings = 40) {
    const g = new Geo();
    for (let j = 0; j <= rings; j++) {
      const th = j / rings * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      for (let i = 0; i <= seg; i++) {
        const ph = i / seg * Math.PI * 2, x = st * Math.cos(ph), z = st * Math.sin(ph);
        g.vert(x * r, ct * r, z * r, x, ct, z, i / seg, j / rings);
      }
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      g.quad(a, a + 1, b + 1, b);
    }
    return g;
  }

  // surface of revolution around y; profile = [[r, y], ...] from bottom to top
  function lathe(profile, seg, capBottom = true) {
    const g = new Geo();
    const n = profile.length;
    const norms = profile.map((p, i) => {
      const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)];
      let dr = b[0] - a[0], dy = b[1] - a[1];
      let nx = dy, ny = -dr; const l = Math.hypot(nx, ny) || 1;
      return [nx / l, ny / l];
    });
    norms[n - 1] = [0, 1];
    const H = profile[n - 1][1];
    for (let j = 0; j < n; j++) {
      const [r, y] = profile[j], [nr, ny] = norms[j];
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        g.vert(r * c, y, r * s, nr * c, ny, nr * s, i / seg, y / H);
      }
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      g.quad(a, b, b + 1, a + 1);
    }
    if (capBottom) {
      const c0 = g.vert(0, profile[0][1], 0, 0, -1, 0, 0.5, 0);
      const base = g.v.length / 8;
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2;
        g.vert(profile[0][0] * Math.cos(a), profile[0][1], profile[0][0] * Math.sin(a), 0, -1, 0, i / seg, 0);
      }
      for (let i = 0; i < seg; i++) g.tri(c0, base + i, base + i + 1);
    }
    return g;
  }

  function catmull(pts, sub) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < sub; s++) {
        const t = s / sub, t2 = t * t, t3 = t2 * t;
        const f = k => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
        out.push([Math.max(0, f(0)), f(1)]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  function pinGeo(seg) {
    const prof = PH.PIN_PROFILE_IN.map(([h, d]) => [d / 2 * IN, h * IN]);
    return lathe(catmull(prof, 4), seg, true);
  }

  // concave gutter channel, extruded along z; side = +1 / -1
  function gutterGeo(side, z0, z1) {
    const g = new Geo();
    const N = 20;
    const cx = side * L.gutterCX, cy = L.gutterCY, R = L.gutterR;
    const a0 = Math.atan2(0 - cy, side * L.halfWidth - cx), a1 = Math.atan2(0 - cy, side * L.wallX - cx);
    let da = a1 - a0;
    if (side > 0 && da < 0) da += Math.PI * 2;
    if (side < 0 && da > 0) da -= Math.PI * 2;
    // pick the lower arc
    const pts = [];
    for (let k = 0; k <= N; k++) {
      const a = a0 + da * k / N;
      const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      pts.push([x, y, -(Math.cos(a)), -(Math.sin(a))]);
    }
    for (const [x, y, nx, ny] of pts) {
      g.vert(x, y, z0, nx, ny, 0, x, z0);
      g.vert(x, y, z1, nx, ny, 0, x, z1);
    }
    for (let k = 0; k < N; k++) {
      const a = k * 2, b = a + 2;
      if (side > 0) g.quad(a, a + 1, b + 1, b); else g.quad(a, b, b + 1, a + 1);
    }
    return g;
  }

  // flat ribbon on lane (aim line): local x in [-w/2, w/2], z from 0 to -len, uv.y = 0..1 along
  function ribbon(w, len) {
    const g = new Geo();
    const a = g.vert(-w / 2, 0, 0, 0, 1, 0, 0, 0), b = g.vert(w / 2, 0, 0, 0, 1, 0, 1, 0);
    const c = g.vert(w / 2, 0, -len, 0, 1, 0, 1, 1), d = g.vert(-w / 2, 0, -len, 0, 1, 0, 0, 1);
    g.quad(a, b, c, d);
    return g;
  }

  function ringGeo(r0, r1, seg = 48) {
    const g = new Geo();
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      g.vert(c * r0, 0, s * r0, 0, 1, 0, i / seg, 0);
      g.vert(c * r1, 0, s * r1, 0, 1, 0, i / seg, 1);
    }
    for (let i = 0; i < seg; i++) { const a = i * 2; g.quad(a, a + 1, a + 3, a + 2); }
    return g;
  }

  // ball return hood: half capsule along z
  function hoodGeo(w, h, len, seg = 24) {
    const g = new Geo();
    const prof = [];
    for (let k = 0; k <= seg; k++) {
      const a = Math.PI * k / seg;
      prof.push([Math.cos(a) * w / 2, Math.sin(a) * h, Math.cos(a), Math.sin(a) * (w / 2) / h]);
    }
    for (const [x, y, nx, ny] of prof) {
      const l = Math.hypot(nx, ny);
      g.vert(x, y, 0, nx / l, ny / l, 0, x, 0);
      g.vert(x, y, -len, nx / l, ny / l, 0, x, len);
    }
    for (let k = 0; k < seg; k++) { const a = k * 2; g.quad(a, a + 1, a + 3, a + 2); }
    // end caps
    for (const [z, nz] of [[0, 1], [-len, -1]]) {
      const c = g.vert(0, 0, z, 0, 0, nz, 0, 0);
      const base = g.v.length / 8;
      for (const [x, y] of prof) g.vert(x, y, z, 0, 0, nz, x, y);
      for (let k = 0; k < seg; k++) nz > 0 ? g.tri(c, base + k, base + k + 1) : g.tri(c, base + k + 1, base + k);
    }
    return g;
  }

  // -------------------------------------------------------------- shaders
  const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUv;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uMirror;
out vec3 vW; out vec3 vN; out vec2 vUv; out vec3 vObj;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vUv = aUv; vObj = aPos;
  w.y *= uMirror;
  gl_Position = uViewProj * w;
}`;

  const FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vW; in vec3 vN; in vec2 vUv; in vec3 vObj;
uniform int uMat;
uniform vec3 uColor, uColor2;
uniform float uGloss, uMirror, uAlpha, uExposure, uTime, uLaneMode;
uniform vec3 uCam;
uniform vec3 uSunDir, uSunCol, uDeckCol, uFillPos, uFillCol, uFogCol;
uniform mat4 uLightVP;
uniform sampler2DShadow uShadow;
uniform sampler2D uTex;
uniform vec4 uOcc[14];
uniform int uOccN;
uniform vec4 uHoles[3];
out vec4 frag;

const float LH = ${L.halfWidth.toFixed(6)};
const float BW = ${L.boardW.toFixed(6)};
const float HEADZ = ${L.headPinZ.toFixed(4)};
const float PITZ = ${L.pitZ.toFixed(4)};
const float SPACING = ${LANE_SPACING.toFixed(5)};
const float MASKZ = ${MASK_Z.toFixed(4)};

vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
float hash11(float n){ return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(hash21(i), hash21(i+vec2(1,0)), u.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), u.x), u.y); }
float hash31(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash31(i), hash31(i+vec3(1,0,0)), f.x), mix(hash31(i+vec3(0,1,0)), hash31(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i+vec3(0,0,1)), hash31(i+vec3(1,0,1)), f.x), mix(hash31(i+vec3(0,1,1)), hash31(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vnoise3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }

float shadowAt(vec3 P, vec3 N){
  vec4 s = uLightVP * vec4(P + N * 0.006, 1.0);
  vec3 p = s.xyz / s.w * 0.5 + 0.5;
  if (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1. || p.z > 1.) return 1.0;
  vec2 ts = 1.0 / vec2(textureSize(uShadow, 0));
  float r = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++)
    r += texture(uShadow, vec3(p.xy + vec2(float(i), float(j)) * ts * 1.6, p.z - 0.00015));
  return r / 9.0;
}

vec3 ambient(vec3 N){ return mix(vec3(0.045, 0.038, 0.034), vec3(0.20, 0.19, 0.21), N.y * .5 + .5); }

// procedural environment: ceiling light panels, masking unit glow, wood floor bounce
vec3 envColor(vec3 P, vec3 R){
  vec3 c;
  if (R.y > 0.02) {
    float t = (${CEIL_Y.toFixed(2)} - P.y) / R.y; vec3 h = P + R * t;
    float lx = abs(fract(h.x / SPACING + 0.5) - 0.5) * SPACING;
    float lz = abs(fract(h.z / 2.6) - 0.5) * 2.6;
    float panel = smoothstep(0.30, 0.24, lx) * smoothstep(0.72, 0.62, lz) * step(-16.5, h.z) * step(h.z, 5.0);
    c = mix(vec3(0.025, 0.022, 0.026), vec3(6.0, 5.6, 5.0), panel);
  } else {
    c = vec3(0.10, 0.065, 0.035) * (0.5 - 0.5 * R.y);
  }
  float toward = smoothstep(0.8, 1.0, -R.z) * smoothstep(0.45, 0.0, abs(R.y - 0.12));
  c += vec3(0.10, 0.08, 0.28) * toward;
  return c;
}

vec3 pointL(vec3 P, vec3 N, vec3 V, vec3 lp, vec3 lc, vec3 alb, float spec, float shin, float k){
  vec3 d = lp - P; float d2 = dot(d, d); vec3 Ld = d * inversesqrt(d2);
  float att = 1.0 / (1.0 + k * d2);
  float ndl = max(dot(N, Ld), 0.);
  float sp = pow(max(dot(N, normalize(Ld + V)), 0.), shin) * (shin + 8.) / 25.;
  return lc * att * (alb * ndl + spec * sp * ndl);
}

vec3 lit(vec3 P, vec3 N, vec3 V, vec3 alb, float spec, float shin, float sh, float ao){
  vec3 Ls = -uSunDir;
  float ndl = max(dot(N, Ls), 0.);
  float sp = pow(max(dot(N, normalize(Ls + V)), 0.), shin) * (shin + 8.) / 25.;
  vec3 c = uSunCol * sh * (alb * ndl + spec * sp * ndl);
  c += alb * ambient(N) * ao;
  // pin-deck lights (one per lane, hidden in the masking unit)
  float laneC = floor(P.x / SPACING + 0.5) * SPACING;
  c += pointL(P, N, V, vec3(laneC, 0.60, MASKZ - 0.05), uDeckCol, alb, spec, shin, 2.2) * ao;
  c += pointL(P, N, V, uFillPos, uFillCol, alb, spec, shin, 0.02);
  return c;
}

float occlusion(vec2 xz){
  float o = 1.0;
  for (int i = 0; i < 14; i++) {
    if (i >= uOccN) break;
    vec4 c = uOcc[i];
    vec2 d = xz - c.xy;
    o *= 1.0 - c.w * exp(-dot(d, d) / (c.z * c.z));
  }
  return o;
}

vec3 fog(vec3 c, vec3 P){
  float d = length(P - uCam);
  float f = 1.0 - exp(-d * 0.010);
  f = max(f, smoothstep(2.6, 4.6, abs(P.x)) * 0.92);
  return mix(c, uFogCol, f);
}

float band(float x, float c, float w){ float fw = fwidth(x) + 1e-4; return smoothstep(w + fw, w - fw, abs(x - c)); }

// ---------------------------------------------------------------- lane wood
vec3 laneAlbedo(vec2 lp, out float glossMask){
  float dist = -lp.y;
  float lane = 1.0 - uLaneMode;
  float bx = (lp.x + (lane > .5 ? LH : 40.0)) / BW;
  float bi = floor(bx), bf = fract(bx);
  float hb = hash11(bi * 7.13 + uLaneMode * 31.);
  float segL = 1.8 + hash11(bi * 3.7) * 2.6;
  float zz = dist + hash11(bi * 1.9) * segL;
  float si = floor(zz / segL), sf = fract(zz / segL);
  float hs = hash11(bi * 13.1 + si * 7.7);
  bool pine = lane > .5 && dist > 4.9 && dist < 18.05;
  bool deck = lane > .5 && dist > -HEADZ - 0.09;
  vec3 maple = lin(vec3(0.87, 0.67, 0.43));
  vec3 pineC = lin(vec3(0.82, 0.59, 0.35));
  vec3 wood = pine ? pineC : maple;
  if (uLaneMode > .5) wood = lin(vec3(0.86, 0.70, 0.50));
  if (deck) wood = lin(vec3(0.90, 0.74, 0.52));
  wood *= 0.84 + 0.26 * hs + 0.10 * (hb - .5);
  float g = vnoise(vec2(bf * 5.0 + bi * 3.1, zz * 1.2 + hs * 30.));
  float g2 = vnoise(vec2(bf * 23. + bi * 1.7, zz * 9.0));
  float grain = sin((bf * 2.0 + g * 2.6 + hs * 10.0) * 6.2831 * (pine ? 2.2 : 3.4)) * .5 + .5;
  float fw = fwidth(bx);
  float detail = clamp(1.0 - fw * 3.0, 0., 1.);
  wood *= mix(1.0, 0.86 + 0.16 * grain * (0.6 + 0.4 * g2), detail);
  float edge = min(bf, 1. - bf);
  float seam = (1. - smoothstep(0.0, 0.03 + fw, edge)) * detail;
  wood *= 1. - 0.32 * seam;
  float fj = fwidth(zz / segL);
  float joint = (1. - smoothstep(0., 0.0015 + fj, min(sf, 1. - sf))) * clamp(1. - fj * 30., 0., 1.);
  wood *= 1. - 0.28 * joint * (deck ? 0. : 1.);
  glossMask = 1.0;
  vec3 ink = lin(vec3(0.10, 0.05, 0.03));
  if (lane > .5) {
    // foul line
    wood = mix(wood, lin(vec3(0.02)), band(dist, 0.0, 0.0127));
    // targeting arrows (V shape between 13 and 16 ft)
    for (int k = 1; k <= 7; k++) {
      float b = float(k) * 5.0;
      float xb = LH - (b - 0.5) * BW;
      float tip = (16.0 - abs(b - 20.0) / 5.0) * 0.3048;
      float s = tip - dist;
      if (s > 0.0 && s < 0.17) {
        float w = s / 0.17 * BW * 0.62;
        float m = smoothstep(w + fwidth(lp.x), w - fwidth(lp.x), abs(lp.x - xb));
        wood = mix(wood, ink, m * 0.92);
      }
    }
    // guide dots at 7 ft
    for (int k = 0; k < 10; k++) {
      float b = k < 5 ? (k == 0 ? 3. : k == 1 ? 5. : k == 2 ? 8. : k == 3 ? 11. : 14.) : (k == 5 ? 26. : k == 6 ? 29. : k == 7 ? 32. : k == 8 ? 35. : 37.);
      vec2 c = vec2(LH - (b - 0.5) * BW, 7.0 * 0.3048);
      float d = length(vec2(lp.x, dist) - c);
      wood = mix(wood, ink, smoothstep(0.011, 0.007, d));
    }
    // range finders 34-40 ft on boards 10 & 30
    for (int k = 0; k < 2; k++) {
      float xb = LH - ((k == 0 ? 10.0 : 30.0) - 0.5) * BW;
      float m = band(lp.x, xb, 0.004) * step(34.0 * .3048, dist) * step(dist, 40.0 * .3048);
      wood = mix(wood, ink, m * 0.6);
    }
    // pin spots on the deck
    if (deck) {
      for (int r = 0; r < 4; r++) for (int c = 0; c <= 3; c++) {
        if (c > r) break;
        vec2 sp = vec2((float(c) - float(r) * 0.5) * 0.3048, -HEADZ + float(r) * 0.26396);
        float d = length(vec2(lp.x, dist) - sp);
        wood = mix(wood, lin(vec3(0.25, 0.08, 0.05)), smoothstep(0.016, 0.012, d) * 0.85);
      }
    }
  } else {
    // approach dots at 12 and 15 ft behind foul line
    for (int row = 0; row < 2; row++) {
      float zd = row == 0 ? -12.0 * 0.3048 : -15.0 * 0.3048;
      float xl = mod(lp.x + SPACING * 0.5, SPACING) - SPACING * 0.5;
      for (int k = 0; k < 5; k++) {
        float b = k == 0 ? 3. : k == 1 ? 8. : k == 2 ? 11. : k == 3 ? 14. : 20.;
        for (int sd = 0; sd < 2; sd++) {
          float xb = sd == 0 ? LH - (b - 0.5) * BW : -(LH - (b - 0.5) * BW);
          float d = length(vec2(xl, dist) - vec2(xb, zd));
          wood = mix(wood, ink, smoothstep(0.012, 0.008, d));
        }
      }
    }
    glossMask = 0.55;
  }
  return wood;
}

void main(){
  if (uMirror < 0.0 && vW.y < -0.002) discard;
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vec3(vW.x, vW.y * uMirror, vW.z));
  if (uMirror < 0.0) V = normalize(vec3(uCam.x, -uCam.y, uCam.z) - vW);
  vec3 col; float alpha = 1.0;

  if (uMat == 0 || uMat == 7) {               // generic lit (7: gutter / metal-ish)
    float sh = shadowAt(vW, N);
    vec3 alb = lin(uColor);
    col = lit(vW, N, V, alb, uGloss, uMat == 7 ? 40. : 60., sh, 1.0);
    if (uGloss > 0.0) {
      vec3 R = reflect(-V, N);
      float F = 0.04 + 0.96 * pow(1. - max(dot(N, V), 0.), 5.);
      col += envColor(vW, R) * F * uGloss * 0.6;
    }
  } else if (uMat == 1) {                     // bowling pin
    float h = vUv.y * 15.0;
    float sh = shadowAt(vW, N);
    vec3 alb = lin(vec3(0.93, 0.92, 0.89));
    float stripe = band(h, 9.30, 0.19) + band(h, 10.28, 0.19);
    alb = mix(alb, lin(vec3(0.72, 0.03, 0.04)), clamp(stripe, 0., 1.));
    // crown logo (front)
    float ang = atan(vObj.z, vObj.x);
    float logo = band(h, 11.55, 0.32) * smoothstep(0.32, 0.26, abs(ang - 1.5708)) * (0.5 + 0.5 * step(0.5, fract((ang - 1.5708) * 9.0)));
    alb = mix(alb, lin(vec3(0.72, 0.03, 0.04)), logo * 0.85);
    // scuffs from previous racks
    float sc = fbm3(vObj * 55.0);
    float zone = smoothstep(1.5, 3.0, h) * smoothstep(7.5, 5.5, h);
    alb *= 1.0 - 0.13 * smoothstep(0.62, 0.78, sc) * zone;
    float baseAO = mix(0.55, 1.0, smoothstep(0.0, 1.6, h));
    col = lit(vW, N, V, alb, 0.55, 110., sh, baseAO);
    vec3 R = reflect(-V, N);
    float F = 0.045 + 0.955 * pow(1. - max(dot(N, V), 0.), 5.);
    col += envColor(vW, R) * F * 0.9;
  } else if (uMat == 2) {                     // bowling ball
    vec3 p = normalize(vObj);
    float sh = shadowAt(vW, N);
    vec3 q = vObj * 14.0;
    float w1 = fbm3(q + 3.0 * fbm3(q * 0.6 + 7.0));
    float sw = sin(w1 * 13.0 + q.y * 0.4) * 0.5 + 0.5;
    vec3 c1 = lin(uColor), c2 = lin(uColor2);
    vec3 alb = mix(c1, c2, smoothstep(0.25, 0.75, sw));
    float pearl = smoothstep(0.62, 0.86, fbm3(q * 1.9 + 11.0));
    alb = mix(alb, lin(vec3(0.85, 0.82, 0.95)) * 0.7, pearl * 0.55);
    float hole = 0.0, rim = 0.0;
    for (int i = 0; i < 3; i++) {
      float a = acos(clamp(dot(p, uHoles[i].xyz), -1., 1.));
      float r = uHoles[i].w;
      hole = max(hole, smoothstep(r + 0.004, r - 0.004, a));
      rim = max(rim, smoothstep(r + 0.03, r, a) * smoothstep(r - 0.012, r, a));
    }
    vec3 R = reflect(-V, N);
    float F = 0.05 + 0.95 * pow(1. - max(dot(N, V), 0.), 5.);
    col = lit(vW, N, V, alb, 0.9, 160., sh, 1.0);
    col += envColor(vW, R) * F * 1.1 * (1.0 - hole);
    col = mix(col, col * 0.55 + vec3(0.02), rim * 0.5);
    col = mix(col, vec3(0.006, 0.005, 0.007), hole);
  } else if (uMat == 3) {                     // lane / approach (reflective; blended over mirrored scene)
    float gm;
    vec3 alb = laneAlbedo(vUv, gm);
    float sh = shadowAt(vW, N);
    float ao = occlusion(vW.xz);
    col = lit(vW, N, V, alb, 0.26 * gm, 160., sh, ao) * mix(1.0, 0.82, 1.0 - ao);
    col *= mix(1.0, ao, 0.5);
    float NdV = max(dot(N, V), 0.);
    float fres = pow(1. - NdV, 4.0);
    float dist = -vUv.y;
    float oil = (1.0 - uLaneMode) * (1.0 - smoothstep(12.2, 13.8, dist));
    float refl = mix(0.025, 0.80, fres) * gm * (0.80 + 0.2 * oil);
    alpha = 1.0 - refl;
  } else if (uMat == 4) {                     // emissive
    col = uColor * (uMirror < 0.0 ? 0.2 : 1.0);
  } else if (uMat == 5) {                     // masking unit (backlit graphic)
    vec3 t = lin(texture(uTex, vUv).rgb);
    col = t * 1.35 + lit(vW, N, V, t, 0.1, 30., 1.0, 1.0) * 0.3;
  } else if (uMat == 6) {                     // aim overlay
    float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float fade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
    float dash = 0.65 + 0.35 * step(0.5, fract(vUv.y * 9.0 - uTime * 1.5));
    col = uColor;
    alpha = uAlpha * smoothstep(0.0, 0.6, edge) * fade * dash;
    frag = vec4(col, alpha);
    return;
  } else if (uMat == 9) {                     // target ring overlay
    frag = vec4(uColor, uAlpha * (1.0 - abs(vUv.y * 2.0 - 1.0)));
    return;
  } else {                                    // 8: dark matte
    col = lin(uColor) * (ambient(N) + 0.2);
  }

  col *= uMirror < 0.0 ? 0.92 : 1.0;
  col = fog(col, vec3(vW.x, vW.y * uMirror, vW.z));
  col *= uExposure;
  col = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), 0., 1.);
  col = pow(col, vec3(1.0 / 2.2));
  frag = vec4(col, alpha);
}`;

  const SVS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP; uniform mat4 uModel;
void main(){ gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;
  const SFS = `#version 300 es
precision mediump float;
out vec4 o; void main(){ o = vec4(1.0); }`;

  // -------------------------------------------------------------- GL helpers
  function compile(gl, vs, fs) {
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        console.error(log, src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
        throw new Error('Shader compile failed: ' + log);
      }
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  function upload(gl, geo) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geo.v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(geo.i), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, n: geo.i.length };
  }

  // masking-unit artwork painted with Canvas2D
  function maskingCanvas(lanes, firstLane) {
    const W = 4096, H = 640;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#05061a'); g.addColorStop(0.55, '#16124a'); g.addColorStop(1, '#2a0f45');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // starfield
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 900; i++) {
      c.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.6})`;
      const r = rnd() * 1.6 + 0.3;
      c.beginPath(); c.arc(rnd() * W, rnd() * H * 0.8, r, 0, 6.283); c.fill();
    }
    // neon swooshes across all lanes
    const sw = [['#ff2f8f', 120, 0.0], ['#22d3ee', 80, 1.3], ['#facc15', 46, 2.4], ['#a78bfa', 30, 3.1]];
    for (const [col, amp, ph] of sw) {
      c.strokeStyle = col; c.lineWidth = 9; c.shadowColor = col; c.shadowBlur = 30;
      c.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const y = H * 0.62 + Math.sin(x / W * Math.PI * 2.0 * 2.5 + ph) * amp - x / W * 40;
        x === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
      }
      c.stroke();
    }
    c.shadowBlur = 0;
    // lane numbers and pin silhouettes per lane
    const per = W / lanes;
    for (let k = 0; k < lanes; k++) {
      const cx = per * (k + 0.5);
      c.font = 'bold 82px "Trebuchet MS", Arial, sans-serif';
      c.textAlign = 'center';
      c.fillStyle = 'rgba(255,255,255,0.92)';
      c.shadowColor = '#7dd3fc'; c.shadowBlur = 18;
      c.fillText(String(firstLane + k), cx, 120);
      c.shadowBlur = 0;
      // small pin icons
      for (let j = -1; j <= 1; j++) {
        const px = cx + j * 60, py = 300;
        c.fillStyle = 'rgba(255,255,255,0.85)';
        c.beginPath();
        c.ellipse(px, py, 11, 13, 0, 0, 6.283); c.fill();
        c.beginPath(); c.ellipse(px, py + 52, 22, 34, 0, 0, 6.283); c.fill();
        c.fillRect(px - 6, py + 6, 12, 22);
        c.fillStyle = '#e11d48'; c.fillRect(px - 7, py + 14, 14, 4); c.fillRect(px - 7, py + 21, 14, 4);
      }
      // divider
      c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(per * k - 6, 0, 12, H);
    }
    c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(0, H - 26, W, 26);
    return cv;
  }

  // -------------------------------------------------------------- renderer
  class GLRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
      if (!gl) throw new Error('WebGL2 is not available in this browser.');
      this.gl = gl;
      this.main = compile(gl, VS, FS);
      this.shadowProg = compile(gl, SVS, SFS);
      this.buildMeshes();
      this.buildShadowMap();
      this.buildTextures();
      this.view = M4.ident(); this.proj = M4.ident(); this.viewProj = M4.ident();
      this.cam = [0, 1.5, 2]; this.target = [0, 0, -18]; this.fov = 0.68;
      this.exposure = 0.98;
      this.quality = 1;
      this.time = 0;
      this.tmpM = new Float32Array(16);
    }

    buildMeshes() {
      const gl = this.gl;
      const zFoul = 0;
      const m = {};
      m.lane = upload(gl, planeXZ(-L.halfWidth, L.halfWidth, L.pitZ, zFoul));
      m.approach = upload(gl, planeXZ(-6, 6, 0, 7));
      m.gutterL = upload(gl, gutterGeo(-1, L.pitZ, zFoul));
      m.gutterR = upload(gl, gutterGeo(1, L.pitZ, zFoul));
      m.cap = upload(gl, box(-CAP_W / 2, CAP_W / 2, -0.06, 0.025, KICK_Z0, 0.0));
      m.kick = upload(gl, box(-CAP_W / 2, CAP_W / 2, -0.45, 0.62, L.backZ, KICK_Z0));
      m.pitFloor = upload(gl, planeXZ(-L.wallX, L.wallX, L.backZ, L.pitZ, -L.pitDepth));
      m.pitFront = upload(gl, planeXY(-L.wallX, L.wallX, -L.pitDepth, 0, L.pitZ - 0.001, -1));
      m.curtain = upload(gl, planeXY(-8, 8, -L.pitDepth, MASK_Y0 + 0.2, L.backZ, 1));
      m.mask = upload(gl, planeXY(-LANE_SPACING * 2.5, LANE_SPACING * 2.5, MASK_Y0, MASK_Y1, MASK_Z, 1));
      m.maskFrame = upload(gl, box(-LANE_SPACING * 3.5, LANE_SPACING * 3.5, MASK_Y1, CEIL_Y, MASK_Z - 0.3, MASK_Z));
      m.maskLip = upload(gl, box(-LANE_SPACING * 3.5, LANE_SPACING * 3.5, MASK_Y0 - 0.05, MASK_Y0, MASK_Z - 0.6, MASK_Z + 0.02));
      m.ceiling = upload(gl, planeXZ(-8, 8, L.backZ, 8, CEIL_Y));
      m.ceilLight = upload(gl, planeXZ(-0.27, 0.27, -0.65, 0.65, CEIL_Y - 0.01));
      m.sideWall = upload(gl, box(-0.1, 0.1, -0.5, CEIL_Y, L.backZ, 8));
      m.pin = upload(gl, pinGeo(44));
      m.pinLo = upload(gl, pinGeo(18));
      m.ball = upload(gl, sphere(PH.BALL_R, 72, 48));
      m.ballLo = upload(gl, sphere(PH.BALL_R, 24, 16));
      m.aim = upload(gl, ribbon(0.035, 1));
      m.ring = upload(gl, ringGeo(0.05, 0.065));
      m.sweep = upload(gl, box(-L.wallX + 0.01, L.wallX - 0.01, 0.0, 0.11, -0.025, 0.025));
      m.table = upload(gl, box(-L.halfWidth - 0.05, L.halfWidth + 0.05, 0.0, 0.05, L.pitZ + 0.02, L.headPinZ + 0.18));
      m.hood = upload(gl, hoodGeo(0.42, 0.34, 1.1));
      m.returnBase = upload(gl, box(-0.24, 0.24, -0.06, 0.12, -1.25, 0.1));
      m.ballRack = upload(gl, box(-0.08, 0.08, 0.12, 0.16, 0.1, 1.5));
      // ceiling neighbor details
      this.m = m;
    }

    buildShadowMap() {
      const gl = this.gl;
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      this.smW = Math.min(1024, max); this.smH = Math.min(4096, max);
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.smW, this.smH, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
      gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.shadowTex = t; this.shadowFB = fb;
      // light: overhead rows of lights, slightly behind the bowler
      const dir = [0.12, -1, -0.28]; const l = Math.hypot(...dir);
      this.sunDir = dir.map(v => v / l);
      const c = [0, 0, -9.5];
      const eye = [c[0] - this.sunDir[0] * 12, c[1] - this.sunDir[1] * 12, c[2] - this.sunDir[2] * 12];
      const lv = M4.lookAt(eye, c, [0, 0, -1]);
      const lp = M4.ortho(-2.5, 2.5, -13, 13, 1, 24);
      this.lightVP = M4.mul(lp, lv);
    }

    buildTextures() {
      const gl = this.gl;
      const white = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, white);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      this.whiteTex = white;
      const cv = maskingCanvas(5, 10);
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      this.maskTex = t;
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.quality;
      const w = Math.floor(this.canvas.clientWidth * dpr), h = Math.floor(this.canvas.clientHeight * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    }

    setCamera(eye, target, fov) {
      this.resize();
      this.cam = eye; this.target = target; if (fov) this.fov = fov;
      const aspect = this.canvas.width / Math.max(1, this.canvas.height);
      let fovy = this.fov;
      if (aspect < 1.2) fovy = 2 * Math.atan(Math.tan(this.fov / 2) * 1.2 / aspect);
      this.proj = M4.perspective(Math.min(fovy, 1.6), aspect, 0.03, 80);
      this.view = M4.lookAt(eye, target, [0, 1, 0]);
      this.viewProj = M4.mul(this.proj, this.view);
      this.invViewProj = M4.invert(this.viewProj);
    }

    // screen (css px) -> ray hit with plane y = 0
    pickLane(cssX, cssY) {
      const r = this.canvas.getBoundingClientRect();
      const nx = (cssX - r.left) / r.width * 2 - 1, ny = 1 - (cssY - r.top) / r.height * 2;
      const m = this.invViewProj;
      const un = (x, y, z) => {
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
      };
      const a = un(nx, ny, -1), b = un(nx, ny, 1);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      if (d[1] >= -1e-6) return null;
      const t = -a[1] / d[1];
      return [a[0] + d[0] * t, 0, a[2] + d[2] * t];
    }

    // ---------------------------------------------------------- frame
    // scene: { items: [{mesh, model, mat, color, color2, gloss, shadow, mirror, holes, occ, alpha, lane}], occ }
    render(scene, dt) {
      const gl = this.gl;
      this.time += dt;
      this.resize();

      // ---- shadow pass
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
      gl.viewport(0, 0, this.smW, this.smH);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(this.shadowProg.p);
      gl.uniformMatrix4fv(this.shadowProg.u.uLightVP, false, this.lightVP);
      for (const it of scene.items) {
        if (!it.shadow) continue;
        gl.uniformMatrix4fv(this.shadowProg.u.uModel, false, it.model);
        gl.bindVertexArray(it.mesh.vao);
        gl.drawElements(gl.TRIANGLES, it.mesh.n, gl.UNSIGNED_INT, 0);
      }

      // ---- main pass
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.012, 0.012, 0.018, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const P = this.main, u = P.u;
      gl.useProgram(P.p);
      gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(u.uLightVP, false, this.lightVP);
      gl.uniform3fv(u.uSunDir, this.sunDir);
      gl.uniform3fv(u.uSunCol, [1.25, 1.18, 1.08]);
      gl.uniform3fv(u.uDeckCol, [2.2, 2.15, 2.05]);
      gl.uniform3fv(u.uFillPos, [0, 2.4, 2.5]);
      gl.uniform3fv(u.uFillCol, [0.5, 0.48, 0.46]);
      gl.uniform3fv(u.uFogCol, [0.008, 0.008, 0.012]);
      gl.uniform1f(u.uExposure, this.exposure);
      gl.uniform1f(u.uTime, this.time);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.uniform1i(u.uShadow, 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
      gl.uniform1i(u.uTex, 0);
      gl.uniform1i(u.uOccN, 0);
      gl.uniform1f(u.uLaneMode, 0);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);

      // mirrored (reflection) pass
      gl.uniform1f(u.uMirror, -1);
      gl.uniform3fv(u.uCam, this.cam);
      gl.frontFace(gl.CW);
      for (const it of scene.items) if (it.mirror) this.drawItem(it);
      gl.frontFace(gl.CCW);
      gl.uniform1f(u.uMirror, 1);

      // lanes, blended over the reflection; drawn before everything else so their
      // depth hides anything below the deck (pit, gutters' undersides)
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const it of scene.items) if (it.lane) this.drawItem(it);
      gl.disable(gl.BLEND);
      // opaque
      for (const it of scene.items) if (!it.lane && !it.overlay) this.drawItem(it);
      // overlays
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      for (const it of scene.items) if (it.overlay) this.drawItem(it);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    drawItem(it) {
      const gl = this.gl, u = this.main.u;
      gl.uniformMatrix4fv(u.uModel, false, it.model);
      gl.uniform1i(u.uMat, it.mat);
      if (it.color) gl.uniform3fv(u.uColor, it.color);
      if (it.color2) gl.uniform3fv(u.uColor2, it.color2);
      gl.uniform1f(u.uGloss, it.gloss || 0);
      if (it.alpha != null) gl.uniform1f(u.uAlpha, it.alpha);
      if (it.holes) gl.uniform4fv(u.uHoles, it.holes);
      if (it.occ && it.occ.length) { gl.uniform4fv(u.uOcc, it.occ); gl.uniform1i(u.uOccN, it.occ.length / 4); }
      if (it.laneMode != null) gl.uniform1f(u.uLaneMode, it.laneMode);
      if (it.tex) { gl.bindTexture(gl.TEXTURE_2D, it.tex); }
      if (it.noCull) gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(it.mesh.vao);
      gl.drawElements(gl.TRIANGLES, it.mesh.n, gl.UNSIGNED_INT, 0);
      if (it.noCull) gl.enable(gl.CULL_FACE);
      if (it.tex) gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
      if (it.occ) gl.uniform1i(u.uOccN, 0);
      if (it.laneMode != null) gl.uniform1f(u.uLaneMode, 0);
    }
  }

  return { GLRenderer, M4, LANE_SPACING, CAP_W, KICK_Z0, MASK_Z, MASK_Y0, CEIL_Y };
})();
