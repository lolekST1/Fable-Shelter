import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bake } from './props';
import { Tris, groundMesh, isMeadow, leafBall, meadowColor, plantMaterial, type Land } from './look';

export function blobShadowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(40,60,50,0.55)');
  grad.addColorStop(0.5, 'rgba(40,60,50,0.25)');
  grad.addColorStop(1, 'rgba(40,60,50,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function buildSky(scene: THREE.Scene) {
  const geo = new THREE.SphereGeometry(80, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x8fcde8) },
      mid: { value: new THREE.Color(0xd6eef5) },
      bottom: { value: new THREE.Color(0xfbf1dc) },
    },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
      void main(){ float h = normalize(vP).y; vec3 c = h > 0.0 ? mix(mid, top, smoothstep(0.0, 0.6, h)) : mix(mid, bottom, smoothstep(0.0, -0.3, h)); gl_FragColor = vec4(c, 1.0);
#include <colorspace_fragment>
      }`,
  });
  scene.add(new THREE.Mesh(geo, mat));

  // soft puffy clouds
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xdde9ef, emissiveIntensity: 0.5 });
  const r = rand(7);
  const clouds = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const c = new THREE.Group();
    const n = 4 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), cloudMat);
      const sz = 1.2 + r() * 1.3;
      s.scale.set(sz, sz * 0.8, sz);
      s.position.set((k - n / 2) * 1.4, r() * 0.6, r() * 0.8);
      c.add(s);
    }
    const ang = (i / 7) * Math.PI * 2 + r();
    c.position.set(Math.sin(ang) * 38, 9 + r() * 7, Math.cos(ang) * 38 - 8);
    c.lookAt(0, c.position.y, 0);
    clouds.add(bake(c));
  }
  scene.add(clouds);
  clouds.userData.sky = mat;
  clouds.userData.cloudMat = cloudMat;
  return clouds;
}

const SKY_DAY = { top: new THREE.Color(0x8fcde8), mid: new THREE.Color(0xd6eef5), bottom: new THREE.Color(0xfbf1dc), cloud: new THREE.Color(0xffffff) };
const SKY_NIGHT = { top: new THREE.Color(0x1c2a58), mid: new THREE.Color(0x3d5285), bottom: new THREE.Color(0x5a6590), cloud: new THREE.Color(0x56628c) };
const GREY = new THREE.Color(0xaab6c0);

/** recolour the sky, the clouds and the fog for the time of day (light 1 day .. 0 night) and rain (0..1) */
export function tintSky(clouds: THREE.Group, fog: THREE.Fog, light: number, rain: number) {
  const mat = clouds.userData.sky as THREE.ShaderMaterial;
  for (const k of ['top', 'mid', 'bottom'] as const) {
    const c = (mat.uniforms[k].value as THREE.Color).copy(SKY_NIGHT[k]).lerp(SKY_DAY[k], light);
    c.lerp(GREY.clone().multiplyScalar(0.4 + 0.6 * light), rain * 0.6);
  }
  (clouds.userData.cloudMat as THREE.MeshLambertMaterial).emissive.copy(SKY_NIGHT.cloud).lerp(SKY_DAY.cloud, light).multiplyScalar(0.85);
  fog.color.copy(mat.uniforms.mid.value);
}

/** falling rain round the camera: one instanced mesh of thin streaks, as many shown as it rains hard */
export class Rain {
  private mesh: THREE.InstancedMesh;
  private drops: { x: number; y: number; z: number; v: number }[] = [];
  private dummy = new THREE.Object3D();
  static readonly N = 240;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.018, 0.42, 0.018);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.55, depthWrite: false }), Rain.N);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < Rain.N; i++) this.drops.push({ x: (Math.random() - 0.5) * 18, y: Math.random() * 11, z: (Math.random() - 0.5) * 18, v: 9 + Math.random() * 4 });
    scene.add(this.mesh);
  }

  /** amount 0..1; drops fall around (cx, cz) */
  update(dt: number, amount: number, cx: number, cz: number) {
    const n = Math.round(Rain.N * amount);
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      d.y -= d.v * dt;
      if (d.y < 0) { d.y += 11; d.x = (Math.random() - 0.5) * 18; d.z = (Math.random() - 0.5) * 18; }
      this.dummy.position.set(cx + d.x, d.y, cz + d.z - 2);
      this.dummy.rotation.z = 0.12;
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** things the keeper bumps into: round bushes and the fence arc behind the pen */
export interface Obstacles {
  circles: [number, number, number][];
  /** fence arcs between `inner` and `halfAngle` (angle from straight north), gates in the gaps */
  fence: { radius: number; halfAngle: number; inner: number };
}

/** grass in tiles this wide: only the tiles in view are drawn */
const TILE = 5; // twice that on old tablets

/** many copies of a plant glued into one mesh: on the Adreno 308 (old tablets) instanced drawing is slow out of all
 *  proportion, 107 thousand triangles without it took 39 ms and 153 thousand with it 62 (28.12.2026) */
function gluePlants(parts: THREE.BufferGeometry[], at: THREE.Matrix4[], tint: (part: number, copy: number) => THREE.Color, mat: THREE.Material) {
  const all = parts.flatMap((part, p) => at.map((m, i) => {
    const g = part.clone().applyMatrix4(m), c = g.attributes.color, t = tint(p, i);
    for (let k = 0; k < c.count; k++) c.setXYZ(k, c.getX(k) * t.r, c.getY(k) * t.g, c.getZ(k) * t.b);
    return g;
  }));
  return new THREE.Mesh(mergeGeometries(all)!, mat);
}

export function buildGround(scene: THREE.Scene, shadowTex: THREE.Texture, land: Land, still: THREE.WebGLRenderer | null): Obstacles {
  scene.add(groundMesh(land, still));
  const r = rand(42);
  const dummy = new THREE.Object3D();
  const UP = new THREE.Vector3(0, 1, 0);
  const white = new THREE.Color(0xffffff);

  // tufts of soft blades, a little darker at the root; each takes the colour of the ground it grows on
  const tuft = new Tris();
  const root = new THREE.Color(0.62, 0.68, 0.6), tip = new THREE.Color(1.32, 1.3, 1.05);
  for (let i = 0; i < (still ? 4 : 7); i++) {
    const a = i * 2.4, lean = i ? 0.45 + (i % 3) * 0.16 : 0.08;
    const dir = new THREE.Vector3(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize();
    tuft.leaf(new THREE.Vector3(Math.cos(a) * 0.035, -0.01, Math.sin(a) * 0.035), dir, new THREE.Vector3(Math.cos(a * 1.7), 0, Math.sin(a * 1.7)), 0.15 + (i % 3) * 0.035, 0.05, root, tip, UP);
  }
  const tuftGeo = tuft.geometry();
  const plant = plantMaterial();
  // old tablets (Adreno 308) spent half of each frame on the plants: a third of the tufts there, in fewer draw calls
  const tile = still ? TILE * 2 : TILE, patches = still ? 350 : 1050;
  const tiles = new Map<string, { x: number; z: number; s: number; c: THREE.Color }[]>();
  const grow = (x: number, z: number, s: number) => {
    if (Math.hypot(x, z) > 21 || !isMeadow(x, z)) return;
    const key = Math.floor(x / tile) + ',' + Math.floor(z / tile);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key)!.push({ x, z, s, c: meadowColor(new THREE.Color(), x, z).multiplyScalar(0.94 + r() * 0.16) });
  };
  // patches: thick in the middle, loose at the edge, open meadow in between
  for (let i = 0; i < patches; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 20, cx = Math.cos(a) * d, cz = Math.sin(a) * d;
    const n = 3 + Math.floor(r() * 9), wide = 0.25 + r() * 0.5;
    for (let k = 0; k < n; k++) {
      const q = r() * Math.PI * 2, e = r() * wide;
      grow(cx + Math.cos(q) * e, cz + Math.sin(q) * e, (0.75 + r() * 0.65) * (1.1 - (e / wide) * 0.35));
    }
  }
  for (const list of tiles.values()) {
    if (still) {
      scene.add(gluePlants([tuftGeo], list.map((t) => {
        dummy.position.set(t.x, 0, t.z);
        dummy.rotation.set(0, r() * 6.28, 0);
        dummy.scale.setScalar(t.s * 1.15);
        dummy.updateMatrix();
        return dummy.matrix.clone();
      }), (_, i) => list[i].c, plant));
      continue;
    }
    const m = new THREE.InstancedMesh(tuftGeo, plant, list.length);
    list.forEach((t, i) => {
      dummy.position.set(t.x, 0, t.z);
      dummy.rotation.set(0, r() * 6.28, 0);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, t.c);
    });
    m.receiveShadow = true;
    m.computeBoundingSphere();
    scene.add(m);
  }

  // flowers in little groups of one colour: a stem with two leaves, five petals round a yellow heart
  const palette = [0xff8fb8, 0xffd84f, 0xffffff, 0xb79bff, 0xff9d5c, 0x86cdff];
  const stem = new Tris(), petals = new Tris(), heart = new Tris();
  const g0 = new THREE.Color(0x3f8a3a), g1 = new THREE.Color(0x7cc653);
  stem.leaf(new THREE.Vector3(), UP, new THREE.Vector3(1, 0, 0), 0.27, 0.03, g0, g1, UP);
  stem.leaf(new THREE.Vector3(), new THREE.Vector3(0.75, 0.65, 0).normalize(), new THREE.Vector3(0, 0, 1), 0.15, 0.05, g0, g1, UP);
  stem.leaf(new THREE.Vector3(), new THREE.Vector3(-0.7, 0.7, 0.2).normalize(), new THREE.Vector3(0, 0, 1), 0.13, 0.05, g0, g1, UP);
  const inner = new THREE.Color(0.72, 0.62, 0.72);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    // the flower looks a little toward the camera (south)
    const dir = new THREE.Vector3(Math.cos(a), 0.3, Math.sin(a)).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.45).normalize();
    petals.leaf(new THREE.Vector3(0, 0.27, 0), dir, new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.45), 0.115, 0.105, inner, white, UP, 0.62);
  }
  heart.add((still ? new THREE.OctahedronGeometry(0.036) : new THREE.SphereGeometry(0.036, 5, 3)).translate(0, 0.285, 0.012), new THREE.Color(0xe89a1c), new THREE.Color(0xffe680));
  const F = 260;
  const flowers = [stem, petals, heart].map((t) => new THREE.InstancedMesh(t.geometry(), plant, F));
  const fc = new THREE.Color();
  let fx = 0, fz = 0, fk = 0, nf = 0;
  for (let i = 0; i < 1200 && nf < F; i++) {
    if (i % 5 === 0) { fx = (r() - 0.5) * 27; fz = (r() - 0.5) * 27; fk = Math.floor(r() * palette.length); }
    const x = fx + (r() - 0.5) * 1.1, z = fz + (r() - 0.5) * 1.1;
    if (!isMeadow(x, z, 0.25) || Math.hypot(x, z) < 1.6) continue;
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, (r() - 0.5) * 1.2, 0);
    dummy.scale.setScalar(0.85 + r() * 0.55);
    dummy.updateMatrix();
    for (const m of flowers) m.setMatrixAt(nf, dummy.matrix);
    flowers[1].setColorAt(nf++, fc.set(palette[fk]));
  }
  if (still) {
    const at = Array.from({ length: nf }, (_, i) => { const m = new THREE.Matrix4(); flowers[0].getMatrixAt(i, m); return m; });
    scene.add(gluePlants(flowers.map((m) => m.geometry), at, (p, i) => (p === 1 ? (flowers[1].getColorAt(i, fc), fc) : white), plant));
  } else for (const m of flowers) { m.count = nf; scene.add(m); }

  // leafy bushes
  const bushMat = plantMaterial(false);
  const bushes: [number, number, number][] = [[-4.2, -3.5, 1.1], [4.6, -4.2, 1.3], [-6.5, 1.5, 0.9], [6.8, 0.8, 1], [-3.4, -6.4, 0.8], [3.6, -6.6, 1.1]];
  const bushColor = new THREE.Color(0x7cc858);
  const t = new Tris(), shade: THREE.BufferGeometry[] = []; // all six drawn as one, and their shadows too
  for (const [x, z, s] of bushes) {
    // a big middle ball and smaller ones round it: a low, lumpy cushion
    leafBall(t, new THREE.Vector3(x, 0.42 * s, z), 0.52 * s, bushColor);
    for (let k = 0; k < 5; k++) {
      const a = k * 1.257 + r(), d = 0.42 + r() * 0.12;
      leafBall(t, new THREE.Vector3(x + Math.cos(a) * d * s, (0.24 + r() * 0.12) * s, z + Math.sin(a) * d * 0.8 * s), (0.27 + r() * 0.12) * s, bushColor, 70);
    }
    shade.push(new THREE.PlaneGeometry(2.4 * s, 2.4 * s).rotateX(-Math.PI / 2).translate(x, 0.012, z));
  }
  const bushMesh = new THREE.Mesh(t.geometry(), bushMat);
  bushMesh.castShadow = true;
  scene.add(bushMesh, new THREE.Mesh(mergeGeometries(shade)!, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.5 })));

  // a wooden fence all round the pen, with a front gate to the camp and a back gate to the north
  const woodMat = new THREE.MeshLambertMaterial({ color: 0xc89a6a });
  const fence = new THREE.Group();
  const HALF = Math.PI * 0.86;
  const INNER = Math.PI * 0.14;
  for (const side of [-1, 1]) {
    const n = 11;
    for (let i = 0; i < n; i++) {
      const ang = side * (INNER + (i / (n - 1)) * (HALF - INNER));
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.8, 8), woodMat);
      post.position.set(Math.sin(ang) * 3.6, 0.4, -Math.cos(ang) * 3.6);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), woodMat);
      cap.position.copy(post.position).setY(0.82);
      fence.add(post, cap);
      if (i < n - 1) {
        const ang2 = side * (INNER + ((i + 1) / (n - 1)) * (HALF - INNER));
        const a3 = new THREE.Vector3(Math.sin(ang) * 3.6, 0, -Math.cos(ang) * 3.6);
        const b3 = new THREE.Vector3(Math.sin(ang2) * 3.6, 0, -Math.cos(ang2) * 3.6);
        for (const y of [0.3, 0.6]) {
          const len = a3.distanceTo(b3);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.07, 0.05), woodMat);
          rail.position.copy(a3).lerp(b3, 0.5).setY(y);
          rail.rotation.y = -Math.atan2(b3.z - a3.z, b3.x - a3.x);
          fence.add(rail);
        }
      }
    }
  }
  scene.add(bake(fence)); // one mesh instead of 84 posts, caps and rails
  return {
    circles: bushes.map(([x, z, s]) => [x, z, 0.75 * s] as [number, number, number]),
    fence: { radius: 3.6, halfAngle: HALF, inner: INNER },
  };
}

/** A little rain cloud that appears over the creature, drizzles and fades. */
export class RainPuff {
  group = new THREE.Group();
  private drops: THREE.InstancedMesh;
  private dropState: { y: number; x: number; z: number; v: number }[] = [];
  private life = -1;
  private puffMat: THREE.MeshLambertMaterial;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.puffMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xc8d6e6, emissiveIntensity: 0.4, transparent: true });
    const cloud = new THREE.Group();
    const parts: [number, number, number, number][] = [[0, 0, 0, 0.32], [0.3, -0.04, 0.05, 0.25], [-0.3, -0.05, 0, 0.24], [0.12, 0.14, -0.05, 0.22], [-0.14, 0.1, 0.06, 0.2]];
    for (const [x, y, z, s] of parts) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.puffMat);
      m.position.set(x, y, z);
      m.scale.setScalar(s);
      cloud.add(m);
    }
    this.group.add(cloud);
    const dropGeo = new THREE.SphereGeometry(0.035, 8, 6);
    dropGeo.scale(1, 1.8, 1);
    this.drops = new THREE.InstancedMesh(
      dropGeo,
      new THREE.MeshStandardMaterial({ color: 0x8fd0ff, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.9 }),
      14,
    );
    for (let i = 0; i < 14; i++) this.dropState.push({ y: -Math.random(), x: 0, z: 0, v: 0 });
    this.group.add(this.drops);
    this.group.visible = false;
    scene.add(this.group);
  }

  trigger(at: THREE.Vector3) {
    this.group.position.copy(at);
    this.life = 0;
    this.group.visible = true;
    for (const d of this.dropState) this.respawn(d, Math.random() * 0.4);
  }

  private respawn(d: { y: number; x: number; z: number; v: number }, y = 0) {
    d.x = (Math.random() - 0.5) * 0.6;
    d.z = (Math.random() - 0.5) * 0.3;
    d.y = -0.15 - y;
    d.v = 0;
  }

  update(dt: number, floorY: number) {
    if (this.life < 0) return;
    this.life += dt;
    const L = this.life;
    const appear = THREE.MathUtils.smoothstep(L, 0, 0.25);
    const fade = 1 - THREE.MathUtils.smoothstep(L, 2.2, 2.8);
    const s = appear * (0.9 + 0.1 * Math.sin(L * 6));
    this.group.children[0].scale.setScalar(Math.max(0.001, s));
    this.group.position.y += Math.sin(L * 3) * 0.002;
    this.puffMat.opacity = fade;
    (this.drops.material as THREE.Material).opacity = 0.9 * fade;
    for (let i = 0; i < this.dropState.length; i++) {
      const d = this.dropState[i];
      d.v += 9.8 * dt;
      d.y -= d.v * dt;
      if (this.group.position.y + d.y < floorY && L < 2.2) this.respawn(d);
      this.dummy.position.set(d.x, d.y, d.z);
      this.dummy.scale.setScalar(L < 0.25 ? 0.001 : 1);
      this.dummy.updateMatrix();
      this.drops.setMatrixAt(i, this.dummy.matrix);
    }
    this.drops.instanceMatrix.needsUpdate = true;
    if (L > 2.9) {
      this.life = -1;
      this.group.visible = false;
    }
  }
}
