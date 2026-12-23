// Le calcul tourne ici, à part, pour ne jamais bloquer la caméra ni l'écran.
import { detect, register, makeBase, makeRoi, makeCal } from './engine.js?v=5';
let base = null; let cal = null; let roi = null; let occ = null; let last = null; const im = new Map();
const plausible = (r) => r.kind === 'dart' && r.len3 >= 75 && r.len3 <= 260 && r.dev < 1;
const ops = {
  base({ id, img, c }) { cal = makeCal(c.H, c.k, c.cam); roi = makeRoi(cal, img.w, img.h); base = makeBase(img, cal); occ = null; im.clear(); im.set(id, img); return {}; },
  load({ id, img }) { const r = register(base, img); if (r.ok) im.set(id, r.img); return { ok: r.ok, move: r.move, good: r.good }; },
  detect({ a, b, tipRatio, useOcc }) { const r = detect(im.get(a), im.get(b), cal, { roi, tipRatio, occ: useOcc ? occ : null }); last = r.mask; const { mask, ...o } = r; if (o.kind === 'dart' && !plausible(o)) return { kind: 'none', area: o.area, odd: true }; return o; },
  commit() { if (!occ) occ = new Uint8Array(last.length); for (let i = 0; i < last.length; i++) if (last[i]) occ[i] = 1; return {}; },
  clear() { occ = null; return {}; },
  get({ id }) { const i = im.get(id); return i ? { img: { w: i.w, h: i.h, data: new Uint8ClampedArray(i.data) } } : {}; },
  keep({ ids }) { for (const k of im.keys()) if (!ids.includes(k)) im.delete(k); return {}; },
};
onmessage = ({ data }) => { try { postMessage({ n: data.n, r: ops[data.op](data) }); } catch (e) { postMessage({ n: data.n, err: String(e && e.message) }); } };
