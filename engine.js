// Vision : calibration, comparaison avant/après, recherche de la pointe. JS pur, aucune dépendance.
// Image = { w, h, data } avec data en RGBA (comme ImageData).
import { polar, hitTest, wireDistance, neighbours, R as NOM } from './board.js';

// ---------- algèbre ----------
function solve(A, b) {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m; const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
}
export function homography(src, dst) {
  const A = []; const b = [];
  src.forEach(([x, y], i) => {
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  });
  const h = solve(A, b); return h && [...h, 1];
}

// ---------- calibration : H (mm -> pixels) + distorsion radiale k ----------
// cx, cy, s : centre optique et demi-largeur de l'image complète, dans le repère de l'image analysée.
export function makeCal(H, k, cam, rings = NOM) { return { H, k, cam, rings, Hi: inv3(H), pose: poseOf(H, cam) }; }
export function project(c, x, y) {
  const H = c.H; const w = H[6] * x + H[7] * y + H[8];
  return distort(c, (H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w);
}
function distort(c, u, v) {
  const { cx, cy, s } = c.cam; const dx = (u - cx) / s; const dy = (v - cy) / s; const f = 1 + c.k * (dx * dx + dy * dy);
  return [cx + dx * f * s, cy + dy * f * s];
}
export function unproject(c, u, v) {
  const { cx, cy, s } = c.cam; const qx = (u - cx) / s; const qy = (v - cy) / s; let x = qx; let y = qy;
  for (let i = 0; i < 5; i++) { const f = 1 + c.k * (x * x + y * y); x = qx / f; y = qy / f; }
  const X = cx + x * s; const Y = cy + y * s; const H = c.Hi; const w = H[6] * X + H[7] * Y + H[8];
  return [(H[0] * X + H[1] * Y + H[2]) / w, (H[3] * X + H[4] * Y + H[5]) / w];
}
// Pose de la cible : sert à savoir vers où "sort" une fléchette dans l'image.
function poseOf(H, { cx, cy, s }) {
  let best = null;
  for (let q = 1.1; q <= 2.6; q *= 1.04) {
    const f = q * s;
    const col = (i) => [(H[i] - cx * H[6 + i]) / f, (H[3 + i] - cy * H[6 + i]) / f, H[6 + i]];
    const a = col(0); const b = col(1); const na = Math.hypot(...a); const nb = Math.hypot(...b);
    const e = ((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)) ** 2 + (Math.log(na / nb)) ** 2 + 0.002 * Math.log(q / 1.55) ** 2;
    if (!best || e < best.e) best = { e, f, a, b, n: (na + nb) / 2, t: col(2) };
  }
  const { a, b, n } = best;
  const N = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map((v) => v / n);
  // la fléchette sort vers la caméra : la profondeur doit diminuer (t a une profondeur positive)
  const sg = Math.sign(N[2] * best.t[2]) > 0 ? -1 : 1;
  return { f: best.f, a, b, t: best.t, N: N.map((v) => v * sg) };
}
// point à z mm devant la cible
export function project3(c, x, y, z) {
  const { f, a, b, t, N } = c.pose; const q = [0, 1, 2].map((i) => a[i] * x + b[i] * y + t[i] + N[i] * z);
  return distort(c, c.cam.cx + (f * q[0]) / q[2], c.cam.cy + (f * q[1]) / q[2]);
}

function samplePoints(R = NOM) {
  const P = [];
  for (let s = 0; s < 20; s++) {
    for (const [r, w] of [[R.doubleOut, 1], [R.doubleIn, 1], [R.trebleOut, 1], [R.trebleIn, 1]]) for (const o of [-5, 0, 5]) {
      const a = s * 18 + o; const [nx, ny] = polar(1, a); P.push({ p: polar(r, a), n: [nx, ny], win: 3.4, w });
    }
    for (const r of [45, 60, 75, 90, 120, 135, 150]) {
      const a = s * 18 + 9; const [tx, ty] = polar(1, a + 90); P.push({ p: polar(r, a), n: [tx, ty], win: Math.min(6, r * 0.12), w: 1 });
    }
  }
  return P;
}
function bil(img, x, y, c) {
  const x0 = Math.floor(x); const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= img.w - 1 || y0 >= img.h - 1) return -1;
  const fx = x - x0; const fy = y - y0; const i = (y0 * img.w + x0) * 4 + c; const j = i + img.w * 4; const d = img.data;
  return (d[i] * (1 - fx) + d[i + 4] * fx) * (1 - fy) + (d[j] * (1 - fx) + d[j + 4] * fx) * fy;
}
function edgeOffset(img, u, v, nx, ny, win) {
  const st = 0.5; const m = Math.ceil(win / st); const g = []; let mx = 0; let pk = 0;
  for (let i = -m; i <= m; i++) {
    let s = 0;
    for (let c = 0; c < 3; c++) {
      const a = bil(img, u + nx * (i * st + 1), v + ny * (i * st + 1), c); const b = bil(img, u + nx * (i * st - 1), v + ny * (i * st - 1), c);
      if (a < 0 || b < 0) return null; s += Math.abs(a - b);
    }
    g.push(s); const q = s * (1 - 0.5 * Math.abs(i / m)); if (q > mx) { mx = q; pk = i; }
  }
  if (mx < 24) return null;
  let sw = 0; let sx = 0;
  for (let i = Math.max(-m, pk - 4); i <= Math.min(m, pk + 4); i++) { const q = g[i + m] ** 2; sw += q; sx += q * i * st; }
  return sx / sw;
}
// Colle la calibration aux fils. Renvoie { cal, rms (mm), found (0..1) }.
export function refine(img, cal0, SAMPLES = samplePoints(cal0.rings)) {
  let cal = cal0; let rms = 99; let found = 0;
  for (const k of [1, 0.8, 0.55, 0.4, 0.3, 0.3]) {
    const obs = [];
    for (const { p, n, win } of SAMPLES) {
      const [u, v] = project(cal, ...p); const [u2, v2] = project(cal, p[0] + n[0], p[1] + n[1]);
      const mm = Math.hypot(u2 - u, v2 - v); if (!(mm > 0.2)) continue;
      const nx = (u2 - u) / mm; const ny = (v2 - v) / mm;
      const d = edgeOffset(img, u, v, nx, ny, Math.max(2.5, win * k * mm)); if (d === null) continue;
      obs.push({ p, nx, ny, u: u + nx * d, v: v + ny * d, mm });
    }
    found = obs.length / SAMPLES.length; if (found < 0.35) return { cal, rms: 99, found };
    const base = [...cal.H.slice(0, 8), cal.k];
    let x = base; const sc = [1e-3, 1e-3, 1, 1e-3, 1e-3, 1, 1e-6, 1e-6, 1e-3];
    for (let it = 0; it < 4; it++) {
      const mk = (q) => ({ H: [...q.slice(0, 8), 1], k: q[8], cam: cal.cam });
      const c = mk(x); const res = (cc, o) => { const [u, v] = project(cc, ...o.p); return ((u - o.u) * o.nx + (v - o.v) * o.ny) / o.mm; };
      const r = obs.map((o) => res(c, o)); const med = [...r].map(Math.abs).sort((a, b) => a - b)[r.length >> 1]; const cut = Math.max(0.25, 2.5 * med);
      const cs = sc.map((s, j) => { const q = [...x]; q[j] += s; return mk(q); });
      const A = sc.map(() => new Array(9).fill(0)); const b = new Array(9).fill(0);
      obs.forEach((o, i) => {
        const w = Math.abs(r[i]) < cut ? 1 : (cut / Math.abs(r[i])) ** 2;
        const J = cs.map((cc) => res(cc, o) - r[i]);
        for (let j = 0; j < 9; j++) { b[j] -= w * J[j] * r[i]; for (let l = 0; l < 9; l++) A[j][l] += w * J[j] * J[l]; }
      });
      for (let j = 0; j < 9; j++) A[j][j] *= 1.0001;
      A[8][8] += obs.length * 0.0004 * (sc[8] / 0.01) ** 2; b[8] -= obs.length * 0.0004 * (sc[8] / 0.01) * (x[8] / 0.01);
      const dx = solve(A, b); if (!dx) break;
      x = x.map((v, j) => v + dx[j] * sc[j]);
      const good = r.map(Math.abs).sort((a, b2) => a - b2).slice(0, Math.floor(r.length * 0.8)); rms = Math.sqrt(good.reduce((a, v) => a + v * v, 0) / good.length);
    }
    cal = makeCal([...x.slice(0, 8), 1], x[8], cal.cam, cal.rings);
  }
  return { cal, rms, found };
}
export function calibrate(img, taps, marks, cam) {
  const H = homography(marks, taps); if (!H) return null;
  const a = refine(img, makeCal(H, 0, cam)); if (a.rms > 1.5) return a; let best = a;
  for (let i = 0; i < 3; i++) { const rings = measureRings(img, best.cal); const b = refine(img, { ...best.cal, rings }); if (b.rms > best.rms + 0.02) break; best = b; } return best;
}
// Rayons réels des anneaux de cette cible (le double extérieur sert d'échelle : 170 mm)
export function measureRings(img, cal) {
  const out = { ...cal.rings };
  for (const [name, win] of [['doubleIn', 3.2], ['trebleOut', 3.2], ['trebleIn', 3.2], ['outerBull', 3], ['innerBull', 2.4]]) {
    const v = []; for (let a = 0; a < 360; a += 4) { const near = Math.abs((((a + 9) % 18) + 18) % 18 - 9) > 7.2; if (near && out[name] > 20) continue; const p = polar(cal.rings[name], a); const q = polar(cal.rings[name] + 1, a); const [u, w] = project(cal, ...p); const [u2, w2] = project(cal, ...q); const mm = Math.hypot(u2 - u, w2 - w); const d = edgeOffset(img, u, w, (u2 - u) / mm, (w2 - w) / mm, Math.max(2.5, win * mm)); if (d !== null) v.push(d / mm); }
    if (v.length < 25) continue; v.sort((x, y) => x - y); const m = v[v.length >> 1]; const spread = v[Math.floor(v.length * 0.75)] - v[Math.floor(v.length * 0.25)]; if (spread < 1.6) out[name] = Math.max(NOM[name] - 2.5, Math.min(NOM[name] + 2.5, cal.rings[name] + m));
  }
  return out;
}

// ---------- comparaison avant / après ----------
function minmax3(img) {
  const { w, h, data } = img; const n = w * h * 3; const lo = new Uint8Array(n); const hi = new Uint8Array(n); const tl = new Uint8Array(n); const th = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; const o = (y * w + x) * 3; const l = x ? i - 4 : i; const r = x < w - 1 ? i + 4 : i;
    for (let c = 0; c < 3; c++) { const a = data[l + c]; const b = data[i + c]; const d = data[r + c]; tl[o + c] = a < b ? (a < d ? a : d) : (b < d ? b : d); th[o + c] = a > b ? (a > d ? a : d) : (b > d ? b : d); }
  }
  const s = w * 3;
  for (let o = 0; o < n; o++) {
    const u = o >= s ? o - s : o; const d = o < n - s ? o + s : o;
    lo[o] = Math.min(tl[u], tl[o], tl[d]); hi[o] = Math.max(th[u], th[o], th[d]);
  }
  return { lo, hi };
}
// Variation de lumière, par grandes zones (médiane des rapports).
function gains(ref, cur) {
  const N = 6; const { w, h } = ref; const cells = Array.from({ length: N * N }, () => []);
  const st = Math.max(2, Math.round(w / 220));
  for (let y = 1; y < h; y += st) for (let x = 1; x < w; x += st) {
    const i = (y * w + x) * 4; const a = ref.data[i] + ref.data[i + 1] + ref.data[i + 2]; if (a < 90) continue;
    cells[Math.floor((y * N) / h) * N + Math.floor((x * N) / w)].push((cur.data[i] + cur.data[i + 1] + cur.data[i + 2]) / a);
  }
  const med = (v) => { v.sort((p, q) => p - q); return v[v.length >> 1]; };
  const all = med(cells.flat()) || 1;
  const g = cells.map((c) => (c.length < 30 ? all : Math.min(all * 1.15, Math.max(all * 0.85, med(c)))));
  return (x, y) => {
    const gx = Math.min(N - 1.001, Math.max(0, (x / w) * N - 0.5)); const gy = Math.min(N - 1.001, Math.max(0, (y / h) * N - 0.5));
    const i = Math.floor(gx); const j = Math.floor(gy); const a = gx - i; const b = gy - j;
    return (g[j * N + i] * (1 - a) + g[j * N + i + 1] * a) * (1 - b) + (g[(j + 1) * N + i] * (1 - a) + g[(j + 1) * N + i + 1] * a) * b;
  };
}
// Micro-déplacement (fraction de pixel) entre les deux images, puis référence recalée.
function align(ref, cur) {
  const { w, h } = ref; const R = ref.data; const K = cur.data; const st = Math.max(2, Math.round(w / 330)); let dx = 0; let dy = 0; const pts = [];
  const lum = (D, i) => D[i] + 2 * D[i + 1] + D[i + 2];
  for (let y = 2; y < h - 2; y += st) for (let x = 2; x < w - 2; x += st) {
    const i = (y * w + x) * 4; const gx = (lum(R, i + 4) - lum(R, i - 4)) / 2; const gy = (lum(R, i + w * 4) - lum(R, i - w * 4)) / 2; if (gx * gx + gy * gy > 900) pts.push([gx, gy, lum(R, i), lum(K, i)]);
  }
  if (pts.length < 200) return { img: ref, dx, dy };
  const rat = pts.map((p) => (p[3] + 1) / (p[2] + 1)).sort((a, b) => a - b); let g = rat[rat.length >> 1];
  for (let it = 0; it < 6; it++) {
    const S = Array.from({ length: 3 }, () => [0, 0, 0]); const B = [0, 0, 0]; const cut = it < 2 ? 200 : 60;
    for (const [gx, gy, r, c] of pts) { const e = c / g - r + gx * dx + gy * dy; if (Math.abs(e) > cut) continue; const J = [gx, gy, 1]; for (let j = 0; j < 3; j++) { B[j] += J[j] * (c / g - r); for (let l = 0; l < 3; l++) S[j][l] += J[j] * J[l]; } }
    const q = solve(S, B); if (!q) break; dx = -q[0]; dy = -q[1];
  }
  dx = Math.max(-1.2, Math.min(1.2, dx)); dy = Math.max(-1.2, Math.min(1.2, dy)); if (Math.hypot(dx, dy) < 0.04) return { img: ref, dx, dy };
  const out = new Uint8ClampedArray(R); const W = w * 4;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) out[i + c] = R[i + c] - ((R[i + c + 4] - R[i + c - 4]) * dx + (R[i + c + W] - R[i + c - W]) * dy) / 2; }
  return { img: { w, h, data: out }, dx, dy };
}
function tighten(img, { lo, hi }, k) {
  const a = new Uint8Array(lo.length); const b = new Uint8Array(lo.length);
  for (let i = 0, o = 0; o < lo.length; i += 4, o += 3) for (let c = 0; c < 3; c++) { const v = img.data[i + c]; a[o + c] = v - (v - lo[o + c]) * k; b[o + c] = v + (hi[o + c] - v) * k; }
  return { lo: a, hi: b };
}
export function diffMap(ref0, cur, mm = 2) {
  const { w, h } = ref0; const al = align(ref0, cur); const ref = al.img; const raw = minmax3(ref); const { lo, hi } = tighten(ref, raw, 0.8); const fine = tighten(ref, raw, SLACK); const gain = gains(ref, cur); const n = w * h;
  const E = new Uint8Array(n); const S = new Uint8Array(n); const K = new Float32Array(n).fill(1); const d = cur.data; const B = 16; const Gm = new Float32Array(n);
  for (let by = 0; by < h; by += B) for (let bx = 0; bx < w; bx += B) {
    const g = gain(bx + B / 2, by + B / 2);
    for (let y = by; y < Math.min(h, by + B); y++) for (let x = bx; x < Math.min(w, bx + B); x++) {
      const p = y * w + x; const i = p * 4; const o = p * 3; let e = 0; Gm[p] = g;
      for (let c = 0; c < 3; c++) { const v = d[i + c]; const a = lo[o + c] * g - v; const b = v - hi[o + c] * g; if (a > e) e = a; if (b > e) e = b; }
      if (e > 8) {
        const sl = (lo[o] + lo[o + 1] + lo[o + 2]) * g; const sh = (hi[o] + hi[o + 1] + hi[o + 2]) * g; const sc = d[i] + d[i + 1] + d[i + 2];
        K[p] = sc < sl ? sc / sl : sc > sh ? sc / (sh + 1) : 1; const k = sc / ((sl + sh) / 2 + 1);
        if (k > 0.3 && k < 1 && sl + sh > 110) { // ombre possible : même couleur, juste plus sombre
          let s = 0; for (let c = 0; c < 3; c++) { const v = d[i + c]; const a = lo[o + c] * g * k - v; const b = v - hi[o + c] * g * k; if (a > s) s = a; if (b > s) s = b; }
          S[p] = Math.min(255, s * 1.6) + 1;
        }
      }
      E[p] = e > 255 ? 255 : e;
    }
  }
  // une ombre est floue, une fléchette est nette : on garde ce qui tranche avec son voisinage
  const r = Math.max(3, Math.round(2.6 * mm)); const bl = boxBlur(K, w, h, r);
  for (let p = 0; p < n; p++) if (S[p]) { const c = Math.abs(K[p] - bl[p]); const keep = c > 0.12 ? E[p] : 0; E[p] = Math.max(Math.min(E[p], S[p] - 1), keep); }
  return { E, lo: fine.lo, hi: fine.hi, G: Gm, shift: [al.dx, al.dy] };
}
function boxBlur(A, w, h, r) {
  const I = new Float64Array((w + 1) * (h + 1)); const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += A[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r); const x1 = Math.min(w, x + r + 1); const y0 = Math.max(0, y - r); const y1 = Math.min(h, y + r + 1);
    out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}
function components(M, w, h, link) {
  // composantes connexes sur une grille de cellules (relie les petits trous)
  const gw = Math.ceil(w / link); const gh = Math.ceil(h / link); const cnt = new Uint16Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (M[y * w + x]) cnt[Math.floor(y / link) * gw + Math.floor(x / link)]++;
  const lab = new Int32Array(gw * gh); const out = []; const st = [];
  for (let s = 0; s < cnt.length; s++) {
    if (cnt[s] < 2 || lab[s]) continue; const id = out.length + 1; let area = 0; lab[s] = id; st.push(s);
    while (st.length) {
      const q = st.pop(); area += cnt[q]; const qx = q % gw; const qy = (q / gw) | 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const X = qx + i; const Y = qy + j; if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue; const r = Y * gw + X;
        if (cnt[r] >= 2 && !lab[r]) { lab[r] = id; st.push(r); }
      }
    }
    out.push({ id, area });
  }
  return { list: out, of: (x, y) => lab[Math.floor(y / link) * gw + Math.floor(x / link)] };
}

// Cherche UNE nouvelle fléchette entre deux images stables.
// Renvoie { kind: 'none' | 'big' | 'dart', ... }
export function detect(ref, cur, cal, opt = {}) {
  const { w, h } = ref; const T = opt.threshold || 20;
  const [c0, c1] = [project(cal, 0, 0), project(cal, 0, 10)]; const c2 = project(cal, 10, 0);
  const mm = (Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) + Math.hypot(c2[0] - c0[0], c2[1] - c0[1])) / 20; // pixels par mm
  const dm = diffMap(ref, cur, mm); const { E } = dm; const occ = opt.occ || null;
  const M = new Uint8Array(w * h); let n = 0; for (let i = 0; i < M.length; i++) if (E[i] > T && (!opt.roi || opt.roi[i]) && !(opt.ban && opt.ban[i])) { M[i] = 1; n++; }
  const comp = components(M, w, h, Math.max(3, Math.round(1.6 * mm)));
  const minA = 45 * mm * mm; const total = comp.list.reduce((a, c) => a + (c.area > minA / 3 ? c.area : 0), 0);
  const base = { mm, area: total / (mm * mm), mask: M };
  if (total > 9000 * mm * mm) return { kind: 'big', ...base };
  const cands = comp.list.filter((c) => c.area > minA).sort((a, b) => b.area - a.area).slice(0, 4);
  if (!cands.length) return { kind: 'none', ...base };
  let best = null;
  for (const c of cands) { const r = fitDart(dm, cur, occ, M, w, h, comp, c, cal, mm, T, opt.tipRatio || 0); if (r && (!best || r.q > best.q)) best = r; }
  if (!best) return { kind: 'none', ...base };
  const [x, y] = unproject(cal, ...best.tip); const wd = wireDistance(x, y, cal.rings);
  // est-ce que ça ressemble à une fléchette plantée ? longueur réelle et direction
  const o = project(cal, x, y); const L = Math.hypot(best.tail[0] - best.tip[0], best.tail[1] - best.tip[1]); let len3 = 300; let e3 = project3(cal, x, y, 100); const dev = Math.abs(Math.atan2(Math.sin(Math.atan2(e3[1] - o[1], e3[0] - o[0]) - best.th), Math.cos(Math.atan2(e3[1] - o[1], e3[0] - o[0]) - best.th)));
  for (let z = 10; z <= 300; z += 5) { e3 = project3(cal, x, y, z); if (Math.hypot(e3[0] - o[0], e3[1] - o[1]) >= L) { len3 = z; break; } }
  const near = neighbours(x, y, cal.rings);
  return { kind: 'dart', ...base, ...best, len3, dev, x, y, hit: hitTest(x, y, cal.rings), wire: wd, sure: Math.min(1, wd / 2.5) * best.conf, near };
}

// Toutes les nouvelles fléchettes entre deux images : si on lance vite, il peut y en avoir plusieurs d'un coup.
export function detectAll(ref, cur, cal, opt = {}, max = 3) {
  const first = detect(ref, cur, cal, opt); if (first.kind !== 'dart') return { first, more: [] };
  const { w, h } = ref; const ban = new Uint8Array(w * h); const more = []; let r = first; const all = [first];
  while (all.length < max) {
    const { tip, tail, mm } = r; const L = Math.hypot(tail[0] - tip[0], tail[1] - tip[1]) || 1; const cx = (tail[0] - tip[0]) / L; const cy = (tail[1] - tip[1]) / L; let left = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!first.mask[i] || ban[i]) continue; const dx = x - tip[0]; const dy = y - tip[1]; const a = dx * cx + dy * cy; const o = Math.abs(-dx * cy + dy * cx); if (a > -7 * mm && a < L + 12 * mm && o < (a > L * 0.5 ? 24 : 6) * mm) ban[i] = 1; else left++; }
    if (left < 260 * mm * mm) break; const q = detect(ref, cur, cal, { ...opt, ban });
    if (q.kind !== 'dart' || q.guessed || q.hidden || q.conf < 0.5 || q.len3 < 90 || q.len3 > 220 || q.dev > 0.6 || all.some((d) => Math.hypot(d.x - q.x, d.y - q.y) < 4)) break;
    more.push(q); all.push(q); r = q;
  }
  return { first, more };
}

function fitDart(dm, cur, occ, M, w, h, comp, c, cal, mm, T, tipRatio) {
  const { E } = dm; const small = new Set(comp.list.filter((q) => q.area > 5 * mm * mm).map((q) => q.id));
  // pixels du morceau
  const px = []; let sx = 0; let sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (M[y * w + x] && comp.of(x, y) === c.id) { px.push(x, y); sx += x; sy += y; }
  let n = px.length / 2; if (n < 20) return null; sx /= n; sy /= n;
  // direction attendue : de la pointe vers l'empennage
  let [bx, by] = unproject(cal, sx, sy); const R0 = Math.hypot(bx, by); if (R0 > 260) { bx *= 260 / R0; by *= 260 / R0; }
  const p0 = project(cal, bx, by); const p1 = project3(cal, bx, by, 60); const len60 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const th0 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  const spread = Math.min(1.2, Math.max(0.42, (0.4 * 60 * mm) / Math.max(len60, 1)));
  // ajoute les autres morceaux proches de l'axe attendu (fléchette coupée en deux par une autre)
  const reach = Math.max(70 * mm, len60 * 2.8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (M[y * w + x]) {
    const q = comp.of(x, y); if (q === c.id || !small.has(q)) continue; const dx = x - sx; const dy = y - sy; const r = Math.hypot(dx, dy); if (r > reach) continue;
    const o = Math.abs(-dx * Math.sin(th0) + dy * Math.cos(th0)); if (o < 14 * mm + r * 0.35) px.push(x, y);
  }
  n = px.length / 2;
  const step = n > 6000 ? Math.ceil(n / 6000) : 1; let best = null; const bw = Math.max(1.5, 0.9 * mm); const bl = Math.max(1.5, mm);
  for (let t = -spread; t <= spread + 1e-6; t += 0.035) {
    const ca = Math.cos(th0 + t); const sa = Math.sin(th0 + t); let a0 = 1e9; let a1 = -1e9; let o0 = 1e9; let o1 = -1e9;
    for (let i = 0; i < px.length; i += 2 * step) { const dx = px[i] - sx; const dy = px[i + 1] - sy; const a = dx * ca + dy * sa; const o = -dx * sa + dy * ca; if (a < a0) a0 = a; if (a > a1) a1 = a; if (o < o0) o0 = o; if (o > o1) o1 = o; }
    const na = Math.ceil((a1 - a0) / bl) + 1; const no = Math.ceil((o1 - o0) / bw) + 1; const G = new Uint8Array(na * no);
    for (let i = 0; i < px.length; i += 2 * step) { const dx = px[i] - sx; const dy = px[i + 1] - sy; G[Math.floor((-dx * sa + dy * ca - o0) / bw) * na + Math.floor((dx * ca + dy * sa - a0) / bl)] = 1; }
    for (let o = 0; o < no; o++) {
      let cov = 0; for (let a = 0; a < na; a++) cov += G[o * na + a] || (o ? G[(o - 1) * na + a] : 0) ? 1 : 0;
      const q = cov * bl * (1 - 0.12 * (t / spread) ** 2);
      if (!best || q > best.q) best = { q, th: th0 + t, off: o0 + o * bw };
    }
  }
  if (best.q < 14 * mm) return null;
  // affine l'axe avec la partie fine (pointe + fût), puis cherche le bout
  let th = best.th; let ox = sx - Math.sin(th) * best.off; let oy = sy + Math.cos(th) * best.off; let end = null; let prof = null;
  for (let it = 0; it < 4; it++) {
    const ca = Math.cos(th); const sa = Math.sin(th); prof = profile(E, occ, w, h, ox, oy, ca, sa, mm, T);
    end = tipEnd(prof, mm); if (!end) return null;
    // centres des coupes proches de la pointe
    const pts = []; const L = Math.max(16 * mm, Math.min(60 * mm, end.len * 0.55));
    for (const s of prof) if (s.on && s.a >= end.a - 1 && s.a < end.a + L && s.width < 11 * mm) pts.push(s);
    if (pts.length < 6) break;
    let W = 0; let A = 0; let O = 0; for (const s of pts) { s.wt = 1 / (1 + (s.width / (4 * mm)) ** 2); W += s.wt; A += s.wt * s.a; O += s.wt * s.c; } A /= W; O /= W;
    let saa = 0; let sao = 0; for (const s of pts) { saa += s.wt * (s.a - A) ** 2; sao += s.wt * (s.a - A) * (s.c - O); }
    let slope = saa > 0 ? sao / saa : 0; slope = Math.max(-0.15, Math.min(0.15, slope));
    ox += ca * A - sa * O; oy += sa * A + ca * O; th += Math.atan(slope);
  }
  const ca = Math.cos(th); const sa = Math.sin(th); prof = profile(E, occ, w, h, ox, oy, ca, sa, mm, T); end = tipEnd(prof, mm); if (!end) return null;
  const tailA = end.a + end.len; const u = (globalThis.LX || 1) * len60 / 60; const tq = [ox + ca * tailA, oy + sa * tailA]; const far = tq[0] < 6 || tq[1] < 6 || tq[0] > w - 6 || tq[1] > h - 6;
  const ext = ridgeTip(dm, cur, occ, w, h, ox, oy, ca, sa, end.a, mm, far ? 0 : { tailA, min: LMIN * u });
  let tip = [ox + ca * ext.a - sa * ext.o, oy + sa * ext.a + ca * ext.o];
  // axe final : du bout trouvé, avec la pente trouvée
  const th2 = th + Math.atan(ext.sl); const c2 = Math.cos(th2); const s2 = Math.sin(th2); const total0 = (tailA - ext.a) / Math.cos(ext.sl);
  // une ombre ronde colle souvent au pied de la pointe : on recule jusqu'au vrai trait fin
  const back = sharpTip(dm, cur, w, h, tip, c2, s2, mm); tip = [tip[0] + c2 * back.a - s2 * back.o, tip[1] + s2 * back.a + c2 * back.o]; const total = total0 - back.a;
  // nez du fût : fin de la partie fine qui suit le bout
  const W = []; for (let q = 0; q < Math.min(total, 60 * mm); q += 1) { let l = 0; let r = 0; const x = tip[0] + c2 * q; const y = tip[1] + s2 * q; for (let o = 0; o <= 5 * mm; o += 0.5) { if (at(M, w, h, x - s2 * o, y + c2 * o)) r = o; if (at(M, w, h, x + s2 * o, y - c2 * o)) l = o; } W.push((l + r) / mm); }
  const run = Math.round(4 * mm); let nose = null; let thin = -1; for (let i = 0; i + run < W.length; i++) { let c1 = 0; for (let j = 0; j < run; j++) if (W[i + j] > 0 && W[i + j] < 3.7) c1++; if (c1 > 0.8 * run) thin = i + run; else if (thin >= 0 && i > thin + 2 * mm) break; if (thin < 0 && i > 7 * mm) break; }
  if (thin >= 0) nose = thin;
  const tail = [tip[0] + c2 * total, tip[1] + s2 * total]; const cut = tail[0] < 6 || tail[1] < 6 || tail[0] > w - 6 || tail[1] > h - 6;
  let guessed = false; let ratio = null; let conf = Math.max(0.2, Math.min(1, end.fill * 1.1)) * Math.min(1, total / (30 * mm));
  if (nose !== null && !cut && back.ok) ratio = nose / total;
  else if (!cut && GUESS && cutAtDark(dm, w, h, tip, c2, s2, mm)) { const lack = 3.5 * mm; tip = [tip[0] - c2 * lack, tip[1] - s2 * lack]; guessed = true; conf *= 0.5; } // pointe noire qui disparaît pile au passage sur du noir : elle continue dedans
  if (ext.hid) conf *= 0.5;
  return { tip, tail, q: total * end.fill, conf, hidden: ext.hid, guessed, ratio, th: th2, len: total / mm, blunt: nose !== null ? nose / mm : -1, back: back.a / mm, sharp: back.ok };
}
function profile(E, occ, w, h, ox, oy, ca, sa, mm, T) {
  const out = []; const half = 9 * mm; const L = 330 * mm;
  for (let a = -L; a <= L; a += 1) {
    const x = ox + ca * a; const y = oy + sa * a; if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    let peak = 0; let W = 0; let C = 0; let width = 0; let gap = 0;
    // part du centre et s'étend tant que c'est allumé
    let c0 = null; for (let k = 0; k <= 2 * mm && c0 === null; k += 0.5) for (const o of [k, -k]) { const v = at(E, w, h, x - sa * o, y + ca * o); if (v > T) { c0 = o; break; } }
    if (c0 !== null) for (const dir of [1, -1]) { gap = 0; for (let k = dir > 0 ? 0 : 1; k <= half; k++) {
      const o = c0 + dir * k; const v = at(E, w, h, x - sa * o, y + ca * o); if (v > T) { W += 1; C += o; width++; gap = 0; if (v > peak) peak = v; } else if (++gap > 1) break; } }
    out.push({ a, hid: occ && !width ? at(occ, w, h, x, y) > 0 : false, on: width > 0, c: W ? C / W : 0, width, peak });
  }
  return out;
}
// Le trait s'arrête-t-il juste là où le fond passe du clair au noir ?
function cutAtDark(dm, w, h, tip, c, s, mm) {
  const sum = (a0, a1) => { let v = 0; let n = 0; for (let a = a0; a <= a1; a += 0.5) { const X = Math.round(tip[0] - c * a * mm); const Y = Math.round(tip[1] - s * a * mm); if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = (Y * w + X) * 3; v += dm.lo[q] + dm.lo[q + 1] + dm.lo[q + 2] + dm.hi[q] + dm.hi[q + 1] + dm.hi[q + 2]; n++; } return n ? v / n / 2 : 999; };
  return sum(2, 6) < 130 && sum(-4, -1.5) > 260;
}
// Repart du bout grossier et cherche où commence vraiment le trait fin (côtés comparés tout près : 2,4 mm).
function sharpTip(dm, cur, w, h, tip, c, s, mm) {
  const { lo, hi, G } = dm; const d = cur.data; const L = Math.round(32 * mm); const v = new Float32Array(L); const lat = new Float32Array(L); const sd = SIDE * mm; const T2 = TAU2; const pre = Math.round(3 * mm);
  const px = (x, y) => { const X = Math.round(x); const Y = Math.round(y); return X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1 ? -1 : Y * w + X; };
  const lum = (p) => d[p * 4] + d[p * 4 + 1] + d[p * 4 + 2] + 15; const ref = (p) => { const q = p * 3; return ((lo[q] + lo[q + 1] + lo[q + 2] + hi[q] + hi[q + 1] + hi[q + 2]) / 2) * G[p] + 15; };
  for (let i = 0; i < L; i++) {
    const a = i - pre; let bv = 0; let bo = 0;
    for (let o = -1.2 * mm; o <= 1.2 * mm; o += 0.5) {
      const p = px(tip[0] + c * a - s * o, tip[1] + s * a + c * o); if (p < 0) continue; let e = 1e9;
      for (const sg of [-1, 1]) { let u = 0; let r = 0; for (const k of [-0.8, 0, 0.8]) { const q = px(tip[0] + c * a - s * (o + sg * sd + k), tip[1] + s * a + c * (o + sg * sd + k)); if (q >= 0) { u += lum(q); r += ref(q); } } const k = r ? Math.min(1.6, Math.max(0.1, u / r)) : 1; let m = 0; for (let q = 0; q < 3; q++) { const g = G[p] * k; m = Math.max(m, lo[p * 3 + q] * g - d[p * 4 + q], d[p * 4 + q] - hi[p * 3 + q] * g); } if (m < e) e = m; }
      e -= Math.abs(o) * 0.6; if (e > bv) { bv = e; bo = o; }
    }
    v[i] = bv; lat[i] = bo;
  }
  const C = new Float32Array(L + 1); for (let i = 0; i < L; i++) C[i + 1] = C[i] + Math.min(v[i], 3 * T2) - T2; const win = Math.round(9 * mm); let best = { q: -1e9, i: pre };
  for (let i = 0; i < pre + 11 * mm && i + win < L; i++) { const q = C[i + win] - C[i] - 0.5 * (C[i] - C[Math.max(0, i - Math.round(4 * mm))]) - 0.15 * T2 * Math.abs(i - pre); if (q > best.q) best = { q, i }; }
  const mean = (C[best.i + win] - C[best.i]) / win; if (mean < 0.35 * T2) return { a: 0, o: 0, ok: false };
  // position fine : là où le contraste atteint la moitié de sa valeur le long de la pointe
  const pl = [...v.slice(best.i + Math.round(1.5 * mm), best.i + Math.round(9 * mm))].sort((p, q) => p - q); const halfV = Math.min(60, pl[pl.length >> 1]) * HALF; let e = best.i; for (let i = Math.max(1, best.i - Math.round(mm)); i < best.i + 4 * mm; i++) if (v[i] >= halfV) { const f = v[i] > v[i - 1] ? (halfV - v[i - 1]) / (v[i] - v[i - 1]) : 0; e = i - 1 + Math.max(0, Math.min(1, f)); break; } best.i = Math.max(best.i - mm, e);
  let so = 0; let n = 0; for (let i = Math.round(best.i); i < best.i + 3 * mm; i++) { so += lat[i]; n++; } return { a: best.i - pre, o: so / n, ok: true };
}
// Axe et bout de la pointe : fût et pointe sont des traits fins qui tranchent avec leurs DEUX côtés, même à l'ombre.
// On teste toutes les droites proches de l'axe grossier et toutes les positions du bout.
const LMIN = +(globalThis.LM ?? 105); const SIDE = +(globalThis.SD || 2.4); const HALF = +(globalThis.HF ?? 0.7); const TAU2 = +(globalThis.T2 || 8); const GUESS = +(globalThis.GU ?? 1); const SLACK = +(globalThis.SL || 0.2); const TAU = +(globalThis.TAU || 5); const KNOWN = +(globalThis.KN || 0.45); export const TIP_RATIO = 0.13;
function ridgeTip(dm, cur, occ, w, h, ox, oy, ca, sa, a0, mm, len = 0) {
  const { lo, hi, G, E } = dm; const d = cur.data; const st = 0.5; const lat = 4.5 * mm; const sd = 4.3 * mm; const av = Math.max(1, Math.round((0.7 * mm) / st));
  const nj = 2 * Math.round(lat / st) + 1; const pad = Math.round(sd / st) + av; const nw = nj + 2 * pad; const back = 72 * mm; const out = (occ || len ? 95 : 42) * mm;
  const A0 = a0 - out; const na = Math.floor(back + out) + 1; const V = new Float32Array(na * nj); const U = new Float64Array(nw + 1); const W = new Float64Array(nw + 1); const P = new Int32Array(nw);
  for (let i = 0; i < na; i++) {
    const a = A0 + i; const X = ox + ca * a; const Y = oy + sa * a;
    for (let j = 0; j < nw; j++) {
      const o = (j - pad) * st - lat; const x = Math.round(X - sa * o); const y = Math.round(Y + ca * o); const p = x < 1 || y < 1 || x >= w - 1 || y >= h - 1 ? -1 : y * w + x; P[j] = p;
      let u = 0; let v = 0; if (p >= 0) { const q = p * 3; const r = p * 4; u = d[r] + d[r + 1] + d[r + 2] + 15; v = ((lo[q] + lo[q + 1] + lo[q + 2] + hi[q] + hi[q + 1] + hi[q + 2]) / 2) * G[p] + 15; }
      U[j + 1] = U[j] + u; W[j + 1] = W[j] + v;
    }
    for (let j = 0; j < nj; j++) {
      const p = P[j + pad]; if (p < 0) { V[i * nj + j] = 0; continue; }
      let e = 1e9; for (const c of [j, j + 2 * pad]) {
        const l = Math.max(0, c - av); const r = Math.min(nw, c + av + 1); const den = W[r] - W[l]; const k = den > 0 ? Math.min(1.6, Math.max(0.25, (U[r] - U[l]) / den)) : 1; let m = 0;
        for (let q = 0; q < 3; q++) { const v = d[p * 4 + q]; const g = G[p] * k; m = Math.max(m, lo[p * 3 + q] * g - v, v - hi[p * 3 + q] * g); } if (m < e) e = m;
      }
      let v = Math.min(e, 3 * TAU) - TAU; if (v < 0 && E[p] > 20) v = 0; else if (v < 0 && occ && occ[p]) v = -0.06 * TAU; V[i * nj + j] = v;
    }
  }
  let best = { q: -1e9 }; const C = new Float32Array(na + 1); const gapL = Math.round(8 * mm); const inL = Math.round(70 * mm);
  for (let j0 = 0; j0 < nj; j0++) for (let sl = -0.16; sl <= 0.1601; sl += 0.01) {
    for (let i = 0; i < na; i++) {
      const j = Math.round(j0 + (sl * (i - out)) / st); let v = -TAU;
      if (j >= 0 && j < nj) { v = V[i * nj + j]; if (j) v = Math.max(v, V[i * nj + j - 1] - 1); if (j < nj - 1) v = Math.max(v, V[i * nj + j + 1] - 1); }
      C[i + 1] = C[i] + v;
    }
    const pen = Math.abs((j0 - (nj - 1) / 2) * st) * 3 + Math.abs(sl) * 250;
    for (let i = 0; i < na - 6 * mm; i++) {
      const q = C[Math.min(na, i + inL)] - C[i] - 0.3 * Math.max(0, C[i] - C[Math.max(0, i - gapL)]) - pen - (len ? 0.85 * TAU * Math.max(0, len.min - (len.tailA - (A0 + i))) : 0);
      if (q > best.q) best = { q, i, j0, sl };
    }
  }
  const o = (best.j0 - (nj - 1) / 2) * st; const at0 = (a) => o + best.sl * (a - a0); const a = A0 + best.i; let c = 0;
  if (occ) for (let i = Math.max(0, best.i - Math.round(4 * mm)); i < best.i; i++) { const X = Math.round(ox + ca * (A0 + i) - sa * at0(A0 + i)); const Y = Math.round(oy + sa * (A0 + i) + ca * at0(A0 + i)); if (at(occ, w, h, X, Y)) c++; }
  return { a, o: at0(a), sl: best.sl, hid: c > 2 * mm, q: best.q };
}
function at(E, w, h, x, y) { const X = Math.round(x); const Y = Math.round(y); return X < 0 || Y < 0 || X >= w || Y >= h ? 0 : E[Y * w + X]; }
// Le plus long tronçon allumé (petits trous tolérés). La pointe est son début.
function tipEnd(prof, mm) {
  let best = null; let i = 0; const G = 7 * mm;
  while (i < prof.length) {
    if (!prof[i].on) { i++; continue; }
    let j = i; let last = i; let on = 0; let gap = 0; let hid = 0; while (j < prof.length && gap <= G) { if (prof[j].on) { last = j; on++; gap = 0; } else if (prof[j].hid) hid++; else gap++; j++; }
    const len = prof[last].a - prof[i].a + 1; if (!best || on > best.on) best = { i, last, on, len, fill: Math.min(1, on / Math.max(1, len - hid)) };
    i = last + 1;
  }
  if (!best || best.len < 10 * mm) return null;
  // un petit îlot isolé tout au bout (bruit, reflet) ne compte pas
  let s = best.i;
  for (let guard = 0; guard < 4; guard++) {
    let k = s; while (k < best.last && prof[k].on) k++; const run = prof[k].a - prof[s].a; let e = k; while (e < best.last && !prof[e].on) e++;
    if (run < 1.6 * mm && prof[e].a - prof[k].a > 1.2 * run) s = e; else break;
  }
  const a = prof[s].a - 0.5; return { a, len: prof[best.last].a - a, fill: best.fill };
}

// ---------- recalage : toute image est ramenée dans le repère de l'image de calibration ----------
// (stabilisation, mise au point, pied qui glisse, exposition et couleurs automatiques)
const lum1 = ({ w, h, data }) => { const o = new Float32Array(w * h); for (let i = 0, p = 0; p < o.length; p++, i += 4) o[p] = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4; return { w, h, d: o }; };
function half({ w, h, d }) { const W = w >> 1; const H = h >> 1; const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * w + x * 2; o[y * W + x] = (d[i] + d[i + 1] + d[i + w] + d[i + w + 1]) / 4; } return { w: W, h: H, d: o }; }
const pyramid = (im) => { const L = [lum1(im)]; for (let i = 0; i < 4; i++) L.push(half(L[i])); return L; };
export function makeBase(img, cal) {
  const L = pyramid(img); const pts = L.map((l, lv) => {
    const f = 2 ** lv; const { w, h, d } = l; const c = []; const st = lv === 0 ? 3 : lv === 1 ? 2 : 1;
    for (let y = 2; y < h - 2; y += st) for (let x = 2; x < w - 2; x += st) { const i = y * w + x; const gx = (d[i + 1] - d[i - 1]) / 2; const gy = (d[i + w] - d[i - w]) / 2; const g = gx * gx + gy * gy; if (g < 36) continue; const [X, Y] = unproject(cal, (x + 0.5) * f - 0.5, (y + 0.5) * f - 0.5); if (X * X + Y * Y > 205 * 205) continue; c.push([x, y, gx, gy, d[i]]); }
    const keep = Math.max(1, c.length / 5000); const o = []; for (let i = 0; i < c.length; i += keep) o.push(c[Math.floor(i)]); return o;
  });
  return { img, pts };
}
export function register(base, cur) {
  const L = pyramid(cur); const { w, h } = cur; const N = Math.max(w, h) / 2; const cx = w / 2; const cy = h / 2; let p = [0, 0, 0, 0, 0, 0, 0, 0]; let ga = 1; let of = 0; let good = 0;
  // position dans cur = x + déplacement ; coordonnées réduites u, v
  const move = (q, u, v) => { const W = 1 + q[6] * u + q[7] * v; return [((1 + q[0]) * u + q[1] * v + q[2]) / W, (q[3] * u + (1 + q[4]) * v + q[5]) / W, W]; };
  for (let lv = 4; lv >= 0; lv--) {
    const { w: lw, h: lh, d } = L[lv]; const f = 2 ** lv; const P = base.pts[lv]; const s = N / f; if (P.length < 60) continue; const iters = lv === 0 ? 5 : 12;
    for (let it = 0; it < iters; it++) {
      const n = 10; const A = Array.from({ length: n }, () => new Array(n).fill(0)); const B = new Array(n).fill(0); const E = []; const rows = [];
      for (const [x, y, gx, gy, r] of P) {
        const u = ((x + 0.5) * f - 0.5 - cx) / N; const v = ((y + 0.5) * f - 0.5 - cy) / N; const [U, V] = move(p, u, v); const X = (U * N + cx + 0.5) / f - 0.5; const Y = (V * N + cy + 0.5) / f - 0.5; const x0 = Math.floor(X); const y0 = Math.floor(Y); if (x0 < 0 || y0 < 0 || x0 >= lw - 1 || y0 >= lh - 1) continue;
        const fx = X - x0; const fy = Y - y0; const i = y0 * lw + x0; const c = (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + lw] * (1 - fx) + d[i + lw + 1] * fx) * fy; const e = c * ga + of - r; E.push(Math.abs(e)); const a = gx * s; const b = gy * s; const t = a * U + b * V; rows.push([a * u, a * v, a, b * u, b * v, b, -t * u, -t * v, c, 20, e]);
      }
      if (rows.length < 50) return { img: cur, ok: false, move: 99, good: 0 }; const med = E.sort((a, b) => a - b)[E.length >> 1]; const cut = Math.max(5, 2.5 * med); good = E.filter((q) => q < 16).length / P.length;
      for (const R of rows) { const e = R[10]; const wt = Math.abs(e) < cut ? 1 : (cut / Math.abs(e)) ** 2; for (let j = 0; j < n; j++) { B[j] -= wt * R[j] * e; for (let l = j; l < n; l++) A[j][l] += wt * R[j] * R[l]; } }
      for (let j = 0; j < n; j++) { for (let l = 0; l < j; l++) A[j][l] = A[l][j]; A[j][j] = A[j][j] * 1.0005 + 1e-6; } if (lv >= 3) for (const j of [6, 7]) A[j][j] *= 50;
      const q = solve(A, B); if (!q) break; p = p.map((v, j) => v + q[j]); ga += q[8]; of += q[9] * 20; if (Math.max(...q.slice(0, 8).map(Math.abs)) * N < 0.01) break;
    }
  }
  let mv = 0; for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, 0]]) { const [U, V] = move(p, u, v); mv = Math.max(mv, Math.hypot(U - u, V - v) * N); }
  if (!(good > 0.45) || !(mv < 80)) return { img: cur, ok: false, move: mv, good };
  let out = cur.data; const src = cur.data; const bd = base.img.data;
  if (mv > 0.12) { out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [U, V] = move(p, (x - cx) / N, (y - cy) / N); const X = U * N + cx; const Y = V * N + cy; const x0 = Math.floor(X); const y0 = Math.floor(Y); const o = (y * w + x) * 4; out[o + 3] = 255; if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[o] = 0; out[o + 3] = 0; continue; } const fx = X - x0; const fy = Y - y0; const i = (y0 * w + x0) * 4; const j = i + w * 4; const a = (1 - fx) * (1 - fy); const b = fx * (1 - fy); const c = (1 - fx) * fy; const e = fx * fy; out[o] = src[i] * a + src[i + 4] * b + src[j] * c + src[j + 4] * e; out[o + 1] = src[i + 1] * a + src[i + 5] * b + src[j + 1] * c + src[j + 5] * e; out[o + 2] = src[i + 2] * a + src[i + 6] * b + src[j + 2] * c + src[j + 6] * e; }
  } else out = new Uint8ClampedArray(src);
  // couleurs : pour chaque canal, courbe "valeur actuelle -> valeur d'origine" (médianes, donc insensible aux fléchettes)
  for (let c = 0; c < 3; c++) {
    const K = 16; const H = Array.from({ length: K }, () => new Uint32Array(256)); const n = new Uint32Array(K); const sm = new Float64Array(K);
    for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) { const i = (y * w + x) * 4; if (!out[i + 3]) continue; const v = out[i + c]; const b = v >> 4; H[b][bd[i + c]]++; n[b]++; sm[b] += v; }
    const X = [0]; const Y = [0]; for (let b = 0; b < K; b++) { if (n[b] < 150) continue; let a = 0; let m = 0; while (a + H[b][m] < n[b] / 2) a += H[b][m++]; X.push(sm[b] / n[b]); Y.push(Math.max(Y[Y.length - 1], m)); }
    const l = X.length - 1; X.push(256); Y.push(Math.min(255, l > 0 ? Y[l] * (256 / X[l]) : 255)); const lut = new Uint8ClampedArray(256); let k = 0; for (let v = 0; v < 256; v++) { while (k < X.length - 2 && v > X[k + 1]) k++; const t = (v - X[k]) / Math.max(1e-6, X[k + 1] - X[k]); lut[v] = Y[k] + (Y[k + 1] - Y[k]) * t; }
    for (let i = c; i < out.length; i += 4) out[i] = lut[out[i]];
  }
  for (let i = 0; i < out.length; i += 4) if (!out[i + 3]) { out[i] = bd[i]; out[i + 1] = bd[i + 1]; out[i + 2] = bd[i + 2]; out[i + 3] = 255; }
  return { img: { w, h, data: out }, ok: true, move: mv, good };
}
// Zone où une fléchette plantée peut apparaître : la cible et ce qui dépasse devant. Le reste de la pièce est ignoré.
export function makeRoi(cal, w, h, r = 205, z = 175) {
  const P = []; for (let a = 0; a < 360; a += 6) { const [x, y] = polar(r, a); P.push(project(cal, x, y), project3(cal, x, y, z)); }
  P.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const hf = (L) => { const H = []; for (const p of L) { while (H.length > 1 && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p); } H.pop(); return H; }; const H = [...hf(P), ...hf([...P].reverse())];
  const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) { const xs = []; H.forEach((a, i) => { const b = H[(i + 1) % H.length]; if (a[1] <= y !== b[1] <= y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])); }); if (xs.length > 1) for (let x = Math.max(0, Math.ceil(Math.min(...xs))); x <= Math.min(w - 1, Math.max(...xs)); x++) m[y * w + x] = 1; } return m;
}

// ---------- surveillance du mouvement ----------
export function motion(a, b) { // deux petites images en gris (Uint8Array) : part de pixels qui bougent
  let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 14) n++; return n / a.length;
}
