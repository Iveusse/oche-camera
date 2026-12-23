// Mesure la précision sur les images de synthèse. usage: node sim/bench.mjs DOSSIER [-v]
import fs from 'node:fs';
globalThis.TAU = process.env.TAU; for (const k of ['SL', 'LM', 'SD', 'T2', 'GU', 'LX']) globalThis[k] = process.env[k]; globalThis.KN = process.env.KN; const { calibrate, detect } = await import('../engine.js');
import { MARKS, hitTest, same, label } from '../board.js';
const { register, makeBase, makeRoi } = await import('../engine.js').then((m) => m);
// STRESS=1 : imite un iPhone : image qui glisse, zoom de mise au point, exposition, couleurs, contraste
function shake(im, seed) {
  if (!process.env.STRESS) return im; const q = (a) => { const v = Math.sin(seed * 12.9898 + a * 78.233) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  const amp = +process.env.STRESS; const dx = 5 * amp * q(1); const dy = 5 * amp * q(2); const z = 1 + 0.004 * amp * q(3); const ro = 0.003 * amp * q(4); const g = [1 + 0.16 * q(5), 1 + 0.12 * q(6), 1 + 0.16 * q(7)]; const ga = 1 + 0.12 * q(8); const { w, h, data } = im; const o = new Uint8ClampedArray(data.length);
  const lut = g.map((k) => Float32Array.from({ length: 256 }, (_, v) => 255 * ((v / 255) ** ga) * k)); const ca = Math.cos(ro) * z; const sa = Math.sin(ro) * z;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const X = Math.min(w - 1.01, Math.max(0, w / 2 + (x - w / 2) * ca - (y - h / 2) * sa + dx)); const Y = Math.min(h - 1.01, Math.max(0, h / 2 + (x - w / 2) * sa + (y - h / 2) * ca + dy)); const x0 = X | 0; const y0 = Y | 0; const fx = X - x0; const fy = Y - y0; const i = (y0 * w + x0) * 4; const j = i + w * 4; const p = (y * w + x) * 4; for (let c = 0; c < 3; c++) o[p + c] = lut[c][Math.round((data[i + c] * (1 - fx) + data[i + 4 + c] * fx) * (1 - fy) + (data[j + c] * (1 - fx) + data[j + 4 + c] * fx) * fy)]; o[p + 3] = 255; }
  return { w, h, data: o };
}
let ghosts = 0; let bigs = 0; let empties = 0; let regKo = 0; const LEN = []; const ANG = [];
const dir = process.argv[2]; const V = process.argv.includes('-v'); const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`));
let n = 0; let ok = 0; let miss = 0; let turns = 0; let near = 0; const err = []; const rmss = []; let ms = 0; const grp = [0, 0]; const al = []; const g = [0, 0]; const RAT = []; const su = { oui: [0, 0], non: [0, 0] };
meta.forEach((m, k) => {
  const im = m.files.map((f) => ({ w: m.w, h: m.h, data: new Uint8ClampedArray(fs.readFileSync(`${dir}/${f}`)) }));
  const c = calibrate(im[0], m.taps, MARKS.map((q) => q.at), m.cam); rmss.push(c.rms); let roi; if (makeRoi && !process.env.OLD) { roi = makeRoi(c.cal, m.w, m.h); const base = makeBase(im[0], c.cal); const f = (q, s) => { const r = register(base, shake(q, s)); if (!r.ok) regKo++; return r.img; }; const e = f(im[0], k * 10 + 7); const r0 = detect(im[0], e, c.cal, { roi }); empties++; if (r0.kind === 'dart') { ghosts++; if (V) console.log(k, 'FANTOME', label(r0.hit), 'len', r0.len3.toFixed(0), 'ang', r0.dev.toFixed(2)); } if (r0.kind === 'big') bigs++; for (let j = 1; j < 4; j++) im[j] = f(im[j], k * 10 + j); } else { const r0 = detect(im[0], shake(im[0], k * 10 + 7), c.cal); empties++; if (r0.kind === 'dart') ghosts++; if (r0.kind === 'big') bigs++; for (let j = 1; j < 4; j++) im[j] = shake(im[j], k * 10 + j); } let good = 0; const rat = []; const occ = new Uint8Array(m.w * m.h);
  m.darts.forEach((d, j) => {
    const t = performance.now(); const r = detect(im[j], im[j + 1], c.cal, { occ, roi, tipRatio: process.env.COLD ? undefined : d.ratio });
    for (let i = 0; i < occ.length; i++) if (r.mask[i]) occ[i] = 1; ms += performance.now() - t; n++; if (m.group) grp[1]++;
    const truth = hitTest(d.x, d.y); if (r.kind !== 'dart') { miss++; if (V) console.log(k, j, r.kind, label(truth), r.area.toFixed(0), r.why || ''); return; }
    if (r.ratio) RAT.push(r.ratio / d.ratio); if (r.guessed) { g[1]++; if (same(truth, r.hit)) g[0]++; } al.push(((r.tip[0] - d.tip[0]) * Math.cos(r.th) + (r.tip[1] - d.tip[1]) * Math.sin(r.th)) / r.mm);
    LEN.push(r.len3); ANG.push(r.dev);
    const S = r.sure > 0.35 ? su.oui : su.non; S[1]++; if (same(truth, r.hit)) S[0]++;
    const e = Math.hypot(r.x - d.x, r.y - d.y); err.push(e); if (same(truth, r.hit)) { ok++; good++; if (m.group) grp[0]++; } else { if (r.near.slice(0, 3).some((q) => same(q, truth))) near++; if (V) console.log(k, j, label(truth), '->', label(r.hit), 'err', e.toFixed(1), 'ang', m.angle.toFixed(0), 'calrms', c.rms.toFixed(2), m.group ? 'groupe' : '', r.hidden ? 'cachée' : '', r.guessed ? 'devinée' : '', 'nez', r.blunt.toFixed(0), 'sur', r.sure.toFixed(2)); }
  });
  if (good === 3) turns++;
});
al.sort((a, b) => a - b); RAT.sort((a, b) => a - b); console.log('biais axe p10/50/90', [0.1, 0.5, 0.9].map((p) => al[Math.floor(al.length * p)].toFixed(2)).join(' '), 'devinees', g.join('/'), 'ratio p10/50/90', [0.1, 0.5, 0.9].map((p) => RAT[Math.floor(RAT.length * p)]?.toFixed(2)).join(' '), 'sûres', su.oui.join('/'), 'à vérifier', su.non.join('/'));
err.sort((a, b) => a - b); const q = (p) => err[Math.floor(err.length * p)]?.toFixed(2); rmss.sort((a, b) => a - b);
LEN.sort((a, b) => a - b); ANG.sort((a, b) => a - b); console.log('cible vide secouée :', { empties, ghosts, bigs, regKo }, 'longueur p1/5/50/99', [0.01, 0.05, 0.5, 0.99].map((p) => LEN[Math.floor(LEN.length * p)]?.toFixed(0)).join(' '), 'écart angle p50/95/99', [0.5, 0.95, 0.99].map((p) => ANG[Math.floor(ANG.length * p)]?.toFixed(2)).join(' '));
console.log(JSON.stringify({ flechettes: n, justes: `${((100 * ok) / n).toFixed(1)}%`, volees3sur3: `${((100 * turns) / meta.length).toFixed(1)}%`, nonVues: miss, bonneZoneDansLes3Suggestions: near, groupees: `${((100 * grp[0]) / grp[1]).toFixed(1)}%`, erreurMm: { p50: q(0.5), p90: q(0.9), p97: q(0.97) }, calRms: { p50: rmss[rmss.length >> 1]?.toFixed(2), max: rmss.at(-1).toFixed(2) }, msParDetection: (ms / n).toFixed(0) }, null, 1));
