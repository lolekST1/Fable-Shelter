// A quick look at the whole world: every place by day, dusk and night, on the real graphics card when there is one.
//   node tests/gallery.mjs                 all views (about 20 s) -> out/gal_<place>_<time>.png, side by side in out/gal_<time>.png
//   ONLY=staw,snieg TIME=noc node tests/gallery.mjs
//   Q=quality=1 node tests/gallery.mjs     another quality level (0 by default); GPU=0 uses the software renderer
// The keeper is put in place at once instead of walking, and the clock is set, so views can be compared before and after.
// Prints errors from the page, frames per second and triangles.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.GAME_URL ?? 'http://localhost:4173/';
const PLACES = { zagroda: [0, 3], oboz: [-3.5, 5.6], dom: [-7, 1.2], staw: [1.8, -11.4], polana: [15, 1.5], snieg: [-12.5, 6], zatoczka: [-13, -5.5], jaskinia: [2.8, 14.5] };
const TIMES = { dzien: 0.05, zmierzch: 0.655, noc: 0.8 };
const pick = (all, want) => Object.entries(all).filter(([k]) => !want || want.split(',').includes(k));
fs.mkdirSync('out', { recursive: true });
const args = process.env.GPU === '0' ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu'];
const b = await chromium.launch({ channel: undefined, executablePath: process.env.CHROME_PATH, args: [...args, '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const errors = new Set();
p.on('pageerror', (e) => errors.add(e.message));
p.on('console', (m) => { if (m.type() === 'error') errors.add(m.text().slice(0, 900)); });
await p.addInitScript(() => localStorage.setItem('fable-shelter-save-v3', JSON.stringify({ ver: 2, coins: 500, bought: 99, hearts: 200, residents: [{ name: 'chmurnik', hearts: 1 }, { name: 'smok', hearts: 2 }, { name: 'yeti', hearts: 1 }, { name: 'syrenka', hearts: 1 }], album: { smok: 1 } })));
await p.goto(BASE + '?nostory&dtmax=0.2&' + (process.env.Q ?? 'quality=0'));
await p.waitForFunction(() => window.__G?.()?.stations?.length, null, { timeout: 60000 }).catch(() => errors.add('the game did not start in 60 s'));
await p.waitForTimeout(4000);
for (const [time, at] of pick(TIMES, process.env.TIME)) {
  const shots = [];
  for (const [name, [x, z]] of pick(PLACES, process.env.ONLY)) {
    await p.evaluate(([x, z, at]) => { const G = window.__G(); G.dayT = 360 * at; G.rainNext = 999; const k = G.d.keeper; k.root.position.set(x - 0.4, 0, z); G.lastK?.copy?.(k.root.position); window.__walk(x, z); }, [x, z, at]);
    await p.waitForTimeout(1900);
    await p.evaluate((at) => { window.__G().dayT = 360 * at; }, at);
    await p.waitForTimeout(250);
    const buf = await p.screenshot({ path: `out/gal_${name}_${time}.png`, timeout: 60000 });
    shots.push(buf.toString('base64'));
    const st = await p.evaluate(async () => { const i = window.__renderer.info.render, t = performance.now(); let n = 0; while (performance.now() - t < 400) { await new Promise(requestAnimationFrame); n++; } return `${Math.round(n / 0.4)} fps, ${i.calls} calls, ${Math.round(i.triangles / 1000)}k tris`; });
    console.log(name, time, st);
  }
  const s = await b.newPage({ viewport: { width: shots.length * 390, height: 844 } });
  await s.setContent(`<body style="margin:0;display:flex">${shots.map((x) => `<img width=390 src="data:image/png;base64,${x}">`).join('')}`);
  await s.screenshot({ path: `out/gal_${time}.png` });
  await s.close();
}
console.log(errors.size ? 'errors:\n' + [...errors].join('\n') : 'no errors on the page');
await b.close();
