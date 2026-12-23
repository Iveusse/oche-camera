// Trouve la cible toute seule : anneaux rouge/vert -> ellipse -> perspective -> rotation (20 en haut).
import { makeCal, project } from './engine.js?v=4';
import { MARKS, polar } from './board.js?v=4';
const inv = (m) => { const [a, b, c, d, e, f, g, h, i] = m; const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g; const k = 1 / (a * A + b * B + c * C); return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k]; };
const mul = (a, b) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]); return o; };
const tr = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
function conic(p) { // a x² + b xy + c y² + d x + e y = 1
  const M = p.map(([x, y]) => [x * x, x * y, y * y, x, y, 1]);
  for (let c = 0; c < 5; c++) { let q = c; for (let r = c + 1; r < 5; r++) if (Math.abs(M[r][c]) > Math.abs(M[q][c])) q = r; if (Math.abs(M[q][c]) < 1e-9) return null; [M[c], M[q]] = [M[q], M[c]]; for (let r = 0; r < 5; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 6; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => r[5] / r[i]);
}
function fit(pts) { // moindres carrés
  const A = Array.from({ length: 5 }, () => new Array(6).fill(0)); for (const [x, y] of pts) { const v = [x * x, x * y, y * y, x, y, 1]; for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) A[i][j] += v[i] * v[j]; }
  for (let c = 0; c < 5; c++) { let q = c; for (let r = c + 1; r < 5; r++) if (Math.abs(A[r][c]) > Math.abs(A[q][c])) q = r; if (Math.abs(A[q][c]) < 1e-12) return null; [A[c], A[q]] = [A[q], A[c]]; for (let r = 0; r < 5; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 6; k++) A[r][k] -= f * A[c][k]; } }
  return A.map((r, i) => r[5] / r[i]);
}
// rayon de l'ellipse dans une direction, depuis le centre (0,0)
const radius = (k, c, s) => { const A = k[0] * c * c + k[1] * c * s + k[2] * s * s; const B = k[3] * c + k[4] * s; if (A <= 0) return -1; return (-B + Math.sqrt(B * B + 4 * A)) / (2 * A); };

// img : image RGBA réduite (environ 700 px de large) ; cam comme dans engine.js, dans ce repère.
// Renvoie { cal, score, turns: [4 repères pour chaque rotation possible, la plus probable d'abord] } ou null.
// Plusieurs réglages de couleur : lumière jaune, cible délavée ou très contrastée.
export function findBoard(img, cam) {
  let best = null; const wb = balance(img);
  for (const [gr, gb] of [[1, 1], wb]) for (const [r, g] of [[1.45, 1.22], [1.25, 1.1], [1.8, 1.45]]) { const f = findWith(img, cam, r, g, gr, gb); if (f && (!best || f.score > best.score)) best = f; if (best && best.score > 0.85) return best; }
  return best;
}
function balance({ data }) { let r = 1; let g = 1; let b = 1; for (let i = 0; i < data.length; i += 28) { const m = Math.max(data[i], data[i + 1], data[i + 2]); if (m > 90 && m < 250) { r += data[i]; g += data[i + 1]; b += data[i + 2]; } } return [g / r, g / b].map((v) => Math.max(0.6, Math.min(1.8, v))); }
function findWith(img, cam, tr1, tg1, gr, gb) {
  const { w, h, data } = img; const col = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < col.length; p++, i += 4) { const r = data[i] * gr; const g = data[i + 1]; const b = data[i + 2] * gb; if (r > 40 && r > tr1 * Math.max(g, b)) col[p] = 1; else if (g > 24 && g > tg1 * r && g > 0.95 * b && g - r > 6) col[p] = 2; }
  // taches compactes = centres possibles (le bull en fait partie)
  const seen = new Uint8Array(w * h); const cen = []; const st = [];
  for (let s = 0; s < col.length; s++) {
    if (!col[s] || seen[s]) continue; seen[s] = 1; st.push(s); let n = 0; let sx = 0; let sy = 0; let red = 0; let x0 = w; let x1 = 0; let y0 = h; let y1 = 0;
    while (st.length) { const p = st.pop(); const x = p % w; const y = (p / w) | 0; n++; sx += x; sy += y; if (col[p] === 1) red++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i; const Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = Y * w + X; if (col[q] && !seen[q]) { seen[q] = 1; st.push(q); } } }
    const bw = x1 - x0 + 1; const bh = y1 - y0 + 1; if (n < 8 || bw > w / 8 || bh > h / 5) continue; const f = n / (bw * bh); if (f < 0.4) continue;
    cen.push({ x: sx / n, y: sy / n, k: (red > 0 && red < n ? 1 : 0) + Math.min(bw, bh) / Math.max(bw, bh) + f });
  }
  cen.sort((a, b) => b.k - a.k); let best = null; let rnd = 12345; const rand = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff; }; const NR = 72;
  for (const c of cen.slice(0, 45)) {
    const rays = []; let filled = 0;
    for (let a = 0; a < NR; a++) {
      const dx = Math.cos((a * 2 * Math.PI) / NR); const dy = Math.sin((a * 2 * Math.PI) / NR); const ends = []; let on = 0; let gap = 9;
      for (let r = 4; r < w; r += 0.5) { const x = Math.round(c.x + dx * r); const y = Math.round(c.y + dy * r); if (x < 0 || y < 0 || x >= w || y >= h) break; if (col[y * w + x]) { on++; gap = 0; } else { if (on >= 2 && gap === 0) ends.push(r - 0.25); gap = 1; on = 0; } }
      if (ends.length > 1) filled++; rays.push({ dx, dy, ends: ends.slice(0, 9) });
    }
    if (filled < NR * 0.5) continue; const good = []; const ok = rays.filter((r) => r.ends.length);
    for (let it = 0; it < 500; it++) {
      const o = Math.floor(rand() * ok.length); const rank = Math.floor(rand() * 3); const P = []; for (let q = 0; q < 5; q++) { const r = ok[(o + Math.floor((q + 0.6 * rand()) * (ok.length / 5))) % ok.length]; const e = r.ends[Math.min(r.ends.length - 1, rank)]; P.push([(r.dx * e) / 100, (r.dy * e) / 100]); }
      const k = conic(P); if (!k || 4 * k[0] * k[2] - k[1] * k[1] <= 0) continue; let n = 0; const S = []; let rm = 0;
      for (const r of rays) { const R = radius(k, r.dx, r.dy) * 100; if (!(R > 0)) { n = 0; break; } rm += R; for (const e of r.ends) if (Math.abs(e - R) < 1 + 0.012 * R) { n++; S.push([(r.dx * e) / 100, (r.dy * e) / 100]); break; } }
      if (n > NR * 0.55) good.push({ n, S, rm: rm / NR });
    }
    good.sort((a, b) => b.n - a.n); const tried = [];
    for (const g of good) {
      if (tried.length > 5) break; if (tried.some((t) => Math.abs(t / g.rm - 1) < 0.04)) continue; tried.push(g.rm); const k = fit(g.S); if (!k || 4 * k[0] * k[2] - k[1] * k[1] <= 0) continue;
      const Q = [k[0], k[1] / 2, k[3] / 2, k[1] / 2, k[2], k[4] / 2, k[3] / 2, k[4] / 2, -1]; const l = [Q[2] / Q[8], Q[5] / Q[8]]; // polaire du centre = horizon
      const Pr = [1, 0, 0, 0, 1, 0, l[0], l[1], 1]; const Pi = inv(Pr); const D = mul(mul(tr(Pi), Q), Pi); const m = -1 / D[8]; const a = D[0] * m; const b = D[1] * m; const d = D[4] * m; const s = Math.sqrt(a * d - b * b); if (!(s > 0)) continue; const t = Math.sqrt(a + d + 2 * s); const Sq = [(a + s) / t, b / t, b / t, (d + s) / t];
      const M = mul([170 * Sq[0], 170 * Sq[1], 0, 170 * Sq[2], 170 * Sq[3], 0, 0, 0, 1], Pr); const Hn = inv(M); // mm -> (px - centre) / 100
      const base = mul([100, 0, c.x, 0, 100, c.y, 0, 0, 1], Hn); const px = (r, deg) => { const [x, y] = polar(r, deg); const W = base[6] * x + base[7] * y + base[8]; const X = Math.round((base[0] * x + base[1] * y + base[2]) / W); const Y = Math.round((base[3] * x + base[4] * y + base[5]) / W); return X < 0 || Y < 0 || X >= w || Y >= h ? 0 : col[Y * w + X]; };
      let bp = { v: -1e9 }; const T = {}; for (const r of [103, 166, 90, 125, 150, 176]) { T[r] = []; for (let q = 0; q < 180; q++) T[r].push(px(r, q * 2)); }
      for (let ph = 0; ph < 18; ph++) { let v = 0; for (let q = 0; q < 180; q++) { const z = (q + 4.5) % 18; const want = z < 9 ? 1 : 2; const near = Math.abs((z % 9) - 4.5) > 3.6; if (near) continue; const i = (q + ph) % 180; for (const r of [103, 166]) v += T[r][i] === want ? 1 : T[r][i] ? -1 : -0.3; for (const r of [90, 125, 150, 176]) v -= T[r][i] ? 0.5 : 0; } if (v > bp.v) bp = { v, ph }; }
      const sc = bp.v / 290; if (!best || sc > best.sc) best = { sc, base, ph: bp.ph * 2 };
    }
  }
  if (!best || best.sc < 0.45) return null;
  const turns = []; for (let q = 0; q < 10; q++) {
    const a = ((best.ph + q * 36) * Math.PI) / 180; const H = mul(best.base, [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1]); const cal = makeCal(H.map((v) => v / H[8]), 0, cam); const { b } = cal.pose; const nb = Math.hypot(...b);
    turns.push({ cal, up: b[1] / nb, level: Math.abs(b[0] / nb) + (b[1] < 0 ? 2 : 0), marks: MARKS.map((m) => project(cal, ...m.at)), q }); // téléphone de niveau : la verticale de la cible ne penche pas
  }
  turns.sort((x, y) => x.level - y.level); return { score: best.sc, turns };
}
