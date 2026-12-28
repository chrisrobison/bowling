// Renderer: WebGL2 helpers and the GLRenderer class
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
