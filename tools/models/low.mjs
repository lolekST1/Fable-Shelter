// Light copies of the models for old tablets without WebGL 2: public/models/low/<name>.glb.txt (loadModel in src/main.ts).
//   node models/low.mjs [name ...]      (all models when no name; TRIS=2500, BLENDER=path to blender.exe)
// Run it again for a model that changed (after slim.mjs and pack.mjs). Blender bakes the full model's colours on the light one (low.py).
import fs from 'fs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const models = new URL('../../public/models/', import.meta.url), work = new URL('../work/low/', import.meta.url);
fs.mkdirSync(new URL('low/', models), { recursive: true });
fs.mkdirSync(work, { recursive: true });
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const names = process.argv.length > 2 ? process.argv.slice(2) : fs.readdirSync(models).filter((f) => f.endsWith('.glb.txt')).map((f) => f.slice(0, -8));

for (const name of names) {
  const doc = await io.readBinary(Buffer.from(fs.readFileSync(new URL(`${name}.glb.txt`, models), 'utf8'), 'base64'));
  for (const e of doc.getRoot().listExtensionsUsed()) if (/meshopt|quantization/.test(e.extensionName)) e.dispose(); // Blender reads only plain meshes
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) for (const key of p.listSemantics()) {
    const a = p.getAttribute(key), size = a.getElementSize(), out = new Float32Array(a.getCount() * size);
    for (let i = 0; i < a.getCount(); i++) out.set(a.getElement(i, []), i * size);
    a.setArray(out).setNormalized(false);
  }
  fs.writeFileSync(new URL(`${name}.in.glb`, work), await io.writeBinary(doc));
}
const log = execFileSync(process.env.BLENDER ?? 'D:/dev/tools/blender/blender.exe',
  ['-b', '--factory-startup', '--python-exit-code', '1', '--python', fileURLToPath(new URL('low.py', import.meta.url)), '--', fileURLToPath(work), process.env.TRIS ?? '2500', ...names],
  { encoding: 'utf8', maxBuffer: 1 << 28 });
console.log(log.split('\n').filter((l) => l.startsWith('LOW')).join('\n'));
for (const name of names) {
  const doc = await io.readBinary(fs.readFileSync(new URL(`${name}.out.glb`, work)));
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  fs.writeFileSync(new URL(`low/${name}.glb.txt`, models), Buffer.from(await io.writeBinary(doc)).toString('base64'));
}
