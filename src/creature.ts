import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { rimLight } from './look';

/** a painted eye on a textured model, with the face surface sampled around it (see lids.json) */
export interface LidData {
  r: number;
  skin: number[];
  /** lid radius, frame normal / right / up, and a (grid+1)^2 lattice of face points around the eye */
  R: number;
  n: number[];
  right: number[];
  up: number[];
  grid: number;
  pts: number[];
}

interface PaintedLid {
  mesh: THREE.Mesh;
  shut: { value: number };
}

/**
 * Eyelid for a painted eye: a thin skin-coloured shell moulded on the face around the eye,
 * with a slight bulge like a real lid. Closing sweeps it down from the top; when shut it shows
 * a small lash curve so the closed eye reads as a happy "‿".
 */
function makeLid(d: LidData): PaintedLid {
  const G = d.grid, R = d.R;
  const n = new THREE.Vector3(...(d.n as [number, number, number]));
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const k = (j * (G + 1) + i) * 3, x = (i / G) * 2 - 1, y = (j / G) * 2 - 1;
    // lift off the face a touch, more in the middle so the lid has some volume
    const lift = R * (0.05 + 0.2 * Math.max(0, 1 - x * x - y * y));
    pos.push(d.pts[k] + n.x * lift, d.pts[k + 1] + n.y * lift, d.pts[k + 2] + n.z * lift);
    uv.push(x, y);
  }
  const inDisc = (i: number, j: number) => { const x = (i / G) * 2 - 1, y = (j / G) * 2 - 1; return x * x + y * y < 1.6; };
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    if (!(inDisc(i, j) || inDisc(i + 1, j + 1))) continue;
    const a = j * (G + 1) + i, b = a + 1, c = a + G + 1, e = c + 1;
    idx.push(a, b, e, a, e, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('lidUV', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const [sr, sg, sb] = d.skin;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setRGB(sr / 255, sg / 255, sb / 255, THREE.SRGBColorSpace),
    roughness: 0.9,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const shut = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uShut = shut;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 lidUV;\nvarying vec2 vL;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = lidUV;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uShut;\nvarying vec2 vL;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  if (dot(vL, vL) > 1.0) discard;
  // lid edge sweeps down from the top, curved like a real eyelid
  float edge = 1.0 - 2.15 * uShut - 0.25 * uShut * (1.0 - vL.x * vL.x);
  if (vL.y < edge) discard;
  float rim = (1.0 - smoothstep(0.0, 0.12, vL.y - edge)) * step(uShut, 0.97);
  // closed: a small smiling lash curve
  float yl = 0.02 - 0.32 * (1.0 - vL.x * vL.x);
  float lash = (1.0 - smoothstep(0.05, 0.1, abs(vL.y - yl))) * (1.0 - smoothstep(0.7, 0.85, abs(vL.x))) * smoothstep(0.85, 1.0, uShut);
  diffuseColor.rgb *= 1.0 - 0.72 * max(lash, rim * 0.6);
}`,
      );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  return { mesh, shut };
}

export class Creature {
  /** debug: hold every painted eyelid at a fixed closure (?eyes=closed / ?eyes=half) */
  static forceShut: number | undefined;
  /** hold this creature's painted eyelids at a closure (sleeping); undefined = normal blinking */
  eyesShut: number | undefined;
  root = new THREE.Group();
  private body = new THREE.Group();
  private paintedLids: PaintedLid[] = [];
  private shadow: THREE.Mesh;
  private t = Math.random() * 10;
  private nextBlink = 2;
  private blinkT = -1;
  private hopT = -1;
  private yaw = 0;
  private targetYaw = 0;
  onHopPeak?: () => void;
  /** standing height in world units (top of the head) */
  height = 1;
  private skin!: THREE.MeshPhysicalMaterial | THREE.MeshLambertMaterial;
  private mesh!: THREE.Mesh;
  /** walking speed as a fraction of full speed (0 = standing); drives the waddle */
  walk = 0;
  private stepPhase = 0;
  private peaked = false;
  private disposed = false;

  constructor(gltf: GLTF, height: number, shadowTex: THREE.Texture, lidData: LidData[] = []) {
    // one parse is shared by every copy of the species (spawnCreature in main.ts): the file's mesh stays untouched,
    // each copy gets its own mesh and material over the shared geometry and textures
    const src = gltf.scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh;
    if (!src.userData.baked) {
      // bake the node transforms from the file into the geometry so size and floor line are right; once per parse,
      // a second bake would scale the shared geometry again
      gltf.scene.updateMatrixWorld(true);
      src.geometry.applyMatrix4(src.matrixWorld);
      src.geometry.computeBoundingBox();
      src.userData.baked = true;
    }
    // the model comes with its own painted texture: keep it, add a soft fabric sheen
    const m = src.material as THREE.MeshStandardMaterial;
    // (old tablets get plain Lambert models from loadModel in main.ts, and stay with that)
    this.skin = 'isMeshLambertMaterial' in m ? (m as unknown as THREE.MeshLambertMaterial).clone() : rimLight(new THREE.MeshPhysicalMaterial({
      map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap,
      roughness: 0.85 * m.roughness, metalness: 0, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xffffff),
      // Pixal3D meshes can have thin open spots (tentacle tips); keep the file's double-sided flag so they don't show holes
      side: m.side,
    }));
    const mesh = new THREE.Mesh(src.geometry, this.skin);
    mesh.castShadow = true;
    this.mesh = mesh;
    this.height = height;
    const bb = mesh.geometry.boundingBox!;
    const y0 = bb.min.y;
    const scale = height / (bb.max.y - y0);
    const model = new THREE.Group();
    model.add(mesh);
    for (const l of lidData) {
      const lid = makeLid(l);
      model.add(lid.mesh);
      this.paintedLids.push(lid);
    }
    model.scale.setScalar(scale);
    model.position.y = -y0 * scale;
    this.body.add(model);
    this.root.add(this.body);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(height * 1.5, height * 1.5),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.01;
    this.shadow.renderOrder = -1;
    this.root.add(this.shadow);
  }

  /** free what this copy holds on the graphics card, once it has left the scene for good (three.js keeps it until
   *  told). The geometry and textures are shared by the species: spawnCreature in main.ts frees them with the last copy.
   *  Things attached to it (carried items, wardrobe) are not touched: they share their meshes with others.
   *  A second call does nothing, so it never counts the same copy out of its species twice. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.skin.dispose();
    for (const l of this.paintedLids) { l.mesh.geometry.dispose(); (l.mesh.material as THREE.Material).dispose(); }
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose(); // its texture is shared by every shadow: it stays
    this.onDispose?.();
  }
  /** set by spawnCreature: counts this copy out of its species' shared model */
  onDispose?: () => void;

  /** carry something on the body (it turns, bobs and squashes with the creature) */
  attach(o: THREE.Object3D) {
    this.body.add(o);
  }

  /** tint the whole creature, e.g. a pale blue chill while it is sick; null restores it */
  setTint(c: THREE.ColorRepresentation | null) {
    this.skin.color.set(c ?? 0xffffff);
  }

  /** a small involuntary jolt (sneeze, hiccup, shiver) */
  twitch(strength = 1) {
    this.twitchT = 0;
    this.twitchK = strength;
  }
  private twitchT = -1;
  private twitchK = 1;

  hop() {
    if (this.hopT >= 0) return;
    this.hopT = 0;
    this.peaked = false;
    this.blinkT = 0;
  }

  lookAt(worldX: number, worldZ: number) {
    const dx = worldX - this.root.position.x;
    const dz = worldZ - this.root.position.z;
    this.targetYaw = Math.atan2(dx, dz);
  }

  update(dt: number) {
    this.t += dt;
    // breathing and gentle sway
    let sy = 1 + Math.sin(this.t * 2.2) * 0.018;
    let sxz = 1 - Math.sin(this.t * 2.2) * 0.009;
    let lift = 0;
    this.body.rotation.z = Math.sin(this.t * 1.1) * 0.035;

    // hop with squash and stretch
    if (this.hopT >= 0) {
      this.hopT += dt;
      const T = this.hopT;
      if (T < 0.12) {
        const k = T / 0.12;
        sy *= 1 - 0.18 * Math.sin(k * Math.PI * 0.5);
        sxz *= 1 + 0.1 * Math.sin(k * Math.PI * 0.5);
      } else if (T < 0.62) {
        const k = (T - 0.12) / 0.5;
        lift = Math.sin(k * Math.PI) * 0.55;
        const stretch = Math.sin(k * Math.PI);
        sy *= 1 + 0.1 * (1 - stretch) * (k < 0.5 ? 1 : 0.4);
        sxz *= 1 - 0.05 * (1 - stretch);
        if (k > 0.5 && !this.peaked) {
          this.peaked = true;
          this.onHopPeak?.();
        }
      } else if (T < 0.82) {
        const k = (T - 0.62) / 0.2;
        const s = Math.sin(k * Math.PI);
        sy *= 1 - 0.14 * s;
        sxz *= 1 + 0.08 * s;
      } else {
        this.hopT = -1;
      }
    }
    // waddle: little bounces with a side-to-side rock while walking
    if (this.walk > 0.01) {
      this.stepPhase += dt * (6 + 6 * this.walk);
      lift += Math.abs(Math.sin(this.stepPhase)) * 0.07 * this.walk;
      this.body.rotation.z += Math.sin(this.stepPhase) * 0.1 * this.walk;
      sy *= 1 - Math.abs(Math.cos(this.stepPhase)) * 0.03 * this.walk;
    } else this.stepPhase = 0;
    if (this.twitchT >= 0) {
      this.twitchT += dt;
      const k = this.twitchT / 0.28;
      if (k >= 1) this.twitchT = -1;
      else {
        const s = Math.sin(k * Math.PI);
        sy *= 1 - 0.1 * s * this.twitchK;
        sxz *= 1 + 0.07 * s * this.twitchK;
        lift += Math.max(0, Math.sin(k * Math.PI * 2)) * 0.08 * this.twitchK;
      }
    }
    this.body.scale.set(sxz, sy, sxz);
    this.body.position.y = lift;
    const sh = 1 - lift * 0.6;
    this.shadow.scale.set(sh, sh, sh);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.55 * sh;

    // turn toward the point of interest
    let diff = this.targetYaw - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.yaw += diff * Math.min(1, dt * (this.walk > 0.05 ? 12 : 4));
    this.body.rotation.y = this.yaw;

    // blinking
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.nextBlink = 2 + Math.random() * 3.5;
    }
    let lid = 1;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const k = this.blinkT / 0.16;
      lid = k < 1 ? Math.max(0.08, Math.abs(1 - 2 * k)) : 1;
      if (k >= 1) this.blinkT = -1;
    }
    // painted eyes: the lid covers the eye for the length of the blink
    const shut = Creature.forceShut ?? this.eyesShut ?? Math.min(1, (1 - lid) / 0.92);
    for (const l of this.paintedLids) {
      l.mesh.visible = shut > 0.02;
      l.shut.value = shut;
    }
  }
}
