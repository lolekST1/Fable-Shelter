// Pack game models for download, in place: public/models/<name>.glb.txt.
//   node models/pack.mjs smok prop_ul ...      (no names: every model that is not packed yet)
// - the roughness texture goes where it is nearly even (plush): it was a third of the graphics memory and often the
//   biggest picture in the file. Its average is written into the material. Models with shiny parts (spread over SHINY:
//   a helmet, crystals, wet stone) keep it.
// - the black gaps between the painted parts of a texture take the colour of the nearest part. From a distance they
//   showed through at the seams as dark dots (seal, snowman, penguin, reindeer).
// - the mesh is compressed with meshopt (positions 14 bits); loadModel in src/main.ts unpacks it.
// Run it last, after optimize.sh, lighter.sh and upright.mjs (gltf-transform reads packed files too).
import fs from 'fs';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const DIR = new URL('../../public/models/', import.meta.url);
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const names = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(DIR).filter((f) => f.endsWith('.glb.txt')).map((f) => f.replace('.glb.txt', ''));
/** which texels the triangles use, by filling each one in texture space */
function mark(used, prim, size) {
  const uv = prim.getAttribute('TEXCOORD_0').getArray(), idx = prim.getIndices().getArray();
  for (let t = 0; t < idx.length; t += 3) {
    const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [uv[idx[t + k] * 2] * size - 0.5, uv[idx[t + k] * 2 + 1] * size - 0.5]);
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (!area) continue;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(size - 1, Math.ceil(Math.max(ay, by, cy))); y++) for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx))); x++) {
      const w0 = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, w1 = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
      if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) used[y * size + x] = 1;
    }
  }
}
/** every unused texel takes the colour of the nearest used one (spreading out ring by ring) */
async function bleed(texture, prims) {
  const { data, info } = await sharp(Buffer.from(texture.getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const N = info.width, used = new Uint8Array(N * N);
  for (const p of prims) mark(used, p, N);
  let front = [];
  for (let i = 0; i < N * N; i++) if (used[i]) front.push(i);
  while (front.length) {
    const next = [];
    for (const i of front) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = (i % N) + dx, y = Math.floor(i / N) + dy, j = y * N + x;
      if (x < 0 || y < 0 || x >= N || y >= N || used[j]) continue;
      used[j] = 1;
      data.copyWithin(j * 3, i * 3, i * 3 + 3);
      next.push(j);
    }
    front = next;
  }
  texture.setImage(await sharp(data, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: 84 }).toBuffer()).setMimeType('image/webp');
}

const SHINY = 0.2;
let before = 0, after = 0;
for (const name of names) {
  const file = new URL(`${name}.glb.txt`, DIR);
  const src = Buffer.from(fs.readFileSync(file, 'utf8'), 'base64');
  const doc = await io.readBinary(src);
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) { console.log(`${name}: already packed`); continue; }
  const prims = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives());
  for (const m of doc.getRoot().listMaterials()) {
    for (const t of [m.getBaseColorTexture(), m.getNormalTexture()]) if (t) await bleed(t, prims.filter((p) => p.getMaterial() === m));
    const t = m.getMetallicRoughnessTexture();
    if (!t) continue;
    const { channels } = await sharp(Buffer.from(t.getImage())).stats();
    if (channels[1].stdev / 255 > SHINY) { console.log(`${name}: keeps its roughness texture`); continue; }
    m.setRoughnessFactor(m.getRoughnessFactor() * channels[1].mean / 255).setMetallicFactor(m.getMetallicFactor() * channels[2].mean / 255).setMetallicRoughnessTexture(null);
    console.log(`${name}: roughness ${m.getRoughnessFactor().toFixed(2)} (spread ${(channels[1].stdev / 255).toFixed(2)}), metal ${m.getMetallicFactor().toFixed(2)} (spread ${(channels[2].stdev / 255).toFixed(2)})`);
  }
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const out = Buffer.from(await io.writeBinary(doc));
  fs.writeFileSync(file, out.toString('base64'));
  before += src.length; after += out.length;
}
console.log(`${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB`);
