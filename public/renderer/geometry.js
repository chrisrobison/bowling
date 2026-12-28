// Renderer: mesh builders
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
