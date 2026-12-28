// Renderer: GLSL for the lane, pins, ball and shadows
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
