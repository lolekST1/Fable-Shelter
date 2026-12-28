// Saving mode: a slow browser (swiftshader) posing as a sharp phone screen must step quality down and keep it after a reload.
import { chromium } from 'playwright';
const BASE = process.env.GAME_URL ?? 'http://localhost:4173/';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport:{width:390,height:844}, deviceScaleFactor: 3 });
p.on('pageerror',e=>console.log('ERR '+e.message));
let fail = 0;
const check = (ok, what) => { console.log((ok ? 'OK   ' : 'FAIL ') + what); if (!ok) fail++; };
await p.goto(BASE + '?reset=1&fps');
const q0 = await p.evaluate(() => [window.__quality(), window.__G()?.d?.renderer?.getPixelRatio?.()]);
await p.waitForTimeout(25000);
const st = await p.evaluate(() => ({ q: window.__quality(), fps: document.body.lastElementChild.textContent }));
console.log('start', JSON.stringify(q0), 'after 25 s', JSON.stringify(st));
check(st.q > 0, 'slow browser lowered the quality');
await p.screenshot({ path: 'out/quality.png', timeout: 150000 });
await p.goto(BASE + '?fps'); await p.waitForTimeout(3000);
const q1 = await p.evaluate(() => window.__quality());
check(q1 >= st.q, `level kept after a reload (${q1})`);
await p.close(); // it would go on drawing and starve the next page
// an old tablet (no WebGL 2) that stays slow without shadows: down to 0.7 of the sharpness, not lower: the Adreno 308 gained nothing from that
const t = await b.newPage({ viewport: { width: 390, height: 844 } });
await t.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...r) { return k === 'webgl2' ? null : get.call(this, k, ...r); }; });
// each frame waits 40 ms more: since the light models the test browser itself is no longer slow enough
await t.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => raf((n) => { const end = performance.now() + 40; while (performance.now() < end); f(n); }); });
await t.goto(BASE + '?reset=1&nostory&fps');
await t.waitForFunction(() => window.__renderer, null, { timeout: 60000 });
const r0 = await t.evaluate(() => window.__renderer.getPixelRatio());
await t.waitForTimeout(25000);
console.log('old tablet:', await t.evaluate(() => [...document.querySelectorAll('div')].map((d) => d.textContent).find((x) => /^\d+ fps/.test(x ?? ''))));
const r1 = await t.evaluate(() => [window.__quality(), window.__renderer.getPixelRatio()]);
check(r0 === 1 && r1[1] === 0.7, `old tablet: starts at ${r0} of the pixels, slow so down to ${r1[1]} (level ${r1[0]})`);
await b.close();
console.log(fail ? `${fail} FAILED` : 'all OK');
process.exit(fail ? 1 : 0);
