/**
 * GLSL (ES 1.00, so it runs on WebGL 1 and 2) for the page curl.
 *
 * Two programs:
 *  - SHEET: the turning page, a tessellated grid deformed around a cylinder in
 *    the vertex shader (same maths as curl-geometry.ts), lit per fragment, with
 *    the front texture on one side and the next page (or paper) on the other.
 *  - BASE: flat quads for the pages that do not move and for the "desk", which
 *    receive the shadows cast by the curl and by the turned-over part.
 *
 * Coordinates: world = CSS pixels of the canvas, y down, z towards the viewer.
 * Local sheet space: spine at x = 0, free edge at x = W (mirrored by uDir).
 */

const COMMON = /* glsl */ `
#define PI 3.14159265
uniform vec2 uCanvas;
uniform vec2 uSpine;
uniform vec2 uPage;
uniform float uDir;
uniform vec4 uFold;
uniform float uRadius;
uniform vec3 uLight;
uniform float uSpineStrength;

float spineShade(float dist) {
  return 1.0 - uSpineStrength * (0.2 * exp(-dist / (0.035 * uPage.x)) + 0.07 * exp(-dist / (0.2 * uPage.x)));
}

// Signed distance from p to the page rectangle [0, W] x [0, H] (negative inside).
float sdPage(vec2 p) {
  vec2 c = uPage * 0.5;
  vec2 q = abs(p - c) - c;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

// Shadow cast by the turned-over part of the sheet (lying at height 2R) onto
// flat paper at local point q. The paper above q is found by reflecting q
// across the fold; the shadow is soft and shifted away from the light.
float flippedShadow(vec2 q) {
  if (uRadius <= 0.0) return 0.0;
  vec2 P = uFold.xy;
  vec2 D = uFold.zw;
  vec2 lightXY = vec2(uDir * uLight.x, uLight.y) / uLight.z;
  vec2 qs = q + lightXY * (2.0 * uRadius) * 0.6;
  float dq = dot(qs - P, D);
  vec2 p = qs + D * (PI * uRadius - 2.0 * dq);
  float soft = 3.0 + uRadius * 1.7;
  float s = 1.0 - smoothstep(-soft * 0.25, soft, sdPage(p));
  s *= 1.0 - smoothstep(0.0, uRadius + 1.0, dq);
  return s * 0.32 * smoothstep(0.0, 0.02 * uPage.x, uRadius);
}

// Shadow of the curl itself on whatever lies just beyond it.
float curlShadow(vec2 q) {
  if (uRadius <= 0.0) return 0.0;
  vec2 D = uFold.zw;
  float d = dot(q - uFold.xy, D);
  if (d <= 0.0) return 0.0;
  // Only where there is paper along the fold line.
  vec2 foot = q - D * d;
  float onPaper = 1.0 - smoothstep(0.0, 4.0 + uRadius, sdPage(foot));
  float beyond = max(d - uRadius * 0.85, 0.0);
  // Ramp in under the roll: the fold line itself is only hidden where there is paper above it.
  float s = exp(-beyond / (5.0 + uRadius * 0.9)) * smoothstep(0.0, uRadius * 0.85 + 1.0, d);
  return s * onPaper * 0.42 * smoothstep(0.0, 0.015 * uPage.x, uRadius);
}
`;

export const SHEET_VERTEX = /* glsl */ `
precision highp float;
${COMMON}
attribute vec2 aPos;
uniform float uCam;
varying vec2 vLocal;
varying vec3 vNormal;
varying float vTheta;
varying float vD;
varying float vZ;
varying vec2 vWorld;

void main() {
  vec2 p = aPos * uPage;
  vec2 P = uFold.xy;
  vec2 D = uFold.zw;
  float R = max(uRadius, 0.0001);
  float d = dot(p - P, D);
  vec3 pos;
  vec3 n;
  float theta;
  if (d <= 0.0) {
    pos = vec3(p, 0.0);
    n = vec3(0.0, 0.0, 1.0);
    theta = 0.0;
  } else if (d < PI * R) {
    theta = d / R;
    vec2 base = p - D * d;
    pos = vec3(base + D * (R * sin(theta)), R * (1.0 - cos(theta)));
    n = vec3(-D * sin(theta), cos(theta));
  } else {
    theta = PI;
    pos = vec3(p - D * (2.0 * d - PI * R), 2.0 * R);
    n = vec3(0.0, 0.0, -1.0);
  }
  vec2 world = vec2(uSpine.x + uDir * pos.x, uSpine.y + pos.y);
  // Gentle perspective around the canvas centre: lifted paper looms a little closer.
  vec2 c = uCanvas * 0.5;
  float s = uCam / (uCam - pos.z);
  vec2 projected = c + (world - c) * s;
  gl_Position = vec4(projected.x / uCanvas.x * 2.0 - 1.0, 1.0 - projected.y / uCanvas.y * 2.0, -pos.z / uCam, 1.0);
  vLocal = p;
  vNormal = vec3(uDir * n.x, n.y, n.z);
  vTheta = theta;
  vD = d;
  vZ = pos.z;
  vWorld = world;
}
`;

export const SHEET_FRAGMENT = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
${COMMON}
uniform sampler2D uFront;
uniform sampler2D uBack;
uniform sampler2D uGrain;
uniform float uHasFront;
uniform float uHasBack;
uniform float uBackMode;
uniform vec3 uPaper;
uniform vec3 uColScale;
uniform vec3 uColOffset;
uniform float uClip;
varying vec2 vLocal;
varying vec3 vNormal;
varying float vTheta;
varying float vD;
varying float vZ;
varying vec2 vWorld;

void main() {
  vec3 nw = normalize(vNormal);
  bool backSide = nw.z < 0.0;
  vec3 N = backSide ? -nw : nw;
  float u = clamp(vLocal.x / uPage.x, 0.0, 1.0);
  float v = clamp(vLocal.y / uPage.y, 0.0, 1.0);
  float uf = uDir > 0.0 ? u : 1.0 - u;

  vec3 frontCol = uHasFront > 0.5 ? texture2D(uFront, vec2(uf, v)).rgb : uPaper;
  vec3 col;
  float grainU;
  if (!backSide) {
    col = frontCol;
    grainU = uf;
  } else if (uBackMode < 0.5) {
    col = uHasBack > 0.5 ? texture2D(uBack, vec2(1.0 - uf, v)).rgb : uPaper;
    grainU = 1.0 - uf;
  } else {
    // Plain paper back: the front shows through faintly, mirrored by the geometry.
    float lum = dot(frontCol, vec3(0.299, 0.587, 0.114));
    col = uPaper * (1.0 - 0.07 * (1.0 - lum));
    grainU = 1.0 - uf;
  }
  col = col * uColScale + uColOffset;
  col *= texture2D(uGrain, vec2(grainU * uPage.x, v * uPage.y) / 256.0).r;

  // Light: diffuse falls off as the paper turns away, a soft sheen rides the curl.
  float diffuse = dot(N, uLight) / uLight.z;
  float shade = clamp(0.64 + 0.36 * diffuse, 0.5, 1.08);
  float onCurl = sin(clamp(vTheta, 0.0, PI));
  vec3 H = normalize(uLight + vec3(0.0, 0.0, 1.0));
  float sheen = pow(max(dot(N, H), 0.0), 28.0) * 0.1 * onCurl;

  // Ambient occlusion inside the curl, where paper faces paper.
  float ao = 1.0;
  if (backSide) {
    if (vTheta < PI - 0.001) {
      ao -= 0.16 * smoothstep(PI * 0.5, PI, vTheta);
    } else {
      ao -= 0.16 * exp(-max(vD - PI * uRadius, 0.0) / (uRadius * 1.5 + 1.0));
    }
  }

  float flatness = exp(-vZ / 3.0);
  float spine = mix(1.0, spineShade(abs(vWorld.x - uSpine.x)), flatness);
  // vD is exactly linear across each triangle (unlike vTheta), so region tests use it.
  float shadow = !backSide && vD < PI * uRadius * 0.5 ? flippedShadow(vLocal) * (1.0 - smoothstep(0.0, uRadius * 1.2 + 0.5, vD)) : 0.0;

  col = col * shade * ao * spine * (1.0 - shadow) + sheen;

  float alpha = 1.0;
  if (uClip > 0.5) {
    alpha = smoothstep(uSpine.x - uPage.x * 0.12, uSpine.x, vWorld.x);
  }
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export const BASE_VERTEX = /* glsl */ `
precision highp float;
attribute vec2 aPos;
uniform vec4 uRect;
uniform vec2 uCanvas;
varying vec2 vUv;
varying vec2 vWorld;

void main() {
  vec2 world = uRect.xy + aPos * uRect.zw;
  gl_Position = vec4(world.x / uCanvas.x * 2.0 - 1.0, 1.0 - world.y / uCanvas.y * 2.0, 0.0, 1.0);
  vUv = aPos;
  vWorld = world;
}
`;

export const BASE_FRAGMENT = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
${COMMON}
uniform vec4 uRect;
uniform sampler2D uTex;
uniform sampler2D uGrain;
uniform float uHasTex;
uniform float uRole;
uniform vec3 uPaper;
uniform vec3 uColScale;
uniform vec3 uColOffset;
varying vec2 vUv;
varying vec2 vWorld;

void main() {
  vec2 q = vec2(uDir * (vWorld.x - uSpine.x), vWorld.y - uSpine.y);
  float shadow = max(q.x >= 0.0 ? curlShadow(q) : 0.0, flippedShadow(q));
  if (uRole > 0.5) {
    // Desk: only the shadow of the lifted paper.
    float a = shadow * 0.8;
    gl_FragColor = vec4(0.0, 0.0, 0.0, a);
    return;
  }
  vec3 col = uHasTex > 0.5 ? texture2D(uTex, vUv).rgb : uPaper;
  col = col * uColScale + uColOffset;
  col *= texture2D(uGrain, vUv * uRect.zw / 256.0).r;
  col *= spineShade(abs(vWorld.x - uSpine.x));
  col *= 1.0 - shadow;
  gl_FragColor = vec4(col, 1.0);
}
`;
