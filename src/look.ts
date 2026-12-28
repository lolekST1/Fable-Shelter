import * as THREE from 'three';

/**
 * How the world is painted: one material draws the whole ground (meadow, worn paths, heath, sand, snow, cave floor and
 * all the water), and the plants share its wind, its cloud shadows and its colours. Everything that changes with time
 * comes from the uniforms in `look`, set once a frame by updateLook().
 */

/** half the side of the painted square, in metres (the splat maps cover -HALF..HALF) */
const HALF = 32;
const SPLAT = 384;
const NOISE = 256;

export const look = {
  /** seconds, wrapped at a whole number of turns of every wave (their speeds are multiples of 0.01) */
  uTime: { value: 0 },
  uFlowA: { value: new THREE.Vector2() },
  uFlowB: { value: new THREE.Vector2() },
  uCloud: { value: new THREE.Vector2() },
  /** how dark the shadows of the passing clouds are (0 at night and in the rain) */
  uCloudK: { value: 0 },
  uNight: { value: 0 },
  uRain: { value: 0 },
  /** light of the glints on water and snow: the sun by day, the moon at night */
  uGlint: { value: new THREE.Color() },
  /** the bright edge round the creatures */
  uRim: { value: new THREE.Color() },
  uKeeper: { value: new THREE.Vector2(99, 99) },
  uNoise: { value: null as THREE.Texture | null },
};
const WRAP = Math.PI * 200;

export function updateLook(dt: number, night: number, rain: number, keeper: THREE.Vector3 | null) {
  const u = look;
  u.uTime.value = (u.uTime.value + dt) % WRAP;
  const slide = (v: THREE.Vector2, x: number, y: number) => v.set((v.x + x * dt) % 1, (v.y + y * dt) % 1);
  slide(u.uFlowA.value, 0.018, 0.011);
  slide(u.uFlowB.value, -0.013, 0.016);
  slide(u.uCloud.value, 0.0055, 0.002);
  u.uNight.value = night;
  u.uRain.value = rain;
  u.uCloudK.value = (1 - night) * (1 - rain);
  if (keeper) u.uKeeper.value.set(keeper.x, keeper.z);
}

// ------------------------------------------------------------ saving mode

const painted = new Set<THREE.Material>();
let lite = false;
/** the lighter look for slower devices: still water, no wind, no cloud shadows, no glints and no bright edges */
export function setLite(on: boolean) {
  if (on === lite) return;
  lite = on;
  for (const m of painted) m.needsUpdate = true;
}

/** a three.js material with our own pieces in its shader; compiled again when the saving mode changes */
function paint<T extends THREE.Material>(m: T, key: string, edit: (sh: THREE.WebGLProgramParametersWithUniforms) => void): T {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, look);
    edit(sh);
    if (lite) for (const k of ['vertexShader', 'fragmentShader'] as const) sh[k] = '#define LITE\n' + sh[k];
  };
  m.customProgramCacheKey = () => key + (lite ? '-lite' : '');
  painted.add(m);
  m.addEventListener('dispose', () => painted.delete(m));
  return m;
}

/** a bright edge on a creature, so it stands out from the grass, most of all at night */
export function rimLight<T extends THREE.Material>(m: T): T {
  return paint(m, 'rim', (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <opaque_fragment>', `#ifndef LITE
  float edge = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  outgoingLight += uRim * edge * edge * edge * (0.55 + 0.45 * normal.y);
#endif
#include <opaque_fragment>`);
  });
}

// ------------------------------------------------------------ noise

let noise: Uint8Array;

/** one tiling texture for everything: R soft blotches, G grass strokes, B a net of light for the water, A sparse dots */
function makeNoise() {
  const N = NOISE;
  const px = new Uint8Array(N * N * 4);
  let s = 1234567;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  /** smooth noise that repeats after fx × fy cells */
  const layer = (fx: number, fy: number) => {
    const g = Float32Array.from({ length: fx * fy }, rnd);
    return (x: number, y: number) => {
      const u = (x / N) * fx, v = (y / N) * fy, i = Math.floor(u), j = Math.floor(v);
      const a = u - i, b = v - j, sa = a * a * (3 - 2 * a), sb = b * b * (3 - 2 * b);
      const at = (p: number, q: number) => g[(q % fy) * fx + (p % fx)];
      return (at(i, j) * (1 - sa) + at(i + 1, j) * sa) * (1 - sb) + (at(i, j + 1) * (1 - sa) + at(i + 1, j + 1) * sa) * sb;
    };
  };
  const soft = [layer(4, 4), layer(9, 9), layer(21, 21)];
  const strokes = [layer(128, 40), layer(64, 24)];
  const C = 9; // cells of the light net
  const cell = Float32Array.from({ length: C * C * 2 }, rnd);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = (y * N + x) * 4;
    const r = soft[0](x, y) * 0.55 + soft[1](x, y) * 0.3 + soft[2](x, y) * 0.15;
    px[k] = 255 * Math.min(1, Math.max(0, (r - 0.5) * 1.5 + 0.5));
    px[k + 1] = 255 * (strokes[0](x, y) * 0.6 + strokes[1](x, y) * 0.4);
    // distance to the nearest and second nearest point: equal on the lines of the net
    const u = (x / N) * C, v = (y / N) * C, i = Math.floor(u), j = Math.floor(v);
    let d1 = 9, d2 = 9;
    for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
      const c = (((j + q + C) % C) * C + ((i + p + C) % C)) * 2;
      const d = Math.hypot(i + p + cell[c] - u, j + q + cell[c + 1] - v);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    px[k + 2] = 255 * Math.max(0, 1 - (d2 - d1) * 2.6);
  }
  for (let i = 0; i < 260; i++) {
    const x = Math.floor(rnd() * N), y = Math.floor(rnd() * N), v = 90 + rnd() * 165;
    for (const [a, b, m] of [[0, 0, 1], [1, 0, 0.5], [0, 1, 0.5], [1, 1, 0.3]]) px[(((y + b) % N) * N + ((x + a) % N)) * 4 + 3] = v * m;
  }
  noise = px;
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  look.uNoise.value = t;
}

/** the soft blotches at a place, the same as the ground shader sees them (scale: texture turns per metre) */
function blotch(x: number, z: number, scale: number) {
  const w = (v: number) => ((Math.floor(v * scale * NOISE) % NOISE) + NOISE) % NOISE;
  return noise[(w(z) * NOISE + w(x)) * 4] / 255;
}

// ------------------------------------------------------------ the ground

export interface Circle { x: number; z: number; r: number }
export interface Land {
  pond: Circle; glade: Circle; snow: Circle; sea: Circle; cave: Circle;
  /** the big circle of open sea, further out than the beach */
  open: Circle;
  /** worn paths: x1, z1, x2, z2, half width */
  paths: [number, number, number, number, number][];
}
let land: Land;

const inCircle = (c: Circle, x: number, z: number) => Math.hypot(x - c.x, z - c.z) - c.r;
/** metres to the nearest water edge, negative in the water */
function waterAt(x: number, z: number) {
  const sea = Math.max(inCircle(land.open, x, z), -inCircle(land.sea, x, z));
  // the brook wanders a little, but stays inside the banks the keeper stops at (z -8.2 and -9.8)
  const brook = Math.abs(z + 9 + Math.sin(x * 0.9) * 0.07) - 0.68;
  return Math.min(inCircle(land.pond, x, z), brook, sea);
}
function pathAt(x: number, z: number) {
  let best = 9;
  for (const [x1, z1, x2, z2, w] of land.paths) {
    const dx = x2 - x1, dz = z2 - z1, t = Math.min(1, Math.max(0, ((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - x1 - dx * t, z - z1 - dz * t) - w);
  }
  return best;
}
/** what grows here: grass and flowers keep off the water, the paths, the sand, the snow and the cave floor */
export function isMeadow(x: number, z: number, gap = 0.12) {
  return waterAt(x, z) > gap && pathAt(x, z) > gap - 0.1 && inCircle(land.snow, x, z) > gap && inCircle(land.sea, x, z) > gap && inCircle(land.cave, x, z) > gap;
}
/** 1 on snow or dry sand, where the keeper leaves footprints */
export const softGround = (x: number, z: number) => (inCircle(land.snow, x, z) < 0 || inCircle(land.sea, x, z) < 0) && waterAt(x, z) > 0.15;

const LIGHT_GREEN = new THREE.Color(0xb9e46e), GREEN = new THREE.Color(0x8bcc5e), DEEP_GREEN = new THREE.Color(0x58b56c);
const smooth = THREE.MathUtils.smoothstep;
/** the meadow's colour at a place (the ground shader does the same sum) */
export function meadowColor(out: THREE.Color, x: number, z: number) {
  return out.copy(GREEN).lerp(LIGHT_GREEN, smooth(blotch(x, z, 0.045), 0.42, 0.7)).lerp(DEEP_GREEN, 0.6 * smooth(blotch(x + 7, z + 3, 0.071), 0.52, 0.8));
}

/** a colour as a GLSL constant */
const vec = (hex: number | THREE.Color) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

const CAVE_GLOW = vec(0x6a5a9a), SNOW_GLOW = vec(0x9cc4ff);

/** passing cloud shadows, shared by the ground and everything that grows on it */
const CLOUD = `float cloudShade(vec2 w) {
  return 1.0 - uCloudK * 0.22 * smoothstep(0.5, 0.68, texture2D(uNoise, w * 0.021 + uCloud).r);
}`;

const GROUND_HEAD = `varying vec2 vW;
uniform sampler2D uNoise, uA, uB;
uniform vec2 uFlowA, uFlowB, uCloud;
uniform vec3 uGlint;
uniform float uTime, uCloudK, uNight, uRain;
${CLOUD}`;
/** the ground's colour at vW: `ground`, and `shine` that glows by itself */
const GROUND = `
  vec4 n1 = texture2D(uNoise, vW * 0.045);
  vec4 n2 = texture2D(uNoise, vW * 0.23);
  vec2 at = vW / ${(HALF * 2).toFixed(1)} + 0.5;
  vec2 warp = (vec2(n2.r, texture2D(uNoise, vW.yx * 0.19).r) - 0.5) / ${(HALF * 2).toFixed(1)};
  vec4 A = texture2D(uA, at + warp * 0.7);
  vec4 B = texture2D(uB, at + warp * 0.9);
  float grain = n2.g - 0.5;
  // the meadow (meadowColor() above does the same for the grass that grows on it)
  vec3 ground = mix(${vec(GREEN)}, ${vec(LIGHT_GREEN)}, smoothstep(0.42, 0.7, n1.r));
  ground = mix(ground, ${vec(DEEP_GREEN)}, 0.6 * smoothstep(0.52, 0.8, texture2D(uNoise, (vW + vec2(7.0, 3.0)) * 0.071).r));
  ground *= 1.0 + grain * 0.22;
  // heath: a warmer, paler green with lilac drifts
  vec3 heath = mix(${vec(0xb9dc7c)}, ${vec(0xe3a8ea)}, 0.75 * smoothstep(0.55, 0.62, n2.r)) * (1.0 + grain * 0.2);
  ground = mix(ground, heath, smoothstep(0.3, 0.7, B.r));
  // worn earth
  vec3 earth = mix(${vec(0xe9c68c)}, ${vec(0xf7e2b4)}, n2.r) * (1.0 + grain * 0.16);
  ground = mix(ground, earth, 0.92 * smoothstep(0.38, 0.62, A.r + grain * 0.3));
  // the beach: wind ripples, darker where the water wets it
  // read almost straight: the keeper stops at the true bank, so the drawn one may wander only as far as the 12 cm between them
  float water = (texture2D(uA, at + warp * 0.3).a - 0.5) * 4.0;
  float ripple = sin((vW.x * 0.6 + vW.y) * 9.0 + n1.r * 22.0);
  vec3 sand = mix(${vec(0xeacb8e)}, ${vec(0xf7e3b4)}, n1.r * 0.7 + 0.15 + ripple * 0.13) * (1.0 + grain * 0.1);
  ground = mix(ground, sand, smoothstep(0.35, 0.65, A.g + grain * 0.12));
  // snow: blue hollows, white crests
  vec3 snow = mix(${vec(0xd3e6ff)}, ${vec(0xffffff)}, smoothstep(0.2, 0.55, n1.r * 0.5 + n2.r * 0.5));
  float snowy = smoothstep(0.35, 0.65, A.b + grain * 0.12);
  ground = mix(ground, snow, snowy);
  // the cave: cracked lilac stone that keeps a faint light at night
  float caveK = smoothstep(0.35, 0.65, B.g + grain * 0.12);
  vec3 stone = mix(${vec(0xb9abdc)}, ${vec(0xddd3f2)}, n2.r) * (1.0 - 0.28 * smoothstep(0.72, 0.95, texture2D(uNoise, vW * 0.1).b));
  ground = mix(ground, stone, caveK);
  // the bank: damp ground right by the water
  ground *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.3, water));
  vec3 shine = ${CAVE_GLOW} * caveK * uNight * 0.4 + ${SNOW_GLOW} * snowy * (0.16 - 0.08 * uNight); // snow is never grey
#ifndef LITE
  float twinkle = texture2D(uNoise, vW * 0.17).a;
  shine += uGlint * snowy * smoothstep(0.25, 0.6, twinkle) * (0.5 + 0.5 * sin(uTime * 2.0 + twinkle * 60.0)) * 0.7;
#endif
  // the water: clear at the edge, deep in the middle, a net of light on the bottom, foam lapping at the bank
  float wet = 1.0 - smoothstep(-0.03, 0.03, water);
  if (wet > 0.0) {
    float deep = smoothstep(0.0, 1.5, -water);
    vec3 sea = mix(${vec(0x8fe6dc)}, ${vec(0x3aa0dc)}, deep);
#ifdef LITE
    float foam = smoothstep(-0.16, -0.08, water);
#else
    vec2 bend = (vec2(texture2D(uNoise, vW * 0.09 + uFlowB).r, texture2D(uNoise, vW * 0.09 + uFlowA).r) - 0.5) * 0.1;
    float net = min(texture2D(uNoise, vW * 0.115 + uFlowA + bend).b, texture2D(uNoise, vW * 0.097 + uFlowB - bend).b);
    sea += ${vec(0xd8fff4)} * smoothstep(0.25, 0.9, net) * (0.5 - 0.28 * deep);
    // two lines of foam: one that stays at the bank, one that rolls in to it and fades
    float lap = fract(uTime * 0.16 + n1.r * 0.8);
    float roll = 1.0 - smoothstep(0.0, 0.07, abs(water + 0.62 * (1.0 - lap)));
    float foam = max(smoothstep(-0.14 - bend.x, -0.06, water), roll * lap * (1.0 - lap) * 2.6 * smoothstep(0.3, 0.55, n2.r + grain * 0.4));
    vec4 gl = texture2D(uNoise, vW * 0.13 + bend * 0.7);
    float flick = texture2D(uNoise, vW * 0.31 + uFlowA * 3.0).r;
    shine = mix(shine, uGlint * (smoothstep(0.3, 0.6, gl.a) * smoothstep(0.45, 0.6, flick) * 1.6 + smoothstep(0.78, 1.0, net) * 0.12), wet);
#endif
    sea = mix(sea, vec3(1.0), clamp(foam, 0.0, 1.0) * 0.85);
    ground = mix(ground, sea, wet);
  }
#ifndef LITE
  ground *= cloudShade(vW);
#endif
`;

/**
 * Old tablets (no WebGL 2): the ground stands still in the saving mode, so it is painted once into a picture and then
 * costs two texture reads a pixel instead of eight. That leaves the slow GPU enough for a sharper screen.
 * A renderer of its own paints it, like the album pictures: on the Adreno 308 every lit material turned black when the
 * game's renderer did it (into a render target, in highp). Colours are kept as square roots, 8 bits are too few for dark linear ones.
 */
function stillGround(renderer: THREE.WebGLRenderer, uniforms: Record<string, THREE.IUniform>) {
  const N = 2048;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...look, ...uniforms, uNight: { value: 0 } },
    vertexShader: `varying vec2 vW;\nvoid main() { vW = position.xy * ${HALF.toFixed(1)}; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `#define LITE\n${GROUND_HEAD}\nvoid main() {${GROUND}\n  gl_FragColor = vec4(sqrt(ground), 1.0);\n}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  renderer.setPixelRatio(1);
  renderer.setSize(N, N, false);
  renderer.render(new THREE.Scene().add(quad), new THREE.Camera());
  const c = document.createElement('canvas');
  c.width = c.height = N;
  c.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
  mat.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  return { value: new THREE.CanvasTexture(c) };
}

/** `still`: a spare renderer, when the ground should be painted once into a picture (old tablets) */
export function groundMesh(l: Land, still: THREE.WebGLRenderer | null): THREE.Mesh {
  land = l;
  makeNoise();
  // where each kind of ground lies: soft ramps about a metre wide, given ragged edges by the noise in the shader
  const a = new Uint8Array(SPLAT * SPLAT * 4), b = new Uint8Array(SPLAT * SPLAT * 4);
  const ramp = (d: number) => 255 * Math.min(1, Math.max(0, 0.5 - d));
  for (let j = 0; j < SPLAT; j++) for (let i = 0; i < SPLAT; i++) {
    const x = ((i + 0.5) / SPLAT * 2 - 1) * HALF, z = ((j + 0.5) / SPLAT * 2 - 1) * HALF, k = (j * SPLAT + i) * 4;
    a[k] = ramp(pathAt(x, z));
    a[k + 1] = ramp(inCircle(land.sea, x, z));
    a[k + 2] = ramp(inCircle(land.snow, x, z));
    a[k + 3] = 255 * Math.min(1, Math.max(0, 0.5 + waterAt(x, z) / 4)); // -2..2 m
    b[k] = ramp(inCircle(land.glade, x, z));
    b[k + 1] = ramp(inCircle(land.cave, x, z));
    b[k + 2] = a[k + 2]; // snow again, for the glow of the still ground
    b[k + 3] = 255;
  }
  const map = (px: Uint8Array) => {
    const t = new THREE.DataTexture(px, SPLAT, SPLAT, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return { value: t };
  };
  const uA = map(a), uB = map(b);
  sparse = !!still;
  const uStill = still && stillGround(still, { uA, uB });
  const mat = paint(new THREE.MeshLambertMaterial(), 'ground', (sh) => {
    if (uStill) {
      Object.assign(sh.uniforms, { uStill, uB });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vStill;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvStill = (modelMatrix * vec4(transformed, 1.0)).xz / ${(HALF * 2).toFixed(1)} + 0.5;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vStill;\nuniform sampler2D uStill, uB;\nuniform float uNight, uRain;')
        .replace('#include <color_fragment>', `
  vec3 g = texture2D(uStill, vStill).rgb;
  vec2 glow = smoothstep(0.35, 0.65, texture2D(uB, vStill).gb); // cave, snow
  diffuseColor.rgb = g * g * (1.0 - 0.12 * uRain);`)
        .replace('#include <opaque_fragment>', `
  outgoingLight += ${CAVE_GLOW} * glow.x * uNight * 0.4 + ${SNOW_GLOW} * glow.y * (0.16 - 0.08 * uNight);
#include <opaque_fragment>`);
      return;
    }
    Object.assign(sh.uniforms, { uA, uB });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GROUND_HEAD)
      .replace('#include <color_fragment>', GROUND + '  diffuseColor.rgb = ground * (1.0 - 0.12 * uRain);')
      .replace('#include <opaque_fragment>', 'outgoingLight += shine;\n#include <opaque_fragment>');
  });
  const geo = new THREE.CircleGeometry(40, 48);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

// ------------------------------------------------------------ plants

/** plants: they sway in gusts, lean away from the keeper and catch the same cloud shadows as the ground.
 *  `soft`: lit from above like the ground they grow on (thin blades would flicker between light and dark) */
export function plantMaterial(soft = true): THREE.MeshLambertMaterial {
  return paint(new THREE.MeshLambertMaterial({ vertexColors: true, side: soft ? THREE.DoubleSide : THREE.FrontSide }), soft ? 'plant' : 'bush', (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uNoise;
uniform vec2 uCloud, uKeeper;
uniform float uTime, uCloudK;
${CLOUD}`)
      .replace('#include <beginnormal_vertex>', soft ? 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);' : '#include <beginnormal_vertex>')
      .replace('#include <project_vertex>', `
#ifdef USE_INSTANCING
  vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vec2 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
#else
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vec2 root = wp.xz;
#endif
#ifndef LITE
  float gust = sin(uTime * 1.7 + root.x * 0.7 + root.y * 0.4) * 0.6 + sin(uTime * 2.9 + root.x * 1.9 - root.y * 1.3) * 0.4;
  float up = max(wp.y, 0.0);
  wp.x += (0.05 + gust * 0.11) * up * ${soft ? '1.6' : '0.35'};
  wp.z += gust * 0.05 * up;
  ${soft ? `vec2 away = root - uKeeper;
  float near = 1.0 - smoothstep(0.1, 0.6, length(away));
  wp.xz += normalize(away + 0.001) * near * up * 0.9;
  wp.y *= 1.0 - near * 0.45;` : ''}
  vColor.rgb *= cloudShade(root);
#endif
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;`);
    if (soft) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  });
}

/** triangles gathered by hand: position, normal and colour for each corner */
export class Tris {
  pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];
  /** a leaf: a kite from `at`, `len` long along `dir`, `w` wide across `side`, darker at the root than at the tip */
  leaf(at: THREE.Vector3, dir: THREE.Vector3, side: THREE.Vector3, len: number, w: number, root: THREE.Color, tip: THREE.Color, n: THREE.Vector3, belly = 0.45) {
    const mid = at.clone().addScaledVector(dir, len * belly), top = at.clone().addScaledVector(dir, len);
    const l = mid.clone().addScaledVector(side, -w / 2), r = mid.clone().addScaledVector(side, w / 2), m = root.clone().lerp(tip, 0.55);
    const i = this.pos.length / 3;
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    for (const [p, c] of [[at, root], [r, m], [top, tip], [l, m]] as const) {
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(c.r, c.g, c.b);
    }
  }
  /** a whole geometry in one colour, darker toward its bottom */
  add(g: THREE.BufferGeometry, low: THREE.Color, high: THREE.Color) {
    const f = g.index ? g.toNonIndexed() : g;
    const p = f.attributes.position, n = f.attributes.normal, c = new THREE.Color();
    f.computeBoundingBox();
    const y0 = f.boundingBox!.min.y, h = f.boundingBox!.max.y - y0 || 1;
    for (let i = 0; i < p.count; i++) {
      c.copy(low).lerp(high, (p.getY(i) - y0) / h);
      this.idx.push(this.pos.length / 3);
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.nor.push(n.getX(i), n.getY(i), n.getZ(i)); this.col.push(c.r, c.g, c.b);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

/** old tablets: plants with fewer, bigger leaves (set by groundMesh, which is made first) */
let sparse = false;

/** a fluffy ball of leaves of radius 1: bushes, hedges and tree tops are made of these (white: tinted per use) */
export function leafBall(t: Tris, at: THREE.Vector3, r: number, color: THREE.Color, leaves = 130) {
  const big = sparse ? 1.5 : 1;
  leaves = Math.round(leaves / (big * big));
  const dark = color.clone().multiplyScalar(0.62), mid = color.clone().multiplyScalar(0.92), light = color.clone().lerp(new THREE.Color(0xf4ff9a), 0.4);
  t.add(new THREE.IcosahedronGeometry(r * 0.86, 1).translate(at.x, at.y, at.z), dark, mid);
  const n = new THREE.Vector3(), side = new THREE.Vector3(), dir = new THREE.Vector3(), root = new THREE.Color(), tip = new THREE.Color();
  for (let i = 0; i < leaves; i++) {
    const y = 1 - ((i + 0.5 + Math.sin(i * 12.9) * 3) / leaves) * 1.7, rr = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + Math.sin(i * 7.7) * 0.35;
    n.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    side.set(-Math.sin(a), 0, Math.cos(a));
    // leaves lie like shingles: outward and a little down
    dir.copy(n).multiplyScalar(0.75).add(side.clone().multiplyScalar(((i * 7) % 5 - 2) * 0.16)).setY(n.y * 0.6 - 0.35).normalize();
    const k = 0.5 + y * 0.5;
    root.copy(dark).lerp(mid, k); tip.copy(mid).lerp(light, k * (0.45 + ((i * 13) % 7) * 0.09));
    t.leaf(at.clone().addScaledVector(n, r * 0.84), dir, side, r * (0.24 + 0.08 * Math.sin(i * 3.3)) * big, r * 0.25 * big, root, tip, n, 0.55);
  }
}
