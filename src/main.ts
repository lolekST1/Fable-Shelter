import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Creature, type LidData } from './creature';
import lidJson from './lids.json';
const lidData = lidJson as Record<string, LidData[]>;
/** the page address switches (?quality, ?cam, ?gltest...), read once */
const params = new URLSearchParams(location.search);
const eyesParam = params.get('eyes');
if (eyesParam) Creature.forceShut = eyesParam === 'half' ? 0.5 : 1;
import { blobShadowTexture, buildGround, buildSky, Rain, RainPuff, tintSky } from './world';
import { Sfx } from './sfx';
import { Joystick } from './joystick';
import { CAVE_C, CAVE_GAP, CAVE_R, GAP, GLADE_C, GLADE_R, Game, HOUSE_DOOR, POND_C, SEA_A, SEA_C, SEA_GAP, SEA_R, SNOW_C, SNOW_GAP, SNOW_R } from './game';
import { look, setLite, updateLook, type Circle } from './look';
import { Ambient, LampLight } from './ambient';
import { firstInput, initPlatform, loadingFinished, platformReady, sessionStart } from './platform';

initPlatform();
sessionStart();
// inside a game portal's page (Poki) arrow keys, space and the mouse wheel must not scroll the page around the game;
// typing in the backup box and scrolling the album still work
window.addEventListener('keydown', (e) => {
  if (['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)
    && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || (e.key === ' ' && e.target instanceof HTMLButtonElement))) e.preventDefault();
});
window.addEventListener('wheel', (e) => {
  if (!(e.target as Element).closest?.('#album, #wardrobe, #backup')) e.preventDefault();
}, { passive: false });

// ?gltest=nofacing / mediump / noaa (see ?glinfo below): on the Adreno 308 tablet every lit material came out black,
// even with only an ambient light; unlit ones were fine. Known Adreno 3xx suspects: gl_FrontFacing and highp.
const GLT = (params.get('gltest') ?? '').split(',');
if (GLT.includes('nofacing')) THREE.ShaderChunk.normal_fragment_begin = THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0');
// Found by ?gltest on the Huawei MediaPad T3 10 (Adreno 308, WebGL 1 only): it reports highp, but with highp every lit
// material comes out black; with mediump the scene is right. So devices without WebGL 2 get mediump (?gltest=highp to try).
const NO_WEBGL2 = !document.createElement('canvas').getContext('webgl2');
const MEDIUMP = GLT.includes('mediump') || (NO_WEBGL2 && !GLT.includes('highp'));
/** every renderer in the game is made here, so none can miss mediump (the album portraits once did and came out black); tools/zasady.mjs checks it */
const makeRenderer = (o: THREE.WebGLRendererParameters) => new THREE.WebGLRenderer({ ...o, ...(MEDIUMP ? { precision: 'mediump' as const } : {}) });
const renderer = makeRenderer({ antialias: !GLT.includes('noaa') && !NO_WEBGL2, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd6eef5, 24, 50);
const pmrem = new THREE.PMREMGenerator(renderer);
// WebGL 1 (old tablets, e.g. Adreno 308): the scene came out black there. Start safe: no environment reflections
// (their half-float maps are often missing on such GPUs) and no shadows (see the quality levels). ?env and ?quality=N
// turn them back on to test, ?glinfo shows what the GPU can do and any shader errors.
const WEBGL1 = !renderer.capabilities.isWebGL2;
const ENV = !(WEBGL1 || params.has('noenv')) || params.has('env');
if (ENV) scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
// three.js r162 (the last one that runs on WebGL 1, e.g. Adreno 308 tablets) has no scene.environmentIntensity:
// the same dimming goes on each lit material's envMapIntensity, refreshed when it changes or new things appear
let envLevel = -1, envT = 0;
function setEnvironment(level: number, dt: number) {
  envT -= dt;
  if (Math.abs(level - envLevel) < 0.01 && envT > 0) return;
  envLevel = level;
  envT = 1; // things loaded since (creatures, props) pick it up within a second
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) {
      if ('envMapIntensity' in x) x.envMapIntensity = level;
      // the plush sheen is the costliest part of the creatures' shading; old GPUs go without it
      const ph = x as THREE.MeshPhysicalMaterial;
      if (NO_WEBGL2 && ph.isMeshPhysicalMaterial && ph.sheen > 0) { ph.sheen = 0; ph.needsUpdate = true; }
    }
  });
}

const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 120);
// follow camera: fixed angle, glides after the keeper
const camTarget = new THREE.Vector3(0, 0.5, -0.4);
let camDist = 15;
const camElev = THREE.MathUtils.degToRad(40);
function placeCamera() {
  camera.position.set(camTarget.x, camTarget.y + Math.sin(camElev) * camDist, camTarget.z + Math.cos(camElev) * camDist);
  camera.lookAt(camTarget);
}
function frameCamera() {
  // a landscape window (Poki on a computer is 16:9) sees the meadow from a little further, and the sun's shadow
  // area grows with it, or the edges of the wider view would have no shadows
  const wide = window.innerHeight <= window.innerWidth;
  camDist = +(params.get('cam') ?? 0) || (wide ? 12.5 : 15); // ?cam=N: recordings
  const s = wide ? 8 : 6;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
  sun.shadow.camera.updateProjectionMatrix();
  placeCamera();
}

// lighting: sky/ground fill plus a warm sun with soft shadows
const hemi = new THREE.HemisphereLight(0xdff3ff, 0x9fc87e, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(3.5, 7, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -6;
sun.shadow.camera.right = 6;
sun.shadow.camera.top = 6;
sun.shadow.camera.bottom = -6;
sun.shadow.radius = 4;
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0xcfe6ff, 0.9);
rim.position.set(-4, 3, -5);
scene.add(rim);

const shadowTex = blobShadowTexture();
const clouds = buildSky(scene);
const round = (c: THREE.Vector3, r: number): Circle => ({ x: c.x, z: c.z, r });
const to = (x: number, z: number, v: THREE.Vector3, w = 0.42): [number, number, number, number, number] => [x, z, v.x, v.z, w];
const obstacles = buildGround(scene, shadowTex, {
  pond: round(POND_C, 2.6), glade: round(GLADE_C, GLADE_R + 0.6), snow: round(SNOW_C, SNOW_R + 0.6), sea: round(SEA_C, SEA_R + 0.6), cave: round(CAVE_C, CAVE_R + 0.6),
  open: { x: SEA_C.x + Math.cos(SEA_A) * (SEA_R + 5.5), z: SEA_C.z + Math.sin(SEA_A) * (SEA_R + 5.5), r: SEA_R + 6 },
  // the middle of the pen, out through both gates, round the camp and out to every area
  paths: [[-0.5, 0.2, 0.5, 0.2, 0.95], [0, 0.2, 0, 4.9, 0.4], [0, 0.2, 0, -8.1, 0.36], [0, -9.9, 0.2, -11.8, 0.36], [0, 4.9, -5.6, 4.3, 0.4], [0, 4.9, 2.2, 5.5, 0.36],
    to(-5.6, 4.3, HOUSE_DOOR, 0.34), to(-5.6, 4.3, SNOW_GAP), to(HOUSE_DOOR.x, HOUSE_DOOR.z, SEA_GAP, 0.32), to(2.2, 5.5, CAVE_GAP), to(2.2, 5.5, new THREE.Vector3(6.2, 0, 3.6)), to(6.2, 3.6, GAP)],
}, WEBGL1 ? makeRenderer({ antialias: false, alpha: false }) : null);
const ambient = new Ambient(scene);
const lamps = new LampLight(scene);
const rain = new RainPuff(scene);
const weather = new Rain(scene);
const DAY_HEMI = new THREE.Color(0xcfe8ff), DUSK_HEMI = new THREE.Color(0xffb8dc), NIGHT_HEMI = new THREE.Color(0x7f9cf0);
const DAY_SUN = new THREE.Color(0xfff0d0), DUSK_SUN = new THREE.Color(0xffb070), NIGHT_SUN = new THREE.Color(0x9fc0ff);
const DAY_RIM = new THREE.Color(0xfff2cc).multiplyScalar(0.3), DUSK_RIM = new THREE.Color(0xff9a5c).multiplyScalar(0.75), NIGHT_RIM = new THREE.Color(0x8fb4ff).multiplyScalar(0.7);
const DAY_AT = new THREE.Vector3(3.8, 7, 4), MOON_AT = new THREE.Vector3(-4, 7, 3);
/** soft light over the whole picture, under the counters: darker corners, a warm glow at dusk */
const veil = document.createElement('div');
veil.style.cssText = 'position:fixed;inset:0;pointer-events:none';
renderer.domElement.after(veil);
let veilNow = '';
const sfx = new Sfx();

const hint = document.getElementById('hint')!;
const binCache = new Map<string, Promise<Uint8Array>>();
// the loading bar (index.html): models asked for and arrived while the camp is being set up
const loadBar = document.getElementById('load');
let modelsAsked = 0, modelsIn = 0;
let shownLoad = 0; // the bar never goes back when more models are asked for later
const showLoad = () => {
  shownLoad = Math.max(shownLoad, 0.1 + 0.9 * (modelsIn / Math.max(1, modelsAsked)));
  loadBar?.style.setProperty('--p', String(shownLoad));
};
/** the camp is there: the bar fills up and fades */
function loadDone() {
  loadingFinished(); // Poki: the game is ready to play
  if (!loadBar) return;
  loadBar.style.setProperty('--p', '1');
  loadBar.classList.add('done');
  window.setTimeout(() => loadBar.remove(), 600);
}
/** old tablets: down to 3000 triangles a model where its texture allows, instead of 10-33 thousand (Adreno 308: triangles are the slow part,
 *  the number of pixels hardly matters, measured 28.12.2026). The simplifier is downloaded only there. */
async function fewerTriangles(geo: THREE.BufferGeometry) {
  const { MeshoptSimplifier: S } = await import('meshoptimizer/simplifier');
  await S.ready;
  const { position, normal, uv } = geo.attributes, n = position.count;
  const extra = new Float32Array(n * 5); // the shift of light and texture counts as an error too; the texture's seams stay whole (with 'Permissive' the fur tore)
  for (let i = 0; i < n; i++) extra.set([normal.getX(i), normal.getY(i), normal.getZ(i), uv.getX(i), uv.getY(i)], i * 5);
  const index = new Uint32Array(geo.index!.array), aim = Math.floor(Math.min(3000, index.length / 3 * 0.4)) * 3;
  const [out] = S.simplifyWithAttributes(index, position.array as Float32Array, 3, extra, 5, [0.05, 0.05, 0.05, 2, 2], null, aim, 0.012);
  geo.setIndex(new THREE.BufferAttribute(out, 1));
}
async function loadModel(name: string) {
  // models ship as base64 text so the page can be served from any static host; decoded once (creatures are then parsed once per species, see spawnCreature).
  // Binary .glb would not be smaller on the way: hosts brotli the text (keeper and camp props: 3.0 MB as text with
  // brotli, 3.4 MB as plain binary, 2.4 MB only if the host compresses binary too, measured 28.10.2026)
  if (!binCache.has(name)) {
    modelsAsked++;
    showLoad();
    binCache.set(name, fetch(`models/${name}.glb.txt`).then(async (r) => Uint8Array.from(atob((await r.text()).trim()), (c) => c.charCodeAt(0)))
      .catch((e) => { binCache.delete(name); throw e; }) // a failed download is not remembered: the next ask fetches again
      .finally(() => { modelsIn++; showLoad(); }));
  }
  const bin = await binCache.get(name)!;
  const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bin.slice().buffer, '');
  // packed meshes (tools/models/pack.mjs) come in short whole numbers; the game bakes and measures them, so back to plain ones
  g.scene.traverse((o) => {
    const geo = (o as THREE.Mesh).geometry;
    if (!geo) return;
    if (WEBGL1) {
      // the full material costs an old GPU several times more a pixel, and its normal map does nothing in mediump
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
      (o as THREE.Mesh).material = new THREE.MeshLambertMaterial({ map: m.map, color: m.color, side: m.side });
    }
    for (const [name, a] of Object.entries(geo.attributes)) {
      if (a.array instanceof Float32Array && !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
      const out = new THREE.Float32BufferAttribute(a.count * a.itemSize, a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out.setComponent(i, k, a.getComponent(i, k));
      geo.setAttribute(name, out);
    }
  });
  if (WEBGL1) {
    const geos: THREE.BufferGeometry[] = [];
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) geos.push((o as THREE.Mesh).geometry); });
    for (const geo of geos) await fewerTriangles(geo);
  }
  return g;
}
type Parsed = Awaited<ReturnType<typeof loadModel>>;
/** a creature model's mesh and textures, freed from every renderer that drew them */
function freeModel(g: Parsed) {
  const src = g.scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh;
  const sm = src.material as THREE.MeshStandardMaterial;
  src.geometry.dispose();
  for (const t of [sm.map, sm.normalMap, sm.roughnessMap]) t?.dispose();
}
/** one parse per species, shared by every living copy (parsing each copy took 56–77 ms and held its own textures:
 *  a full camp had 575–750 MB of them, measured 14.11.2026); freed with the last copy, so a long game does not keep
 *  every species it has ever seen */
const parsed = new Map<string, { p: Promise<Parsed>; n: number }>();
function release(name: string, e: { p: Promise<Parsed>; n: number }) {
  if (--e.n > 0) return;
  if (parsed.get(name) === e) parsed.delete(name);
  e.p.then(freeModel, () => {});
}
async function spawnCreature(name: string, height: number) {
  let e = parsed.get(name);
  if (!e) parsed.set(name, (e = { p: loadModel(name), n: 0 }));
  const entry = e;
  entry.n++;
  let c: Creature;
  try {
    c = new Creature(await entry.p, height, shadowTex, lidData[name] ?? []);
  } catch (err) {
    release(name, entry); // a failed download is not kept: the next ask fetches again
    throw err;
  }
  c.onDispose = () => release(name, entry);
  return c;
}
/** album portraits: the model drawn once in a small offscreen renderer of its own, three-quarter view */
let snap: { r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera } | null = null;
const portraits = new Map<string, Promise<string>>();
/** drawn once per model and colour: the request of the day asks again at every step of its task */
function portrait(model: string, tint: number | null) {
  const key = `${model}|${tint}`;
  if (!portraits.has(key)) portraits.set(key, drawPortrait(model, tint).catch((e) => { portraits.delete(key); throw e; }));
  return portraits.get(key)!;
}
async function drawPortrait(model: string, tint: number | null) {
  // a parse of its own: the portrait renderer is another context, and the model leaves it right after the picture
  const g = await loadModel(model);
  const c = new Creature(g, 1, shadowTex, lidData[model] ?? []);
  if (tint !== null) c.setTint(tint);
  if (!snap) {
    const r = makeRenderer({ antialias: !NO_WEBGL2, alpha: true, preserveDrawingBuffer: true });
    r.setSize(192, 192, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    const s = new THREE.Scene();
    s.add(new THREE.HemisphereLight(0xffffff, 0xd8c8a8, 1.6));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
    key.position.set(2, 3, 4);
    s.add(key);
    const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
    cam.position.set(0.9, 1.05, 2.6);
    cam.lookAt(0, 0.5, 0);
    snap = { r, scene: s, cam };
  }
  c.root.rotation.y = 0.35;
  c.update(0);
  snap.scene.add(c.root);
  const rimNow = look.uRim.value.clone(); // album pictures look the same whatever the hour
  look.uRim.value.copy(DAY_RIM);
  snap.r.render(snap.scene, snap.cam);
  look.uRim.value.copy(rimNow);
  snap.scene.remove(c.root);
  const url = snap.r.domElement.toDataURL('image/png');
  c.dispose();
  freeModel(g); // the picture is all that is kept: the model leaves the portrait renderer's memory
  return url;
}
let game: Game | null = null;

// the shelter starts empty: only the keeper; creatures arrive as patients over time
let keeper: Creature | null = null;
spawnCreature('opiekun', 1.4).then(async (c) => {
  c.root.position.set(0, 0, 2.4);
  c.lookAt(camera.position.x, camera.position.z);
  scene.add(c.root);
  keeper = c;
  // compile every shader up front (including the hidden rain cloud) so the first tap does not stall
  rain.group.visible = true;
  renderer.compile(scene, camera);
  rain.group.visible = false;
  // on Poki the language comes from the SDK: wait for it (it settles even when the SDK fails) before the cards and menus
  await platformReady();
  game = new Game({
    scene, camera, keeper: c, sfx, shadowTex, spawnCreature, portrait, loadProp: async (name) => (await loadModel(name)).scene,
  });
  game.onFirstPickup = () => hint.classList.add('hidden');
  if (game.restored) hint.classList.add('hidden');
  // playable now: the bar goes; the camp's props (cauldron, beds, house...) pop in over their simple stand-ins
  loadDone();
}).catch((err) => {
  loadDone(); // loading failed: the bar goes anyway (index.html shows the reason card)
  console.error(err);
});

// input: drag anywhere to walk the keeper (floating joystick); tap a creature to make it hop,
// tap the meadow to send the keeper there
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const joy = new Joystick(renderer.domElement);
/** where a tap sent the keeper: the way there through the pen gates, the bridge and the ways into the areas */
let walkTo: THREE.Vector3[] = [];
const sendKeeper = (to: THREE.Vector3) => {
  // asked again for the same place (a test bot does it every step): keep the way already worked out, or a keeper
  // standing in a pen gate would be sent out and back in by turns
  const last = walkTo[walkTo.length - 1];
  if (last && Math.hypot(last.x - to.x, last.z - to.z) < 0.05) return;
  walkTo = keeper && game ? game.route(keeper.root.position.clone(), to) : [to];
};
const MUSIC_DAY = ['music/oboz1.mp3', 'music/oboz2.mp3'], MUSIC_NIGHT = ['music/noc1.mp3', 'music/noc2.mp3'];
// Sound may only start on a real user gesture: on touch screens Chrome counts the finger lifting (pointerup, click,
// touchend), not pointerdown, so the music used to stay silent until the mute button was tapped. Any gesture anywhere
// on the page counts, the story cards too (they keep taps away from the game). Both calls do nothing once done.
const startSound = () => { sfx.unlock(); sfx.music(MUSIC_DAY, MUSIC_NIGHT); firstInput(); };
for (const ev of ['pointerdown', 'pointerup', 'click', 'touchend', 'keydown']) document.addEventListener(ev, startSound, { capture: true, passive: true });

// sound on/off, remembered between visits
const muteBtn = document.createElement('button');
muteBtn.id = 'mute';
const speakerSvg = (on: boolean) =>
  `<svg viewBox="0 0 48 48" width="30" height="30"><path d="M8 18h8l10-8v28l-10-8H8z" fill="#5b7f73"/>` +
  (on
    ? `<path d="M32 17c3 2 3 12 0 14M36 13c6 4 6 18 0 22" stroke="#5b7f73" stroke-width="3.5" fill="none" stroke-linecap="round"/>`
    : `<path d="M32 18l10 12M42 18L32 30" stroke="#e86a5a" stroke-width="4" stroke-linecap="round"/>`) +
  `</svg>`;
const muteCss = document.createElement('style');
muteCss.textContent = `#mute { position: fixed; right: calc(14px + env(safe-area-inset-right)); top: calc(14px + env(safe-area-inset-top)); width: 48px; height: 48px;
  border: 0; border-radius: 50%; background: rgba(255,255,255,.85); box-shadow: 0 3px 10px rgba(40,70,60,.2); display: grid; place-items: center; padding: 0; }`;
document.head.appendChild(muteCss);
// low landscape windows (Poki on a computer goes down to 640×360): the corner buttons and counters shrink, the album
// and the wardrobe show more cards in a row (ids win over the modules' own class rules, added later)
const shortCss = document.createElement('style');
shortCss.textContent = `@media (orientation: landscape) and (max-height: 500px) {
  #coins, #hearts, #daily, #mute, #albumBtn, #boostBtn { zoom: .72; }
  body #album .book { max-width: 680px; }
  body #album .cards { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  body #wardrobe .book { max-width: 640px; }
  body #wardrobe .row { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}`;
document.head.appendChild(shortCss);
muteBtn.innerHTML = speakerSvg(!sfx.muted);
muteBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
muteBtn.addEventListener('click', () => {
  sfx.unlock();
  sfx.setMuted(!sfx.muted);
  muteBtn.innerHTML = speakerSvg(!sfx.muted);
});
document.body.appendChild(muteBtn);
joy.onStart = () => {
  walkTo = [];
  hint.classList.add('hidden');
};
joy.onTap = (cx, cy) => {
  if (!keeper) return;
  ndc.set((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const all = [keeper, ...(game?.tappables() ?? [])];
  const hits = ray.intersectObjects(all.map((c) => c.root), true);
  const hitRoot = hits.length ? all.find((c) => { let o: THREE.Object3D | null = hits[0].object; while (o) { if (o === c.root) return true; o = o.parent; } return false; }) : undefined;
  if (hitRoot) {
    hitRoot.hop();
    sfx.boing();
    hint.classList.add('hidden');
  } else {
    const p = new THREE.Vector3();
    if (ray.ray.intersectPlane(groundPlane, p)) sendKeeper(game ? game.tapTarget(ray, p) : p);
  }
};

// debug hook for automated checks
(window as unknown as { __keeper: () => number[] | null }).__keeper = () => (keeper ? [keeper.root.position.x, keeper.root.position.z] : null);
(window as unknown as { __game: () => unknown }).__game = () =>
  game && { coins: game.coins, carry: game.carry.length, patients: game.patients.map((p) => [p.state, +p.c.root.position.x.toFixed(2), +p.c.root.position.z.toFixed(2)]), tray: game.stations.map((c) => c.kind + c.tray.length), residents: game.residents.map((r) => [r.name, r.state, r.need, r.hearts, +r.c.root.position.x.toFixed(2), +r.c.root.position.z.toFixed(2), +r.bed.pos.x.toFixed(2), +r.bed.pos.z.toFixed(2)]), carryKinds: game.carry.map((v) => v.userData.kind), adopters: game.adopters.map((a) => [a.state, a.r.name, +a.c.root.position.x.toFixed(2), +a.c.root.position.z.toFixed(2)]), hearts: game.hearts, workers: game.workers.map((w) => [w.zone, w.state, +w.c.root.position.x.toFixed(2), +w.c.root.position.z.toFixed(2)]) };
// __walk goes straight to a point (test bots work out their own ways); __go walks there the way a tap does
(window as unknown as { __walk: (x: number, z: number) => void }).__walk = (x, z) => { walkTo = [new THREE.Vector3(x, 0, z)]; };
(window as unknown as { __go: (x: number, z: number) => void }).__go = (x, z) => sendKeeper(new THREE.Vector3(x, 0, z));
(window as unknown as { __strays: () => string[] }).__strays = () => game?.strays() ?? [];
(window as unknown as { __items: () => unknown[] }).__items = () => game?.items() ?? [];
(window as unknown as { __spots: () => unknown }).__spots = () => game?.spotsInfo();
(window as unknown as { __calls: () => number }).__calls = () => renderer.info.render.calls;
(window as unknown as { __hearts: (n: number) => void }).__hearts = (n) => game?.addHearts(n);
(window as unknown as { __coins: (n: number) => void }).__coins = (n) => game?.addCoins(n);

const SPEED = 2.6;
const KEEPER_R = 0.32;
const WORLD_R = 11;
const move = new THREE.Vector3();
function moveKeeper(dt: number) {
  if (!keeper) return;
  const k = keeper.root.position;
  move.set(0, 0, 0);
  if (joy.active) move.set(joy.x, 0, joy.y); // camera looks straight down -z, so screen axes map to x / z
  else if (walkTo.length) {
    // waypoints are passed through (also when slipping past one round an obstacle), the last one is walked up to;
    // a gate or bridge point is skipped that way only if the straight way on stays on its side of the fence or the
    // brook (from inside the pen the keeper is nearer the cauldron than the front gate is, and went west into the fence)
    const sameSide = (a: THREE.Vector3, b: THREE.Vector3) => {
      if (!game) return true;
      const za = game.zone(a), n = Math.ceil(Math.hypot(b.x - k.x, b.z - k.z) / 0.25), p = new THREE.Vector3();
      for (let i = 0; i <= n; i++) if (game.zone(p.lerpVectors(k, b, i / n)) !== za) return false;
      return true;
    };
    while (walkTo.length > 1) {
      const [a, b] = walkTo;
      const past = Math.hypot(k.x - b.x, k.z - b.z) < Math.hypot(a.x - b.x, a.z - b.z) && sameSide(a, b);
      if (Math.hypot(k.x - a.x, k.z - a.z) < 0.5 || past) walkTo.shift();
      else break;
    }
    move.set(walkTo[0].x - k.x, 0, walkTo[0].z - k.z);
    const d = move.length();
    if (d < 0.08) walkTo = [];
    else move.multiplyScalar((walkTo.length > 1 ? 1 : Math.min(1, d / 0.4)) / d);
  }
  const amount = Math.min(1, move.length());
  keeper.walk += (amount - keeper.walk) * Math.min(1, dt * 10);
  if (amount < 0.02) return;
  const sp = SPEED * (game?.speed ?? 1);
  k.x += move.x * sp * dt;
  k.z += move.z * sp * dt;
  keeper.lookAt(k.x + move.x, k.z + move.z);
  // collisions: bushes and props are circles, the fence is an arc, the meadow has an edge
  const push = (cx: number, cz: number, r: number) => {
    const dx = k.x - cx, dz = k.z - cz, d = Math.hypot(dx, dz), min = r + KEEPER_R;
    if (d < min && d > 1e-4) { k.x = cx + (dx / d) * min; k.z = cz + (dz / d) * min; }
  };
  for (const [x, z, r] of obstacles.circles) push(x, z, r);
  if (game) for (const [x, z, r] of game.circles()) push(x, z, r);
  const fr = Math.hypot(k.x, k.z), fa = Math.atan2(k.x, -k.z);
  const af = Math.abs(fa);
  if (af > obstacles.fence.inner - 0.03 && af < obstacles.fence.halfAngle + 0.03 && Math.abs(fr - obstacles.fence.radius) < KEEPER_R + 0.08) {
    const side = fr < obstacles.fence.radius ? -1 : 1;
    const nr = obstacles.fence.radius + side * (KEEPER_R + 0.08);
    k.x *= nr / fr; k.z *= nr / fr;
  }
  // the meadow edge, the brook and (once the bridge is up) the pond area
  if (game) game.bound(k);
  else {
    const wr = Math.hypot(k.x, k.z);
    if (wr > WORLD_R) { k.x *= WORLD_R / wr; k.z *= WORLD_R / wr; }
  }
}

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  frameCamera();
}
window.addEventListener('resize', resize);
resize();

// Saving mode for slow phones: 4 s in a row under 40 fps drops one quality level (the extras first, then sharpness, then
// simpler shadows, then none) and remembers it for the next visit. After 30 s at a full 55 fps it goes back up a level,
// but never to one that was too slow in this visit, so it can't flicker. Phones with few cores start a step lower.
// ?fps shows a counter, ?quality=N forces a level.
const QUALITY_KEY = 'fable-shelter-quality';
/** pixel ratio at each level; the last two are for old tablets, still slow without shadows. Not lower: on the Adreno 308
 *  0.5 was as slow as 1, only blurry (62 and 57 ms a frame) */
const LEVELS = [2, 2, 1.5, 1.25, 1, 1, 0.85, 0.7];
const LITE_Q = 1; // from here the lighter look: no wind, glints, cloud shadows, motes or lamp light (look.ts, ambient.ts)
const PLAIN_Q = 4; // simpler shadow edges from here
const MAX_Q = 5; // shadows off from here
const TOP_Q = LEVELS.length - 1;
// ?quality=N fixes the level for this visit (measurements, screenshots): no automatic drops
const QUALITY_LOCKED = params.has('quality');
let quality = 0;
function setQuality(q: number) {
  quality = Math.min(TOP_Q, Math.max(0, q));
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, +(params.get('ratio') ?? LEVELS[quality])));
  const type = quality >= PLAIN_Q ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  if (renderer.shadowMap.type !== type) {
    renderer.shadowMap.type = type;
    // shaders already compiled keep the old kind of shadow until asked
    scene.traverse((o) => { for (const m of [(o as THREE.Mesh).material ?? []].flat()) m.needsUpdate = true; });
  }
  // the light too, not only the renderer: otherwise the last shadows drawn stay on the ground
  renderer.shadowMap.enabled = sun.castShadow = quality < MAX_Q;
  const lite = quality >= LITE_Q || WEBGL1;
  setLite(lite);
  ambient.visible = lamps.visible = !lite;
  veil.style.display = quality >= MAX_Q ? 'none' : ''; // blending the whole screen costs slow tablets, whatever the sharpness
  resize();
  try { localStorage.setItem(QUALITY_KEY, String(quality)); } catch { /* ignore */ }
}
{
  let saved = 0;
  try { saved = +(localStorage.getItem(QUALITY_KEY) ?? 0) || 0; } catch { /* ignore */ }
  const forced = params.get('quality');
  const few = (navigator.hardwareConcurrency || 8) <= 4;
  if (forced !== null) setQuality(+forced);
  else if (WEBGL1) setQuality(MAX_Q); // no shadows: old GPUs are slow, and shadows are a suspect for the black scene
  else if (saved || few) setQuality(saved || 1);
}
const fpsBox = params.has('fps') ? document.body.appendChild(document.createElement('div')) : null;
if (fpsBox) fpsBox.style.cssText = 'position:fixed;left:8px;bottom:calc(8px + env(safe-area-inset-bottom));font:12px system-ui;color:#234;background:rgba(255,255,255,.7);padding:2px 6px;border-radius:6px;pointer-events:none';
let slowSpans = 0, fastSpans = 0, tooSlow = -1; // tooSlow: the best level that failed in this visit
let fpsFrames = 0, fpsFrom = performance.now(), fpsWarm = performance.now() + 4000; // models are still loading at first
function watchFps() {
  fpsFrames++;
  const now = performance.now(), span = now - fpsFrom;
  if (span < 2000) return;
  const fps = (fpsFrames * 1000) / span;
  fpsFrames = 0;
  fpsFrom = now;
  if (fpsBox) fpsBox.textContent = `${fps.toFixed(0)} fps · jakość ${quality}`;
  // a longer window means the tab was hidden or the phone paused: not a real measurement
  if (QUALITY_LOCKED || now < fpsWarm || span > 3000) return;
  slowSpans = fps < 40 ? slowSpans + 1 : 0;
  fastSpans = fps >= 55 ? fastSpans + 1 : 0;
  if (slowSpans >= 2 && quality < TOP_Q) { tooSlow = quality; slowSpans = 0; setQuality(quality + 1); }
  else if (fastSpans >= 15 && quality - 1 > tooSlow && quality > (WEBGL1 ? MAX_Q : 0)) { fastSpans = 0; setQuality(quality - 1); }
}
(window as unknown as { __quality: () => number }).__quality = () => quality;
(window as unknown as { __audio: () => string }).__audio = () => (sfx as unknown as { ctx: AudioContext | null }).ctx?.state ?? 'none'; // tests: is the sound running

// ?glinfo: what the GPU offers and what went wrong, for devices we cannot debug from here (photo of the screen)
if (params.has('glinfo') || params.has('gltest')) { // gltest alone shows the overlay too
  const errs: string[] = [];
  for (const k of ['error', 'warn'] as const) {
    const orig = console[k].bind(console);
    console[k] = (...a: unknown[]) => { errs.push(a.map(String).join(' ').slice(0, 160)); orig(...a); };
  }
  const box = document.body.appendChild(document.createElement('div'));
  box.style.cssText = 'position:fixed;left:8px;right:8px;top:120px;max-height:60%;overflow:auto;font:11px monospace;color:#123;background:rgba(255,255,255,.85);padding:6px;border-radius:8px;z-index:50;pointer-events:none;white-space:pre-wrap';
  const gl = renderer.getContext();
  const ext = ['OES_texture_float', 'OES_texture_half_float', 'OES_texture_half_float_linear', 'EXT_color_buffer_half_float', 'WEBGL_color_buffer_float', 'WEBGL_depth_texture', 'OES_standard_derivatives', 'EXT_shader_texture_lod', 'ANGLE_instanced_arrays', 'OES_element_index_uint'];
  const fixed = [
    `WebGL2 ${renderer.capabilities.isWebGL2} precision ${renderer.capabilities.precision} env ${ENV}`,
    `GPU ${(() => { const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?'; })()}`,
    `fragUniforms ${gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)} vertUniforms ${gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS)} varyings ${gl.getParameter(gl.MAX_VARYING_VECTORS)} textures ${gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)}`,
    'ext: ' + ext.map((e) => (gl.getExtension(e) ? '+' : '-') + e.replace(/^(OES|EXT|WEBGL|ANGLE)_/, '')).join(' '),
  ].join('\n');
  // ?gltest=clear,nosky,nofog,notone,basic: switch one suspect off at a time on a device with a black scene.
  // clear: pink background (pink = nothing drawn there, black = drawn but black); nosky: hide the sky dome;
  // nofog: no fog; notone: no tone mapping; basic: every lit material replaced by an unlit one of the same colour/texture
  const T = (params.get('gltest') ?? '').split(',');
  if (T.includes('clear')) renderer.setClearColor(0xff40c0, 1);
  if (T.includes('nofog')) { const f = scene.fog as THREE.Fog; f.near = 1e4; f.far = 1e5; } // kept (the sky tint uses it), just never reached
  if (T.includes('notone')) renderer.toneMapping = THREE.NoToneMapping;
  // the lights one by one (basic,notone,nofog showed the scene on the Adreno 308 tablet: lit materials come out black)
  if (T.includes('nosun')) sun.visible = false;
  if (T.includes('norim')) rim.visible = false;
  if (T.includes('nohemi')) hemi.visible = false;
  if (T.includes('amb')) scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const swap = () => scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.material || Array.isArray(m.material)) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (T.includes('nosky') && (mat as unknown as THREE.ShaderMaterial).isShaderMaterial && mat.side === THREE.BackSide) m.visible = false;
    if (T.includes('basic') && (mat.isMeshStandardMaterial || (mat as unknown as THREE.MeshLambertMaterial).isMeshLambertMaterial)) {
      m.material = new THREE.MeshBasicMaterial({ color: mat.color, map: mat.map, transparent: mat.transparent, opacity: mat.opacity, side: mat.side, vertexColors: mat.vertexColors });
    }
  });
  swap();
  setInterval(swap, 1000);
  setInterval(() => {
    box.textContent = `${fixed}\ngltest ${T.join(',') || '-'}\nquality ${(window as unknown as { __quality: () => number }).__quality?.()} shadows ${renderer.shadowMap.enabled} calls ${renderer.info.render.calls} programs ${renderer.info.programs?.length}\nerrors (${errs.length}):\n${errs.slice(0, 6).join('\n')}`;
  }, 1000);
}
// ?dtmax= lets slow test browsers run game time at a normal pace
const DT_MAX = +(params.get('dtmax') ?? 0.05);
// balance tests: ?speed=N runs N fixed game steps per frame, ?norender draws only every 30th frame,
// and window.__tick (if a test sets it) is called before each step, e.g. to steer the keeper
const STEPS = Math.max(1, Math.floor(+(params.get('speed') ?? 1)));
const NORENDER = params.has('norender');
(window as unknown as { __G: () => Game | null }).__G = () => game;
(window as unknown as { __renderer: THREE.WebGLRenderer }).__renderer = renderer; // for profiling (tools/tests/perf.mjs)
const lx = new THREE.Vector3(), ly = new THREE.Vector3(), lz = new THREE.Vector3();
/** The sun crosses the sky and hangs low at dusk. It follows the camera in whole steps of the shadow map's pixels,
 *  or the edges of the shadows would crawl whenever the keeper walks. */
function placeSun(L: number, D: number) {
  lz.copy(MOON_AT).lerp(DAY_AT, L);
  lz.y -= 2.6 * D;
  sun.target.position.set(camTarget.x, 0, camTarget.z);
  const step = (sun.shadow.camera.right * 2) / sun.shadow.mapSize.x, off = lz.clone();
  lz.normalize();
  lx.set(0, 1, 0).cross(lz).normalize();
  ly.copy(lz).cross(lx);
  for (const axis of [lx, ly]) {
    const at = sun.target.position.dot(axis);
    sun.target.position.addScaledVector(axis, Math.round(at / step) * step - at);
  }
  sun.position.copy(sun.target.position).add(off);
}
let frame = 0;
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const real = Math.min(clock.getDelta(), DT_MAX);
  const dt = STEPS > 1 ? 1 / 30 : real;
  for (let s = 0; s < STEPS; s++) {
    (window as unknown as { __tick?: (dt: number) => void }).__tick?.(dt);
    clouds.rotation.y += dt * 0.006;
    keeper?.update(dt);
    rain.update(dt, 1.1);
    moveKeeper(dt);
    game?.update(dt);
  }
  if (keeper) {
    const k = game?.focus ?? keeper.root.position; // the first adoption takes the camera for a moment
    const f = Math.min(1, dt * (game?.focus ? 2 : 4));
    camTarget.x += (k.x - camTarget.x) * f;
    camTarget.z += (k.z - 1.2 - camTarget.z) * f;
    placeCamera();
  }
  // time of day and weather (see Game.daylight / Game.rain): dimmer, bluer light at night, greyer in the rain
  const L = game?.daylight ?? 1, W = game?.rain ?? 0;
  const D = 4 * L * (1 - L) * (1 - W); // dusk and dawn: 1 halfway between day and night
  hemi.intensity = (0.85 + 0.15 * L + 0.2 * D) * (1 - 0.2 * W);
  hemi.color.copy(NIGHT_HEMI).lerp(DAY_HEMI, L).lerp(DUSK_HEMI, D * 0.6);
  sun.intensity = (0.9 + 1.8 * L + 1.3 * D) * (1 - 0.5 * W);
  sun.color.copy(NIGHT_SUN).lerp(DAY_SUN, L).lerp(DUSK_SUN, D * 0.85);
  rim.intensity = 0.5 + 0.4 * L;
  placeSun(L, D);
  look.uRim.value.copy(NIGHT_RIM).lerp(DAY_RIM, L).lerp(DUSK_RIM, D);
  look.uGlint.value.copy(sun.color).multiplyScalar((0.55 + 0.45 * L) * (1 - 0.8 * W));
  updateLook(dt, 1 - L, W, keeper?.root.position ?? null);
  const snowy = 1 - THREE.MathUtils.smoothstep(Math.hypot(camTarget.x - SNOW_C.x, camTarget.z - SNOW_C.z), SNOW_R, SNOW_R + 3);
  ambient.update(dt, camTarget, keeper?.root.position ?? null, 1 - L, W, snowy, renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
  if (game) lamps.update(dt, look.uTime.value, camTarget, 1 - L, game.lamps);
  const v = `radial-gradient(ellipse at 50% 45%, transparent 52%, rgba(${Math.round(8 + 22 * L)},${Math.round(12 + 48 * L)},48,${(0.16 + 0.24 * (1 - L)).toFixed(2)}) 115%), linear-gradient(200deg, rgba(255,150,90,${(0.24 * D).toFixed(2)}), transparent 65%)`;
  if (v !== veilNow) veil.style.background = veilNow = v;
  setEnvironment(0.45 * (0.3 + 0.7 * L) * (1 - 0.3 * W), dt); // shiny things reflect a darker sky too
  tintSky(clouds, scene.fog as THREE.Fog, L, W);
  weather.update(dt, W, camTarget.x, camTarget.z);
  sfx.setMusicMix(1 - L); // the lullaby comes in at dusk
  if (!NORENDER || frame++ % 30 === 0) renderer.render(scene, camera);
  watchFps();
});
