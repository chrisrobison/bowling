// Rigid bodies, contacts and impulses
((PH) => {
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
// the contacts of the current step
const contactPool = () => pool;
const contactCount = () => nContacts;
const clearContacts = () => { nContacts = 0; };

Object.assign(PH, { Body, addContact, kAlong, relVel, applyImpulse, contactPool, contactCount, clearContacts });
})(typeof require === 'function' ? require('./namespace.js') : window.BowlingPhysics);
