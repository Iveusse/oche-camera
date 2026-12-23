import { createRequire } from 'node:module'; import http from 'node:http'; import fs from 'node:fs'; import { hitTest, label } from '../board.js';
const { chromium } = createRequire('/opt/npm-tools/node_modules/')('playwright'); const vid = process.argv[2]; const info = JSON.parse(fs.readFileSync(`${vid}.json`)); const root = new URL('..', import.meta.url).pathname;
const srv = http.createServer((q, r) => { const p = root + (q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0].slice(1)); if (!fs.existsSync(p)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html' }); r.end(fs.readFileSync(p)); }).listen(8123);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${vid}`] });
const cx = await b.newContext({ viewport: { width: 402, height: 780 }, deviceScaleFactor: 2, hasTouch: true, permissions: ['camera'] }); const p = await cx.newPage(); p.on('pageerror', (e) => console.log('ERREUR PAGE', e.message)); p.on('console', (m) => m.type() === 'error' && console.log('console:', m.text())); p.on('dialog', (d) => d.accept());
const shot = (n) => p.screenshot({ path: `/tmp/e2e/${n}.png` });
await p.goto('http://localhost:8123/'); await shot('1-accueil'); await p.click('#start'); await p.waitForSelector('#calib:not([hidden])'); await p.waitForTimeout(1500); await p.click('#calShot'); const bb = await p.locator('#calCanvas').boundingBox();
const cdp = await cx.newCDPSession(p); const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }); const W = await p.evaluate(() => document.getElementById('video').videoWidth);
for (const [i, t] of info.taps.entries()) { // toucher maladroit (15 px à côté), puis glisser
  const g = await p.locator('#calCanvas').boundingBox(); const s = W / g.width; await touch('touchStart', g.x + t[0] / s + 11, g.y + t[1] / s - 10); await touch('touchEnd'); await p.waitForTimeout(80);
  const w = await p.locator('#calWrap').boundingBox(); const px = W / 9 / Math.min(w.width, w.height); let X = w.x + w.width / 2; let Y = w.y + w.height / 2; let dx = (11 * s) / px; let dy = (-10 * s) / px;
  while (Math.hypot(dx, dy) > 0.5) { const f = Math.min(1, 120 / Math.hypot(dx, dy)); await touch('touchStart', X, Y); for (let q = 1; q <= 4; q++) await touch('touchMove', X + (dx * f * q) / 4, Y + (dy * f * q) / 4); await touch('touchEnd'); dx -= dx * f; dy -= dy * f; }
  if (i === 1) await shot('2-loupe'); await p.click('#calSet'); await p.waitForTimeout(50);
}
console.log(await p.textContent('#calMsg')); await shot('3-calibre'); await p.click('#calOk'); let last = ''; const t0 = Date.now(); let done = false; const N = +(process.argv[3] || 60);
while (Date.now() - t0 < N * 1000) {
  const s = await p.evaluate(() => `${document.getElementById('status').textContent} | ${[...document.querySelectorAll('.slot')].map((e) => e.innerText.replace('\n', ' ')).join(' ; ')} | ${window.__oche.state} ${Math.round(window.__oche.areaE || 0)}`);
  if (s !== last) { console.log(((Date.now() - t0) / 1000).toFixed(1), s); last = s; } if (/pause/.test(s) && !done) { done = true; await shot('4-volee'); await p.locator('.slot').first().click(); await shot('5-correction'); await p.locator('#fixClose').click(); await p.click('#next'); } await p.waitForTimeout(150);
}
console.log('attendu', info.darts.map((d) => label(hitTest(d.x, d.y))).join(' ')); await p.click('#quit'); await p.click('#toStats'); await p.waitForTimeout(500); console.log(await p.innerText('#statsBody')); await p.click('#replay'); await p.waitForTimeout(6000); console.log(await p.textContent('#statsMsg')); await shot('6-resultats');
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(() => null), p.click('#export')]); if (dl) { await dl.saveAs('/tmp/e2e/test.zip'); console.log('zip ok'); } else console.log('pas de zip', await p.textContent('#statsMsg'));
await b.close(); srv.close();
