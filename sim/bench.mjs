// Mesure la précision sur les images de synthèse. usage: node sim/bench.mjs DOSSIER [-v]
import fs from 'node:fs';
globalThis.TAU = process.env.TAU; globalThis.SL = process.env.SL; globalThis.KN = process.env.KN; const { calibrate, detect } = await import('../engine.js');
import { MARKS, hitTest, same, label } from '../board.js';
const dir = process.argv[2]; const V = process.argv.includes('-v'); const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`));
let n = 0; let ok = 0; let miss = 0; let turns = 0; let near = 0; const err = []; const rmss = []; let ms = 0; const grp = [0, 0]; const al = []; const g = [0, 0]; const RAT = []; const su = { oui: [0, 0], non: [0, 0] };
meta.forEach((m, k) => {
  const im = m.files.map((f) => ({ w: m.w, h: m.h, data: new Uint8ClampedArray(fs.readFileSync(`${dir}/${f}`)) }));
  const c = calibrate(im[0], m.taps, MARKS.map((q) => q.at), m.cam); rmss.push(c.rms); let good = 0; const rat = []; const occ = new Uint8Array(m.w * m.h);
  m.darts.forEach((d, j) => {
    const t = performance.now(); const r = detect(im[j], im[j + 1], c.cal, { occ, tipRatio: process.env.COLD ? undefined : d.ratio });
    for (let i = 0; i < occ.length; i++) if (r.mask[i]) occ[i] = 1; ms += performance.now() - t; n++; if (m.group) grp[1]++;
    const truth = hitTest(d.x, d.y); if (r.kind !== 'dart') { miss++; if (V) console.log(k, j, r.kind, label(truth), r.area.toFixed(0)); return; }
    if (r.ratio) RAT.push(r.ratio / d.ratio); if (r.guessed) { g[1]++; if (same(truth, r.hit)) g[0]++; } al.push(((r.tip[0] - d.tip[0]) * Math.cos(r.th) + (r.tip[1] - d.tip[1]) * Math.sin(r.th)) / r.mm);
    const S = r.sure > 0.35 ? su.oui : su.non; S[1]++; if (same(truth, r.hit)) S[0]++;
    const e = Math.hypot(r.x - d.x, r.y - d.y); err.push(e); if (same(truth, r.hit)) { ok++; good++; if (m.group) grp[0]++; } else { if (r.near.slice(0, 3).some((q) => same(q, truth))) near++; if (V) console.log(k, j, label(truth), '->', label(r.hit), 'err', e.toFixed(1), 'ang', m.angle.toFixed(0), 'calrms', c.rms.toFixed(2), m.group ? 'groupe' : '', r.hidden ? 'cachée' : '', r.guessed ? 'devinée' : '', 'nez', r.blunt.toFixed(0), 'sur', r.sure.toFixed(2)); }
  });
  if (good === 3) turns++;
});
al.sort((a, b) => a - b); RAT.sort((a, b) => a - b); console.log('biais axe p10/50/90', [0.1, 0.5, 0.9].map((p) => al[Math.floor(al.length * p)].toFixed(2)).join(' '), 'devinees', g.join('/'), 'ratio p10/50/90', [0.1, 0.5, 0.9].map((p) => RAT[Math.floor(RAT.length * p)]?.toFixed(2)).join(' '), 'sûres', su.oui.join('/'), 'à vérifier', su.non.join('/'));
err.sort((a, b) => a - b); const q = (p) => err[Math.floor(err.length * p)]?.toFixed(2); rmss.sort((a, b) => a - b);
console.log(JSON.stringify({ flechettes: n, justes: `${((100 * ok) / n).toFixed(1)}%`, volees3sur3: `${((100 * turns) / meta.length).toFixed(1)}%`, nonVues: miss, bonneZoneDansLes3Suggestions: near, groupees: `${((100 * grp[0]) / grp[1]).toFixed(1)}%`, erreurMm: { p50: q(0.5), p90: q(0.9), p97: q(0.97) }, calRms: { p50: rmss[rmss.length >> 1]?.toFixed(2), max: rmss.at(-1).toFixed(2) }, msParDetection: (ms / n).toFixed(0) }, null, 1));
