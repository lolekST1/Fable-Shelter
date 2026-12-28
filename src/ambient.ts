import * as THREE from 'three';
import { look, softGround } from './look';

/** What lives in the air and leaves marks on the ground, only for the eye: nothing here touches the game's rules. */

/** motes round the camera, moved entirely by the graphics card: pollen by day, fireflies at night, snowflakes on the hill */
const MOTES = 70;
function motes() {
  const seed = new Float32Array(MOTES * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MOTES * 3), 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { ...look, uMid: { value: new THREE.Vector2() }, uSnow: { value: 0 }, uSize: { value: 1 } },
    vertexShader: `attribute vec4 seed;
uniform vec2 uMid;
uniform float uTime, uNight, uRain, uSnow, uSize;
varying vec4 vTint;
void main() {
  float t = uTime + seed.w * 60.0;
  vec3 box = vec3(13.0, mix(2.2, 6.0, uSnow), 16.0);
  vec3 p = seed.xyz * box;
  p.x += t * mix(0.12, 0.35, uSnow) + sin(t * 0.7 + seed.y * 6.0) * 0.5;
  p.y += mix(sin(t * 0.9) * 0.3, -t * 0.9, uSnow);
  p.z += sin(t * 0.5 + seed.x * 6.0) * 0.6;
  // the box follows the camera: a mote that leaves on one side comes back on the other
  p.xz = mod(p.xz - uMid, box.xz) - box.xz * 0.5 + uMid;
  p.y = mod(p.y, box.y) + 0.15;
  // pollen faintly by day, one in two a firefly that blinks at night
  float blink = smoothstep(0.1, 0.9, sin(t * 1.3 + seed.y * 40.0));
  float day = (1.0 - uNight) * 0.4, fly = uNight * blink * step(0.5, seed.w);
  vec3 c = mix(vec3(1.0, 0.86, 0.5) * day + vec3(0.75, 1.0, 0.3) * fly, vec3(0.8 - 0.4 * uNight), uSnow);
  // nothing pops at the edge of the box
  vec2 rim = smoothstep(vec2(0.0), vec2(1.2), box.xz * 0.5 - abs(p.xz - uMid));
  vTint = vec4(c, rim.x * rim.y * (1.0 - uRain));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * mix(mix(0.07, 0.24, uNight), 0.11, uSnow) * (0.6 + 0.7 * seed.z) / -mv.z;
}`,
    fragmentShader: `varying vec4 vTint;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  gl_FragColor = vec4(vTint.rgb * (a * a + 0.8 * smoothstep(0.35, 0.15, d)), vTint.a);
}`,
  });
  const p = new THREE.Points(geo, mat);
  p.frustumCulled = false;
  return p;
}

/** a flat two-winged shape: wings fold about the z axis in the shader */
function wingGeo() {
  const g = new THREE.BufferGeometry();
  // a big round front wing and a small back one, each a fan of triangles
  const fan = (cx: number, cz: number, r: number) => Array.from({ length: 7 }, (_, i) => [[cx, cz], ...[i, i + 1].map((k) => [Math.max(0.004, cx + Math.cos((k / 7) * Math.PI * 2) * r), cz + Math.sin((k / 7) * Math.PI * 2) * r])]).flat();
  const right = [...fan(0.062, 0.035, 0.055), ...fan(0.045, -0.04, 0.038)];
  g.setAttribute('position', new THREE.Float32BufferAttribute([1, -1].flatMap((s) => right.flatMap(([x, z]) => [x * s, 0, z])), 3));
  return g;
}

interface Flyer { at: THREE.Vector3; to: THREE.Vector3; yaw: number; t: number; tumble: number }
const FLIES = 7, LEAVES = 6;

export class Ambient {
  private group = new THREE.Group();
  private motes = motes();
  private flies: THREE.InstancedMesh;
  private leaves: THREE.InstancedMesh;
  private flyers: Flyer[] = [];
  private prints: THREE.InstancedMesh;
  private born: THREE.InstancedBufferAttribute;
  private nextPrint = 0;
  private lastPrint = new THREE.Vector3(99, 0, 0);
  private dummy = new THREE.Object3D();
  private clock = 0;

  constructor(scene: THREE.Scene) {
    const flap = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    flap.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = look.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  float fold = 0.35 + 0.75 * abs(sin(uTime * 9.0 + instanceMatrix[3].x * 2.0));
  transformed.y = abs(transformed.x) * sin(fold); transformed.x *= cos(fold);`);
    };
    this.flies = new THREE.InstancedMesh(wingGeo(), flap, FLIES);
    const c = new THREE.Color();
    for (let i = 0; i < FLIES; i++) this.flies.setColorAt(i, c.set([0xffa8d8, 0xfff08a, 0x9fdcff, 0xffffff, 0xffb070][i % 5]));
    const leaf = new THREE.CircleGeometry(0.055, 6).scale(0.55, 1.2, 1);
    this.leaves = new THREE.InstancedMesh(leaf, new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }), LEAVES);
    for (let i = 0; i < LEAVES; i++) this.leaves.setColorAt(i, c.set([0xd8f07a, 0xffd86a, 0xa8e070][i % 3]));
    for (let i = 0; i < FLIES + LEAVES; i++) this.flyers.push({ at: new THREE.Vector3(999, 0, 0), to: new THREE.Vector3(), yaw: 0, t: Math.random() * 9, tumble: Math.random() * 6 });

    // footprints: a ring of flat ovals that fade by themselves
    const N = 44;
    const oval = new THREE.CircleGeometry(0.075, 10).rotateX(-Math.PI / 2).scale(0.75, 1, 1.25);
    this.born = new THREE.InstancedBufferAttribute(new Float32Array(N).fill(-99), 1);
    oval.setAttribute('born', this.born);
    this.prints = new THREE.InstancedMesh(oval, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uClock: { value: 0 } },
      vertexShader: `attribute float born; uniform float uClock; varying float vA;
void main() { vA = 0.26 * (1.0 - smoothstep(4.0, 11.0, uClock - born)); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4(0.16, 0.2, 0.34, vA); }',
    }), N);
    for (const m of [this.flies, this.leaves, this.prints]) m.frustumCulled = false;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < N; i++) this.prints.setMatrixAt(i, none);
    this.group.add(this.motes, this.flies, this.leaves, this.prints);
    scene.add(this.group);
  }

  /** the saving mode hides all of it */
  set visible(on: boolean) { this.group.visible = on; }

  /** `mid`: what the camera looks at; `snow`: 0..1, how much of the view is the snowy hill; `px`: pixels per metre at 1 m */
  update(dt: number, mid: THREE.Vector3, keeper: THREE.Vector3 | null, night: number, rain: number, snow: number, px: number) {
    if (!this.group.visible) return;
    this.clock += dt;
    const u = (this.motes.material as THREE.ShaderMaterial).uniforms;
    u.uMid.value.set(mid.x, mid.z);
    u.uSnow.value = snow;
    u.uSize.value = px;
    // butterflies wander from flower to flower by day; leaves ride the wind
    const fair = night < 0.5 && rain < 0.5 && snow < 0.5;
    this.flies.visible = this.leaves.visible = fair;
    if (fair) this.flyers.forEach((f, i) => {
      const fly = i < FLIES;
      const far = Math.abs(f.at.x - mid.x) > 7 || Math.abs(f.at.z - mid.z) > 9;
      if (far || f.at.y < 0) {
        f.at.set(mid.x + (Math.random() - 0.5) * 12, fly ? 0.7 : 2.5 + Math.random() * 2, mid.z + (Math.random() - 0.5) * 16);
        f.t = 0;
      }
      f.t -= dt;
      f.tumble += dt;
      if (fly) {
        if (f.t <= 0) { f.to.set(f.at.x + (Math.random() - 0.5) * 5, 0.45 + Math.random() * 0.9, f.at.z + (Math.random() - 0.5) * 5); f.t = 2 + Math.random() * 3; }
        const dx = f.to.x - f.at.x, dz = f.to.z - f.at.z;
        f.yaw += Math.atan2(Math.sin(Math.atan2(dx, dz) - f.yaw), Math.cos(Math.atan2(dx, dz) - f.yaw)) * Math.min(1, dt * 3);
        f.at.x += Math.sin(f.yaw) * dt * 0.7;
        f.at.z += Math.cos(f.yaw) * dt * 0.7;
        f.at.y += (f.to.y - f.at.y) * dt + Math.sin(f.tumble * 6) * dt * 0.35;
        this.dummy.rotation.set(-0.3, f.yaw, 0);
      } else {
        f.at.x += (0.7 + Math.sin(f.tumble * 1.3) * 0.5) * dt;
        f.at.y -= (0.28 + Math.sin(f.tumble * 2.6) * 0.2) * dt;
        f.at.z += Math.sin(f.tumble * 0.9) * 0.3 * dt;
        this.dummy.rotation.set(f.tumble * 1.7, f.tumble * 0.9, Math.sin(f.tumble * 2) * 0.8);
      }
      this.dummy.position.copy(f.at);
      this.dummy.updateMatrix();
      (fly ? this.flies : this.leaves).setMatrixAt(fly ? i : i - FLIES, this.dummy.matrix);
    });
    this.flies.instanceMatrix.needsUpdate = this.leaves.instanceMatrix.needsUpdate = true;
    // footprints, left and right by turns
    (this.prints.material as THREE.ShaderMaterial).uniforms.uClock.value = this.clock;
    if (keeper && Math.hypot(keeper.x - this.lastPrint.x, keeper.z - this.lastPrint.z) > 0.3) {
      const yaw = Math.atan2(keeper.x - this.lastPrint.x, keeper.z - this.lastPrint.z), side = this.nextPrint % 2 ? 0.1 : -0.1;
      this.lastPrint.copy(keeper);
      if (softGround(keeper.x, keeper.z)) {
        this.dummy.position.set(keeper.x + Math.cos(yaw) * side, 0.014, keeper.z - Math.sin(yaw) * side);
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.updateMatrix();
        this.prints.setMatrixAt(this.nextPrint, this.dummy.matrix);
        this.prints.instanceMatrix.needsUpdate = true;
        this.born.setX(this.nextPrint, this.clock);
        this.born.needsUpdate = true;
        this.nextPrint = (this.nextPrint + 1) % this.born.count;
      }
    }
  }
}

export interface Lamp { at: THREE.Vector3; color: THREE.Color; power: number; fire: boolean }
/** Warm light on the ground and the creatures from the lamps nearest to the camera. Two real lights are all a phone
 *  gets, so they move: one fades out where it is, then comes up at the next lamp. */
export class LampLight {
  private lights: { l: THREE.PointLight; lamp: Lamp | null }[] = [];
  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 5.5, 1.4);
      scene.add(l);
      this.lights.push({ l, lamp: null });
    }
  }
  /** no lights at all in the saving mode (every material is compiled again without them) */
  set visible(on: boolean) { for (const { l } of this.lights) l.visible = on; }

  update(dt: number, t: number, mid: THREE.Vector3, night: number, lamps: Lamp[]) {
    if (!this.lights[0].l.visible) return;
    const near = night < 0.02 ? [] : lamps.map((p) => ({ p, d: Math.hypot(p.at.x - mid.x, p.at.z - mid.z) })).filter((e) => e.d < 11).sort((a, b) => a.d - b.d).slice(0, 2).map((e) => e.p);
    for (const s of this.lights) {
      const want = s.lamp && near.includes(s.lamp) ? s.lamp.power * night : 0;
      const flicker = s.lamp?.fire ? 0.88 + 0.12 * Math.sin(t * 11) * Math.sin(t * 7.3) : 1;
      s.l.intensity += (want * flicker - s.l.intensity) * Math.min(1, dt * 5);
      if (want === 0 && s.l.intensity < 0.05) {
        s.l.intensity = 0;
        s.lamp = near.find((p) => !this.lights.some((o) => o.lamp === p)) ?? null;
        if (s.lamp) { s.l.position.copy(s.lamp.at).setY(1.1); s.l.color.copy(s.lamp.color); }
      }
    }
  }
}
