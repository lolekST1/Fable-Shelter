// Fewer triangles without dark speckles, for models that lighter.sh tears at the texture seams.
//   node models/slim.mjs 14000 kret zuczek ...      (triangles to aim for, then names; ERROR=0.006, UV=1)
// The simplifier counts the texture's shift as an error too, not only the shape's. Run models/pack.mjs afterwards: it
// also fills the black gaps in the texture, which show through at the seams.
// In place on public/models/<name>.glb.txt; the file before is kept in work/lighter/<name>.orig.glb and the result in
// <name>.glb, so models/speckles.mjs can compare them.
import fs from 'fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const [target, ...names] = process.argv.slice(2);
const ERROR = +(process.env.ERROR ?? 0.006), UV = +(process.env.UV ?? 1);
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

for (const name of names) {
  const file = new URL(`../../public/models/${name}.glb.txt`, import.meta.url);
  const src = Buffer.from(fs.readFileSync(file, 'utf8'), 'base64');
  const doc = await io.readBinary(src);
  await doc.transform(weld());
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const pos = prim.getAttribute('POSITION').getArray(), nor = prim.getAttribute('NORMAL').getArray(), uv = prim.getAttribute('TEXCOORD_0').getArray(), n = pos.length / 3;
  const attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]], i * 5);
  const idx = new Uint32Array(prim.getIndices().getArray());
  const [out, err] = MeshoptSimplifier.simplifyWithAttributes(idx, new Float32Array(pos), 3, attr, 5, [0.1, 0.1, 0.1, UV, UV], null, target * 3, ERROR);
  prim.getIndices().setArray(out);
  prim.setAttribute('TANGENT', null); // three.js works them out from the texture
  await doc.transform(weld(), prune());
  const res = Buffer.from(await io.writeBinary(doc)), dir = new URL('../work/lighter/', import.meta.url);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(new URL(`${name}.orig.glb`, dir), src);
  fs.writeFileSync(new URL(`${name}.glb`, dir), res);
  fs.writeFileSync(file, res.toString('base64'));
  console.log(`${name}: ${idx.length / 3} -> ${out.length / 3} triangles, error ${err.toFixed(4)}`);
}
