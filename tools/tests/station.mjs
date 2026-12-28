// Opiekun wysłany dotknięciem sprzed stacji za nią (i z powrotem) ma ją obejść. Kiedyś stawał we wgłębieniu między
// stacją a stolikiem z lekarstwami. Pełny obóz, każda stacja, kilka linii marszu; zrzut out/station.png. Ok. minuty.
import { chromium } from 'playwright';
const BASE = process.env.GAME_URL ?? 'http://localhost:4173/';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
await p.addInitScript(() => localStorage.setItem('fable-shelter-save-v3', JSON.stringify({ ver: 2, coins: 0, bought: 99, hearts: 200, residents: [], album: { smok: 1 } })));
await p.goto(BASE + '?nostory&speed=8&norender');
await p.waitForFunction(() => window.__G?.()?.stations?.length > 5 && window.__keeper?.(), null, { timeout: 60000 });
const out = await p.evaluate(async () => {
  const g = window.__G(), k = g.d.keeper.root.position, res = [];
  g.spawning = true; // no new patients in the way
  const frame = () => new Promise(requestAnimationFrame);
  const free = (x, z) => {
    if (g.circles().some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + 0.4)) return false;
    const v = k.clone().set(x, 0, z); g.lastK.copy(v); g.bound(v);
    return Math.hypot(v.x - x, v.z - z) < 0.01;
  };
  for (const s of g.stations) for (const dir of [1, -1]) for (const dx of [0.3, 0.5, 0.58, 0.69, 0.8]) for (const sx of [-1.8, -0.2, 1.8]) {
    const from = [s.pos.x + dx + sx, s.pos.z - dir * 1.2], to = [s.pos.x + dx, s.pos.z + dir * 2];
    if (!free(...to) || !free(...from) || g.zone(k.clone().set(...[from[0], 0, from[1]])) !== g.zone(k.clone().set(to[0], 0, to[1]))) { k.copy(g.lastK); continue; }
    k.set(from[0], 0, from[1]); g.lastK.copy(k);
    window.__walk(...from); // forget the way of the last try, or __go to the same place would keep it
    window.__go(...to);
    let n = 0;
    // 0.7: a target can lie in a bush or on the fence, then the keeper stops beside it (stuck, it was 1.4 or more away)
    while (n++ < 60 && Math.hypot(k.x - to[0], k.z - to[1]) > 0.7) await frame();
    res.push({ kind: s.kind, dir, dx, sx, ok: n < 60, at: [k.x - s.pos.x, k.z - s.pos.z].map((v) => +v.toFixed(2)) });
  }
  return res;
});
await p.screenshot({ path: 'out/station.png', timeout: 150000 }).catch(() => {});
await b.close();
const kinds = [...new Set(out.map((r) => r.kind))];
for (const kind of kinds) {
  const all = out.filter((r) => r.kind === kind), bad = all.filter((r) => !r.ok);
  console.log(`${bad.length ? 'FAIL' : 'OK  '} ${kind}: ${all.length - bad.length}/${all.length}${bad.map((r) => ` [dir ${r.dir}, dx ${r.dx}, sx ${r.sx}, stoi ${r.at}]`).join('')}`);
}
const fail = out.length < 20 || out.some((r) => !r.ok);
console.log(fail ? 'FAILED' : `all OK (${out.length} dróg, ${kinds.length} stacji)`);
process.exit(fail ? 1 : 0);
