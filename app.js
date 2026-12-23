import { calibrate, detect, project, unproject, makeCal } from './engine.js?v=5';
import { MARKS, ORDER, R, polar, hitTest, label, spoken, score, same } from './board.js?v=5';
import { findBoard } from './finder.js?v=5';
import * as db from './store.js?v=5';

const $ = (id) => document.getElementById(id); const video = $('video');
const show = (id) => { for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id; };
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem('oc_' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('oc_' + k, JSON.stringify(v)); } catch { /* tant pis */ } } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- caméra ----------
let stream = null; let lock = null;
let wantHigh = ls.get('high', true); let reopening = false;
async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam');
  if (stream && stream.active && stream.getVideoTracks()[0]?.readyState === 'live') return;
  stream?.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: wantHigh ? 3840 : 1920 }, height: { ideal: wantHigh ? 2160 : 1080 } } });
  video.srcObject = stream; await video.play(); for (let i = 0; i < 40 && !video.videoWidth; i++) await sleep(50); beat.t = Date.now();
}
// La vidéo est affichée telle quelle sous l'interface : cachée, l'iPhone finit par la geler.
function place(el, crop) {
  if (!el || !video.videoWidth) { video.className = 'off'; return; } video.className = ''; const b = el.getBoundingClientRect(); const W = video.videoWidth; const H = video.videoHeight; const c = crop || { x: 0, y: 0, w: W, h: H }; const k = Math.min(b.width / c.w, b.height / c.h); const L = b.left + (b.width - c.w * k) / 2; const T = b.top + (b.height - c.h * k) / 2;
  Object.assign(video.style, { width: `${W * k}px`, height: `${H * k}px`, left: `${L - c.x * k}px`, top: `${T - c.y * k}px`, clipPath: `inset(${c.y * k}px ${(W - c.x - c.w) * k}px ${(H - c.y - c.h) * k}px ${c.x * k}px)` });
}
// Chien de garde : si plus aucune image n'arrive, on relance la caméra tout seul.
const beat = { t: 0, v: -1, n: 0, frames: 0 };
const count = () => { beat.frames++; video.requestVideoFrameCallback(count); }; const rvfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype; if (rvfc) video.requestVideoFrameCallback(count);
setInterval(async () => {
  if (!stream || document.hidden || reopening || ($('play').hidden && $('calib').hidden)) { beat.t = Date.now(); return; }
  const tk = stream.getVideoTracks()[0]; const dead = !tk || tk.readyState !== 'live'; const v = rvfc ? beat.frames : video.currentTime;
  if (!dead && !tk.muted && !video.paused && v !== beat.v) { beat.v = v; beat.t = Date.now(); return; }
  const dt = Date.now() - beat.t; if (video.paused) video.play().catch(() => {}); if (!dead && dt < 2500) return;
  reopening = true; beat.n++; note('caméra figée, relance'); if (!$('play').hidden) say('Caméra figée, je la relance…');
  try { stream.getTracks().forEach((t) => t.stop()); stream = null; if (beat.n >= 3 && $('play').hidden) { wantHigh = false; ls.set('high', false); } await openCamera(); G.prev = null; G.dirty = true; if (!$('play').hidden) { place($('viewWrap'), G.crop); say('Caméra relancée'); } } catch { say('La caméra ne répond plus : reviens à l\'accueil et rouvre-la'); } beat.t = Date.now(); reopening = false;
}, 700);
async function awake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('play').hidden) { awake(); video.play().catch(() => {}); G.prev = null; } });

$('start').onclick = async () => {
  $('homeErr').textContent = ''; try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* pas de voix */ }
  try { await openCamera(); awake(); startCalib(); } catch (e) {
    $('homeErr').textContent = e.name === 'NotAllowedError' ? "Accès à la caméra refusé. Sur iPhone : Réglages, puis Chrome (ou Safari), et autorise l'appareil photo. Recharge ensuite la page."
      : e.name === 'NotFoundError' || e.message === 'nocam' ? 'Aucune caméra trouvée sur cet appareil.' : `La caméra ne s'ouvre pas (${e.name}). Ferme les autres applis qui l'utilisent et réessaie.`;
  }
};

// ---------- calibration ----------
const C = { shot: null, taps: [], res: null, live: 0, zoom: null }; const cc = $('calCanvas'); const cx = cc.getContext('2d');
const fc = document.createElement('canvas'); const fg = fc.getContext('2d', { willReadFrequently: true });
function seek(src, W, H) { // reconnaissance sur une image réduite ; repères rendus en pixels de la vidéo
  const f = Math.min(1, 700 / Math.max(W, H)); fc.width = Math.round(W * f); fc.height = Math.round(H * f); fg.imageSmoothingQuality = 'high'; fg.drawImage(src, 0, 0, fc.width, fc.height); const im = fg.getImageData(0, 0, fc.width, fc.height);
  const r = findBoard({ w: fc.width, h: fc.height, data: im.data }, { cx: fc.width / 2, cy: fc.height / 2, s: Math.max(fc.width, fc.height) / 2 }); return r && r.turns.map((t) => ({ q: t.q, marks: t.marks.map(([x, y]) => [x / f, y / f]), cal: t.cal, f }));
}
function startCalib() {
  G.on = false; G.run = (G.run || 0) + 1; show('calib'); C.shot = null; C.taps = []; C.res = null; C.turns = null; C.seen = null; C.zoom = null; C.id = (C.id || 0) + 1; const id = C.id; row(1); $('calShot').disabled = true; $('calMsg').textContent = 'Je cherche la cible… Elle doit être vide, entière dans l\'image, et vue de biais.';
  const loop = () => { if (C.shot || $('calib').hidden || id !== C.id) return; if (video.videoWidth) {
    const W = video.videoWidth; const H = video.videoHeight; const cw = Math.min(1280, W); const ch = Math.round((cw * H) / W); if (cc.width !== cw || cc.height !== ch) { cc.width = cw; cc.height = ch; } place($('calWrap')); cx.clearRect(0, 0, cc.width, cc.height); const k = cc.width / W;
    if (Date.now() - (C.last || 0) > 350) { C.last = Date.now(); const t = seek(video, W, H); C.miss = t ? 0 : (C.miss || 0) + 1; if (t) C.seen = t; else if (C.miss > 2) C.seen = null; const on = !!C.seen; $('calShot').disabled = !on; const msg = on ? 'Cible trouvée ! Pose le téléphone sur son pied, lâche-le, puis appuie sur Calibrer.' : 'Je cherche la cible… Elle doit être vide, entière dans l\'image, et vue de biais.'; if ($('calMsg').textContent !== msg) $('calMsg').textContent = msg; }
    if (C.seen) { const t = C.seen[0]; overlay(t.cal, ([x, y]) => [(x / t.f) * k, (y / t.f) * k]); }
  } setTimeout(loop, 90); }; loop();
}
function overlay(cal, map) { wires(cx, cal, map, '#c8f031', 2); const u = cc.width / (cc.getBoundingClientRect().width || cc.width); const [x, y] = map(project(cal, ...polar(197, 0))); cx.font = `800 ${20 * u}px -apple-system,system-ui,sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.lineWidth = 5 * u; cx.strokeStyle = '#000'; cx.strokeText('20', x, y); cx.fillStyle = '#c8f031'; cx.fillText('20', x, y); cx.textBaseline = 'alphabetic'; }
$('calBack').onclick = () => show('home'); $('recal').onclick = startCalib; $('calRedo').onclick = startCalib;
const freeze = () => { const s = document.createElement('canvas'); s.width = video.videoWidth; s.height = video.videoHeight; s.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0); return s; };
$('calShot').onclick = async () => { // on laisse les vibrations du doigt se calmer avant de prendre l'image
  $('calShot').disabled = true; const id = C.id; await sleep(900); if (id !== C.id || $('calib').hidden) return; const s = freeze(); const t = seek(s, s.width, s.height); if (!t) { $('calMsg').textContent = "J'ai perdu la cible, je recommence."; return; }
  C.shot = s; C.turns = t; C.taps = t[0].marks; row(2); snap(); drawCal();
};
const manual = () => { if (!C.shot) { if (!video.videoWidth) return; C.shot = freeze(); } C.taps = []; C.res = null; C.turns = null; $('calOk').disabled = true; row(2); askTap(); drawCal(); };
$('calHand').onclick = manual; $('calHand2').onclick = manual;
$('calTurn').onclick = () => { if (!C.turns) return; const ord = [...C.turns].sort((a, b) => a.q - b.q); const i = ord.findIndex((t) => t.marks === C.taps); C.taps = ord[(i + 1) % ord.length].marks; snap(); drawCal(); };
const row = (n) => { $('calWrap').classList.toggle('frozen', n !== 1); for (const i of [1, 2, 3]) $('calRow' + i).hidden = i !== n; $('calRow4').hidden = n !== 2 || !C.turns; };
const askTap = () => { $('calMsg').textContent = `Repère ${C.taps.length + 1} sur 4 : bord extérieur du double, ${MARKS[C.taps.length].name}. Touche à peu près l'endroit, je zoome.`; };
// zone utile : la cible, plus la place pour les fléchettes qui dépassent
function cropFor(taps, W, H) {
  const xs = taps.map((t) => t[0]); const ys = taps.map((t) => t[1]); const x0 = Math.min(...xs); const x1 = Math.max(...xs); const y0 = Math.min(...ys); const y1 = Math.max(...ys);
  const m = 0.26 * Math.max(x1 - x0, y1 - y0); const x = Math.max(0, Math.floor(x0 - m)); const y = Math.max(0, Math.floor(y0 - m)); const w = Math.min(W, Math.ceil(x1 + m)) - x; const h = Math.min(H, Math.ceil(y1 + m)) - y;
  const k = Math.min(1, 1350 / Math.max(w, h)); return { x, y, w, h, k, ow: Math.round(w * k), oh: Math.round(h * k) };
}
function snap() {
  const s = C.shot; const c = cropFor(C.taps, s.width, s.height); const o = document.createElement('canvas'); o.width = c.ow; o.height = c.oh; const q = o.getContext('2d', { willReadFrequently: true }); q.imageSmoothingQuality = 'high'; q.drawImage(s, c.x, c.y, c.w, c.h, 0, 0, c.ow, c.oh);
  const im = q.getImageData(0, 0, c.ow, c.oh); const cam = { cx: (s.width / 2 - c.x) * c.k, cy: (s.height / 2 - c.y) * c.k, s: (Math.max(s.width, s.height) / 2) * c.k };
  const r = calibrate({ w: c.ow, h: c.oh, data: im.data }, C.taps.map(([x, y]) => [(x - c.x) * c.k, (y - c.y) * c.k]), MARKS.map((m) => m.at), cam);
  C.res = r && r.rms < 1.6 ? { ...r, crop: c, img: { w: c.ow, h: c.oh, data: im.data } } : null; $('calOk').disabled = !C.res;
  if (!C.res) { $('calMsg').textContent = `Je n'arrive pas à suivre les fils. ${C.turns ? 'Essaie avec plus de lumière, ou à la main.' : 'Touche un repère pour le corriger, ou refais la photo avec plus de lumière.'}`; return false; }
  const N = r.cal.pose.N; const t = r.cal.pose.t; const ang = (Math.acos(Math.min(1, Math.abs((N[0] * t[0] + N[1] * t[1] + N[2] * t[2]) / (Math.hypot(...t) * Math.hypot(...N))))) * 180) / Math.PI; C.res.angle = ang;
  const [a, b] = [project(r.cal, -170, 0), project(r.cal, 170, 0)]; const px = Math.hypot(a[0] - b[0], a[1] - b[1]) / c.k; const tips = [];
  if (ang < 22) tips.push('tu es trop de face, décale-toi'); if (ang > 58) tips.push('angle trop rasant'); if (px < 520) tips.push('rapproche le téléphone');
  $('calMsg').textContent = `Le 20 est au bon endroit et les traits suivent les fils ? Précision ${r.rms.toFixed(1).replace('.', ',')} mm, angle ${Math.round(ang)}°${tips.length ? `. Conseil : ${tips.join(', ')}.` : ', parfait.'}`; return true;
}
function wires(g, cal, map, color, lw) {
  g.strokeStyle = color; g.lineWidth = lw; const line = (pts) => { g.beginPath(); pts.forEach((p, i) => { const [x, y] = map(project(cal, ...p)); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); };
  for (const r of Object.values(R)) line(Array.from({ length: 73 }, (_, i) => polar(r, i * 5))); for (let i = 0; i < 20; i++) line([polar(R.outerBull, i * 18 + 9), polar(R.doubleOut, i * 18 + 9)]);
}
function drawCal() {
  const s = C.shot; if (!s) return; if (C.zoom) { drawZoom(); return; }
  cc.width = Math.min(1600, s.width); cc.height = Math.round((cc.width * s.height) / s.width); const k = cc.width / s.width; cx.drawImage(s, 0, 0, cc.width, cc.height);
  if (C.res) { const c = C.res.crop; overlay(C.res.cal, ([x, y]) => [(x / c.k + c.x) * k, (y / c.k + c.y) * k]); }
  const u = cc.width / (cc.getBoundingClientRect().width || cc.width);
  if (!C.turns) C.taps.forEach(([x, y], i) => { cx.beginPath(); cx.arc(x * k, y * k, 9 * u, 0, 7); cx.lineWidth = 2.5 * u; cx.strokeStyle = '#ff4fd8'; cx.stroke(); cx.font = `700 ${15 * u}px -apple-system,system-ui,sans-serif`; cx.textAlign = 'center'; cx.lineWidth = 4 * u; cx.strokeStyle = '#000'; cx.strokeText(i + 1, x * k, y * k - 14 * u); cx.fillStyle = '#fff'; cx.fillText(i + 1, x * k, y * k - 14 * u); });
}
// Visée : l'image zoomée glisse sous une croix fixe. Pas d'appui long, le doigt ne cache rien.
function drawZoom() {
  const s = C.shot; const b = $('calWrap').getBoundingClientRect(); const d = Math.min(2, devicePixelRatio || 1); cc.width = Math.round(b.width * d); cc.height = Math.round(b.height * d);
  const z = C.zoom; z.px = s.width / 9 / Math.min(b.width, b.height); const w = b.width * z.px; const h = b.height * z.px; cx.fillStyle = '#000'; cx.fillRect(0, 0, cc.width, cc.height);
  const q = cc.width / w; cx.drawImage(s, 0, 0, s.width, s.height, -(z.x - w / 2) * q, -(z.y - h / 2) * q, s.width * q, s.height * q);
  const X = cc.width / 2; const Y = cc.height / 2; for (const [col, lw] of [['#000', 5], ['#ff4fd8', 2.5]]) { cx.strokeStyle = col; cx.lineWidth = lw * d; cx.beginPath(); for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { cx.moveTo(X + i * 7 * d, Y + j * 7 * d); cx.lineTo(X + i * 46 * d, Y + j * 46 * d); } cx.stroke(); }
}
function openZoom(i, x, y) { C.zoom = { i, x, y }; row(3); $('calMsg').textContent = `Repère ${i + 1} sur 4 : bord extérieur du double, ${MARKS[i].name}. Fais glisser l'image pour amener ce croisement au centre de la croix.`; drawCal(); }
let pan = null; const clampTo = (v, m) => Math.max(0, Math.min(m, v));
cc.onpointerdown = (e) => {
  if (!C.shot || pan || C.turns) return; if (C.zoom) { pan = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { cc.setPointerCapture(e.pointerId); } catch { /* rien */ } return; }
  const b = cc.getBoundingClientRect(); const k = C.shot.width / b.width; const x = (e.clientX - b.left) * k; const y = (e.clientY - b.top) * k; const near = C.taps.findIndex((t) => Math.hypot(t[0] - x, t[1] - y) < 24 * k);
  if (near >= 0) openZoom(near, ...C.taps[near]); else if (C.taps.length < 4) openZoom(C.taps.length, x, y);
};
cc.onpointermove = (e) => { if (!pan || !C.zoom || e.pointerId !== pan.id) return; C.zoom.x = clampTo(C.zoom.x - (e.clientX - pan.x) * C.zoom.px, C.shot.width); C.zoom.y = clampTo(C.zoom.y - (e.clientY - pan.y) * C.zoom.px, C.shot.height); pan.x = e.clientX; pan.y = e.clientY; drawZoom(); };
cc.onpointerup = cc.onpointercancel = () => { pan = null; };
function closeZoom() { C.zoom = null; pan = null; row(2); if (C.taps.length === 4) { if (!C.res) snap(); else $('calOk').disabled = false; } else askTap(); drawCal(); }
$('calSet').onclick = () => { const { i, x, y } = C.zoom; C.taps[i] = [x, y]; C.res = null; closeZoom(); };
$('calUnzoom').onclick = closeZoom;
// Safari : pas de sélection, de menu, de défilement ni de zoom de page pendant la visée
for (const t of ['touchstart', 'touchmove']) $('calWrap').addEventListener(t, (e) => e.preventDefault(), { passive: false });
for (const t of ['contextmenu', 'selectstart', 'gesturestart', 'dblclick']) document.addEventListener(t, (e) => { if (!$('calib').hidden) e.preventDefault(); });
window.addEventListener('resize', () => { if (!$('calib').hidden) drawCal(); });
$('calOk').onclick = () => { G.cal = C.res.cal; G.shot = C.res.img; G.crop = C.res.crop; G.vw = C.shot.width; C.shot = null; startPlay(); };

// ---------- partie ----------
const G = { on: false, darts: [], ghosts: [], ratios: ls.get('ratios', []), log: [] };
const work = document.createElement('canvas'); const wg = work.getContext('2d', { willReadFrequently: true }); const tiny = document.createElement('canvas'); const tg = tiny.getContext('2d', { willReadFrequently: true });
const view = $('view'); const vg = view.getContext('2d');
const wk = new Worker('worker.js?v=5', { type: 'module' }); const wait = new Map(); let wn = 0; let ids = 0;
wk.onmessage = ({ data }) => { const p = wait.get(data.n); wait.delete(data.n); if (data.err) p.ko(new Error(data.err)); else p.ok(data.r); }; wk.onerror = (e) => { for (const p of wait.values()) p.ko(new Error(e.message || 'worker')); wait.clear(); };
const ask = (op, o = {}, tr = []) => new Promise((ok, ko) => { const n = ++wn; wait.set(n, { ok, ko }); wk.postMessage({ n, op, ...o }, tr); });
const note = (t) => { G.log = [...G.log, { t: Date.now(), m: t }].slice(-60); };
async function grab(n = 4) { // moyenne de quelques images : beaucoup moins de bruit
  const c = G.crop; if (work.width !== c.ow || work.height !== c.oh) { work.width = c.ow; work.height = c.oh; } wg.imageSmoothingQuality = 'high'; if (!G.acc || G.acc.length !== c.ow * c.oh * 4) G.acc = new Uint16Array(c.ow * c.oh * 4); const acc = G.acc.fill(0);
  for (let i = 0; i < n; i++) { wg.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, c.ow, c.oh); const d = wg.getImageData(0, 0, c.ow, c.oh).data; for (let j = 0; j < d.length; j++) acc[j] += d[j]; await sleep(34); }
  const out = new Uint8ClampedArray(acc.length); for (let j = 0; j < out.length; j++) out[j] = acc[j] / n; return { w: c.ow, h: c.oh, data: out };
}
async function take() { const img = await grab(); const id = ++ids; const r = await ask('load', { id, img }, [img.data.buffer]); return { id, ...r }; }
const tidy = () => ask('keep', { ids: [G.empty, G.ref, ...[...G.darts, ...G.ghosts].flatMap((d) => [d.before, d.after])] });
function small() { const c = G.crop; const w = 200; const h = Math.round((w * c.h) / c.w); if (tiny.width !== w || tiny.height !== h) { tiny.width = w; tiny.height = h; } tg.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, w, h); const d = tg.getImageData(0, 0, w, h).data; const o = new Uint8Array(w * h); for (let i = 0; i < o.length; i++) o[i] = (d[i * 4] + 2 * d[i * 4 + 1] + d[i * 4 + 2]) >> 2; return o; }
// part de l'image qui bouge, sur la cible seulement, sans compter une variation générale de lumière
function moved(a, b) { const m = G.zone; let s = 0; let k = 0; for (let i = 0; i < a.length; i++) if (m[i]) { s += b[i] - a[i]; k++; } s /= k; let n = 0; for (let i = 0; i < a.length; i++) if (m[i] && Math.abs(b[i] - a[i] - s) > 16) n++; return n / k; }
const say = (t) => { if (t !== G.status) note(t); G.status = t; $('status').textContent = t; };
let voiceOn = ls.get('voice', true); const vb = () => $('voice').setAttribute('aria-pressed', voiceOn); vb();
$('voice').onclick = () => { voiceOn = !voiceOn; ls.set('voice', voiceOn); vb(); };
function speak(t) { if (!voiceOn) return; try { const u = new SpeechSynthesisUtterance(t); u.lang = 'fr-FR'; u.rate = 1.1; speechSynthesis.speak(u); } catch { /* pas de voix */ } }
const ratio = () => { const r = G.ratios; return r.length >= 5 ? [...r].sort((a, b) => a - b)[r.length >> 1] : 0; };
const READY = 'Prêt, à toi de lancer';

async function startPlay() {
  show('play'); place($('viewWrap'), G.crop); view.width = Math.min(900, G.crop.ow); view.height = Math.round((view.width * G.crop.oh) / G.crop.ow); G.run = (G.run || 0) + 1; const run = G.run; G.on = false; G.darts = []; G.ghosts = []; render(); say('Je regarde la cible vide…'); await sleep(300);
  const w = 200; const h = Math.round((w * G.crop.h) / G.crop.w); const k = G.crop.ow / w; G.zone = new Uint8Array(w * h); // zone surveillée : la cible
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [X, Y] = unproject(G.cal, x * k, y * k); G.zone[y * w + x] = X * X + Y * Y < 205 * 205 ? 1 : 0; }
  const s = G.shot; await ask('base', { id: 0, img: { ...s, data: new Uint8ClampedArray(s.data) }, c: { H: G.cal.H, k: G.cal.k, cam: G.cal.cam } }); if (run !== G.run) return;
  let id = 0; for (let i = 0; !id; i++) { // la référence doit ressembler à la photo validée : pas de main ni de passant dedans
    const c = await take(); if (run !== G.run) return; if (c.ok) { const d = await ask('detect', { a: 0, b: c.id }); if (run !== G.run) return; if (d.area < 160 || (i > 14 && d.kind === 'none')) { id = c.id; break; } }
    if (i > 1) say('Dégage la cible, je prends l\'image de départ'); await sleep(400);
  }
  G.empty = G.ref = id; G.prev = null; G.on = true; G.state = 'jeu'; G.calm = 0; G.lost = 0; G.dirty = false; say(READY); tick(run); paint();
}
$('quit').onclick = () => { G.on = false; G.run++; lock?.release?.().catch(() => {}); stream?.getTracks().forEach((t) => t.stop()); stream = null; place(null); show('home'); };
window.addEventListener('resize', () => { if (!$('play').hidden) place($('viewWrap'), G.crop); });

function paint() { // seulement les traits et les scores : la vidéo est dessous
  const k = view.width / G.crop.ow; vg.clearRect(0, 0, view.width, view.height); wires(vg, G.cal, ([x, y]) => [x * k, y * k], 'rgba(200,240,49,.3)', 1);
  vg.font = '700 26px -apple-system,system-ui,sans-serif'; vg.textAlign = 'center';
  for (const d of G.darts) if (d.tip && d.hit) { const [x, y] = [d.tip[0] * k, d.tip[1] * k]; vg.lineWidth = 3; vg.strokeStyle = '#ff4fd8'; vg.beginPath(); vg.arc(x, y, 9, 0, 7); vg.stroke(); const ty = y > 50 ? y - 16 : y + 36; vg.lineWidth = 6; vg.strokeStyle = '#000'; vg.strokeText(label(d.hit), x, ty); vg.fillStyle = '#fff'; vg.fillText(label(d.hit), x, ty); }
}
async function tick(run) {
  let busy = 0;
  while (run === G.run) {
    await sleep(110); if (!G.on || document.hidden || reopening || video.readyState < 2) continue;
    if (video.videoWidth !== G.vw) { say('L\'image a changé de format : recalibre'); continue; }
    const s = small(); if (!G.prev) { G.prev = s; continue; }
    const m = moved(G.prev, s); G.prev = s; if (m > 0.004) { G.calm = 0; G.dirty = true; if (!busy) busy = Date.now(); if (Date.now() - busy > 6000 && G.state === 'jeu') { say('Ça bouge devant la cible, j\'attends'); } continue; } busy = 0;
    if (!G.dirty) { if ((G.state === 'jeu' && !G.darts.length && Date.now() - (G.fresh || 0) > 12000) || (G.lost && Date.now() - G.lost > 1500)) G.dirty = true; else continue; }
    if (++G.calm < 3) continue; G.dirty = false; G.fresh = Date.now(); try { await look(run); } catch (e) { note(`erreur ${e.message}`); say('Petit raté, je continue'); }
  }
}
async function look(run) {
  const t0 = performance.now(); const cur = await take(); if (run !== G.run) return; if (moved(G.prev, small()) > 0.004) { G.dirty = true; G.calm = 0; return; }
  if (!cur.ok) { await lostBoard(run, cur); return; }
  const real = G.darts.some((d) => d.tip);
  let area = 0; if (real || G.state === 'attente' || G.state === 'pause') { // les fléchettes ont-elles été retirées ?
    const e = await ask('detect', { a: G.empty, b: cur.id }); area = e.area; if (e.area < 160) { if (G.state === 'pause') { G.empty = G.ref = cur.id; found(); } else cleared(cur.id); return; }
    if (G.state === 'attente' || G.state === 'pause') { found(); return; }
    if (e.area < (G.areaE || 0) - 70) { G.state = 'retrait'; found(); say('Tu retires les fléchettes…'); return; }
    if (G.state === 'retrait') { if (e.kind === 'big') return; G.state = 'jeu'; }
  }
  const opt = { a: G.ref, tipRatio: ratio(), useOcc: true }; let r = await ask('detect', { ...opt, b: cur.id }); if (run !== G.run) return;
  if (r.kind === 'big') { await lostBoard(run, cur, true); return; } found();
  if (r.kind === 'none') { if (!real) G.empty = cur.id; if (r.odd) { await odd('forme bizarre', { area: r.area }); } G.ref = cur.id; if (r.odd) note(`ignoré, pas une fléchette (${Math.round(r.area)} mm²)`); if (G.darts.length < 3 && G.state === 'jeu') say(G.darts.length ? `Fléchette ${G.darts.length + 1}` : READY); tidy(); return; }
  if (G.darts.length >= 3) return; let after = cur.id;
  if (!r.hit.mult || r.guessed || r.len3 > 220 || r.dev > 0.6) { // lecture douteuse : elle doit se confirmer sur une deuxième image
    await sleep(250); const c2 = await take(); if (run !== G.run) return; const r2 = c2.ok ? await ask('detect', { ...opt, b: c2.id }) : { kind: 'none' }; if (run !== G.run) return;
    if (r2.kind !== 'dart' || Math.hypot(r2.x - r.x, r2.y - r.y) > 10) { note(`non confirmée : ${label(r.hit)}`); await odd('non confirmée', { hit: r.hit, tip: r.tip }); G.dirty = true; G.calm = 0; if ((G.doubt = (G.doubt || 0) + 1) > 3) { G.doubt = 0; if (c2.ok) G.ref = c2.id; } return; } r = r2; after = c2.id;
  }
  G.doubt = 0; await ask('commit'); const before = G.ref; G.ref = after; G.areaE = area || r.area; if (r.ratio && r.sure > 0.35) { G.ratios = [...G.ratios, r.ratio].slice(-40); ls.set('ratios', G.ratios); }
  G.darts.push({ hit: r.hit, got: r.hit, tip: r.tip, xy: [r.x, r.y], sure: r.sure, guessed: r.guessed, near: r.near.slice(0, 5), before, after, ratio: ratio(), ms: Math.round(performance.now() - t0) }); note(`lue ${label(r.hit)} len ${r.len3} dev ${r.dev.toFixed(2)}`); speak(spoken(r.hit)); tidy();
  if (G.darts.length === 3) { say(testing() ? 'Vérifie, puis retire tes fléchettes' : 'Volée finie, retire tes fléchettes'); setTimeout(() => speak(String(total())), 250); } else say(`Fléchette ${G.darts.length + 1}`); render();
}
const found = () => { G.lost = 0; };
// L'image ne colle plus du tout : quelqu'un devant, ou téléphone vraiment déplacé. On ne crie pas tout de suite, on essaie de se recaler.
async function lostBoard(run, cur, seenBoard) {
  if (!G.lost) { G.lost = Date.now(); G.tries = 0; note(`cible perdue (décalage ${Math.round(cur.move)} px, accord ${Math.round(cur.good * 100)} %)`); await odd(seenBoard ? 'image très différente' : 'cible perdue', { move: cur.move, good: cur.good }); return; }
  G.lost = Date.now(); G.tries++;
  if (seenBoard) { if (!G.darts.length && G.tries >= 2) { G.empty = G.ref = cur.id; ask('clear'); found(); say(READY); note('nouvelle référence'); } else if (G.tries >= 2) say('L\'image a beaucoup changé : si tout est normal, valide la volée'); return; }
  if (G.darts.length) { say('Je ne reconnais plus la cible : retire les fléchettes, corrige si besoin et valide'); return; }
  if (G.tries < 2) { say('Je cherche la cible…'); return; }
  const s = freeze(); const t = seek(s, s.width, s.height); if (run !== G.run) return; if (!t) { say('Je ne vois plus la cible en entier'); return; }
  C.shot = s; C.turns = t; const old = MARKS.map((m) => project(G.cal, ...m.at)).map(([x, y]) => [x / G.crop.k + G.crop.x, y / G.crop.k + G.crop.y]); const far = (q) => q.marks.reduce((a, p, i) => a + Math.hypot(p[0] - old[i][0], p[1] - old[i][1]), 0); C.taps = [...t].sort((a, b) => far(a) - far(b))[0].marks; const ok = snap(); C.shot = null; C.turns = null; if (!ok || C.res.rms > 0.9) { say('Je ne vois plus bien la cible'); return; }
  G.cal = C.res.cal; G.shot = C.res.img; G.crop = C.res.crop; G.vw = s.width; note('téléphone déplacé, recalé'); startPlay();
}
const testing = () => $('test').checked; const total = () => G.darts.reduce((a, d) => a + (d.hit ? score(d.hit) : 0), 0);
function cleared(id) { found(); if (G.state !== 'attente' && testing() && G.darts.length) { G.empty = G.ref = id; G.state = 'pause'; say('Vérifie la volée, puis valide'); } else fresh(id); }
function fresh(id) { G.empty = G.ref = id; ask('clear'); G.darts = []; G.ghosts = []; G.areaE = 0; G.state = 'jeu'; found(); say(READY); render(); tidy(); }
$('next').onclick = async () => {
  if (!G.on) return; G.on = false; const list = [...G.darts, ...G.ghosts]; const clean = G.state === 'pause' || !G.darts.some((d) => d.tip); say('Un instant…');
  try { if (list.length && (testing() || list.some(wrong))) await record(list); } catch (e) { console.error(e); alert("Je n'ai pas pu enregistrer cette volée (stockage plein ?). Exporte puis efface les résultats."); }
  G.darts = []; G.ghosts = []; G.areaE = 0; ask('clear'); if (clean) { G.state = 'jeu'; G.ref = G.empty; say(READY); } else { G.state = 'attente'; say('Retire les fléchettes'); }
  render(); tidy(); G.prev = null; G.dirty = true; G.calm = 0; G.on = true;
};
$('test').checked = ls.get('test', true); $('test').onchange = () => { ls.set('test', testing()); render(); };

function render() {
  $('slots').replaceChildren(...[0, 1, 2].map((i) => {
    const d = G.darts[i]; const b = document.createElement('button'); b.className = 'slot'; if (!d) { b.classList.add('empty'); b.disabled = true; b.textContent = String(i + 1); return b; }
    const t = document.createElement('b'); t.textContent = d.hit ? label(d.hit) : '–'; const s = document.createElement('small'); const fixed = !same(d.hit, d.got);
    s.textContent = fixed ? (d.hit ? 'corrigé' : 'annulée') : d.guessed ? 'pointe devinée' : d.sure < 0.35 ? 'à vérifier' : 'sûr'; if (fixed) b.classList.add('fixed'); else if (d.guessed || d.sure < 0.35) b.classList.add('warn');
    b.append(t, s); b.onclick = () => openFix(i); return b;
  }));
  if (G.crop && !$('play').hidden) paint();
  $('total').textContent = G.darts.length ? `Total ${total()}` : ''; $('next').textContent = testing() && G.darts.length ? 'Valider la volée' : 'Volée suivante'; $('add').disabled = G.darts.length >= 3;
}

// ---------- correction ----------
let fixI = -1;
function openFix(i) {
  fixI = i; const d = G.darts[i]; $('fixTitle').textContent = d ? `Fléchette ${i + 1} : ${d.hit ? label(d.hit) : 'annulée'}` : 'Quelle fléchette ai-je ratée ?'; $('fixDel').hidden = !d;
  const opts = d ? [d.got, ...d.near].filter((h, k, a) => h && !same(h, d.hit) && a.findIndex((q) => same(q, h)) === k) : []; $('fixNear').replaceChildren(...opts.map((h) => { const b = document.createElement('button'); b.textContent = label(h); b.onclick = () => setFix(h); return b; })); $('fix').showModal();
}
function setFix(h) { if (fixI < G.darts.length) { if (h) G.darts[fixI].hit = h; else { const [d] = G.darts.splice(fixI, 1); d.hit = null; G.ghosts.push(d); if (!G.darts.length && G.state === 'jeu') { G.empty = G.ref; ask('clear'); } say(G.darts.length ? `Fléchette ${G.darts.length + 1}` : READY); } } else if (h) G.darts.push({ hit: h, got: null, tip: null, sure: 1, near: [], before: G.ref, after: G.ref }); $('fix').close(); render(); }
$('add').onclick = () => openFix(G.darts.length); $('fixClose').onclick = () => $('fix').close(); $('fixOut').onclick = () => setFix({ seg: 0, mult: 0 });
$('fixDel').onclick = () => { const d = G.darts[fixI]; if (d.got) setFix(null); else { G.darts.splice(fixI, 1); $('fix').close(); render(); } };
(function board() {
  const NS = 'http://www.w3.org/2000/svg'; const add = (n, a, h) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (h) { e.onclick = () => setFix(h); e.setAttribute('aria-label', label(h)); } $('fixBoard').append(e); return e; };
  // anneaux élargis pour le doigt
  const z = [[24, 88, 1], [88, 114, 3], [114, 148, 1], [148, 172, 2]];
  ORDER.forEach((seg, i) => { const a = i * 18; z.forEach(([r0, r1, mult]) => { const p = [polar(r0, a - 9), polar(r1, a - 9), polar(r1, a + 9), polar(r0, a + 9)].map((q) => q.map((v) => v.toFixed(1))); const e = i % 2 === 0; add('path', { d: `M${p[0]}L${p[1]}A${r1} ${r1} 0 0 1 ${p[2]}L${p[3]}A${r0} ${r0} 0 0 0 ${p[0]}Z`, fill: mult === 1 ? (e ? '#1d1f24' : '#d8ccab') : e ? '#c33434' : '#23824c' }, { seg, mult }); }); const [x, y] = polar(181, a); add('text', { x, y }).textContent = seg; });
  add('circle', { r: 24, fill: '#23824c' }, { seg: 25, mult: 1 }); add('circle', { r: 11, fill: '#c33434' }, { seg: 25, mult: 2 });
})();

// ---------- incidents : l'image est gardée même si aucune fléchette n'est comptée ----------
let oddAt = 0;
async function odd(kind, extra = {}) {
  if (Date.now() - oddAt < 4000 || !G.crop || !work.width) return; oddAt = Date.now();
  try { const id = Date.now(); const image = `souci_${id.toString(36)}`; const blob = await new Promise((ok) => work.toBlob(ok, 'image/jpeg', 0.92)); if (!blob) return; await db.putFrame(image, blob); const ref = G.ref ? await saveIm(G.ref).catch(() => null) : null; await db.putOdd({ id, kind, image, ref, cal: { H: G.cal.H, k: G.cal.k, cam: G.cal.cam }, w: work.width, h: work.height, state: G.state, ...extra, log: G.log.slice(-8) }); } catch (e) { note(`incident non gardé ${e.message}`); }
}

// ---------- mode test : enregistrement, résultats, export ----------
const toBlob = (im) => new Promise((ok, ko) => { const c = document.createElement('canvas'); c.width = im.w; c.height = im.h; c.getContext('2d').putImageData(new ImageData(im.data, im.w, im.h), 0, 0); c.toBlob((b) => (b ? ok(b) : ko(new Error('jpeg'))), 'image/jpeg', 0.92); });
const saved = new Map(); async function saveIm(k) { if (!saved.has(k)) { const { img } = await ask('get', { id: k }); if (!img) throw new Error('image'); const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`; await db.putFrame(id, await toBlob(img)); saved.set(k, id); } return saved.get(k); }
const wrong = (d) => !same(d.got, 'hit' in d ? d.hit : d.truth);
async function record(list) {
  const darts = []; for (const d of list) darts.push({ before: await saveIm(d.before), after: await saveIm(d.after), got: d.got, truth: d.hit, xy: d.xy || null, sure: d.sure, guessed: !!d.guessed, ratio: d.ratio || 0, ms: d.ms || 0 });
  await db.putTurn({ id: Date.now(), w: G.crop.ow, h: G.crop.oh, cal: { H: G.cal.H, k: G.cal.k, cam: G.cal.cam }, darts }); navigator.storage?.persist?.();
}
function tally(turns, key = 'got') { const s = { n: 0, ok: 0, miss: 0, ghost: 0, sure: 0, sureOk: 0, turns: turns.length, clean: 0, errs: {} }; for (const t of turns) { let c = true; for (const d of t.darts) { const g = d[key]; if (d.truth) s.n++; if (same(g, d.truth)) { s.ok++; } else { c = false; if (!d.truth) { if (g) s.ghost++; } else if (!g) s.miss++; else { const e = `${label(d.truth)} lu ${label(g)}`; s.errs[e] = (s.errs[e] || 0) + 1; } } if (key === 'got' && g && !d.guessed && d.sure >= 0.35) { s.sure++; if (same(g, d.truth)) s.sureOk++; } } if (c) s.clean++; } return s; }
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1).replace('.', ',')}\u00a0%` : '–');
async function showStats() {
  show('stats'); $('statsMsg').textContent = ''; const turns = await db.allTurns(); const inc = await db.allOdd(); const bad = turns.filter((t) => t.darts.some(wrong)).length; const s = tally(turns); const has = turns.length > 0; $('export').disabled = $('wipe').disabled = !has && !inc.length; $('replay').disabled = !has; $('exportBad').disabled = !bad && !inc.length; $('exportBad').textContent = bad || inc.length ? `Envoyer les erreurs (${bad + inc.length})` : 'Aucune erreur à envoyer'; ready = null;
  if (!has) { $('statsBody').innerHTML = '<div class="card">Rien pour l\'instant. Lance quelques volées en mode test, corrige ce qui est faux et valide : tes résultats arrivent ici.' + (inc.length ? `<br><br>Incidents gardés en image : <b>${inc.length}</b>` : '') + '</div>'; return; }
  const tm = turns.flatMap((t) => t.darts.map((d) => d.ms)).filter(Boolean).sort((a, b) => a - b); const ms = tm[tm.length >> 1];
  const errs = Object.entries(s.errs).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('statsBody').innerHTML = `<div class="card"><div class="big">${pct(s.ok, s.n)}</div>fléchettes bien lues (${s.ok} sur ${s.n})<p>Objectif : 97 %. En dessous de 93 %, autant taper. Vise 300 fléchettes pour un chiffre fiable.</p></div>
  <div class="card">Volées sans correction : <b>${pct(s.clean, s.turns)}</b><br>Quand j'affiche « sûr » : <b>${pct(s.sureOk, s.sure)}</b> de justes<br>Fléchettes non vues : <b>${s.miss}</b>, inventées : <b>${s.ghost}</b><br>Incidents gardés en image : <b>${inc.length}</b><br>Temps de lecture : <b>${ms ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : '–'}</b></div>${errs.length ? `<div class="card">Erreurs les plus fréquentes<ul class="errs">${errs.map(([e, n]) => `<li>${e}${n > 1 ? ` (${n} fois)` : ''}</li>`).join('')}</ul></div>` : ''}`;
}
$('toStats').onclick = showStats; $('statsBack').onclick = () => show('home');
$('wipe').onclick = async () => { if (confirm('Effacer toutes les images et tous les résultats du test ?')) { await db.wipe(); saved.clear(); showStats(); } };
let snapZip = null;
$('report').onclick = async () => { // photo de ce que voit le moteur + journal
  const b = $('report'); const reset = () => { snapZip = null; b.textContent = 'Un souci ? Envoyer ce que je vois'; };
  try {
    if (!snapZip) { b.disabled = true; const s = freeze(); const jpg = (c) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92)); const files = [{ name: 'camera.jpg', blob: await jpg(s) }]; for (const [n, id] of [['reference', G.ref], ['vide', G.empty]]) { const { img } = await ask('get', { id }); if (img) files.push({ name: `${n}.jpg`, blob: await toBlob(img) }); }
      files.push({ name: 'journal.json', blob: new Blob([JSON.stringify({ version: 5, date: new Date().toISOString(), ua: navigator.userAgent, video: [video.videoWidth, video.videoHeight], reglages: stream?.getVideoTracks()[0]?.getSettings?.(), crop: G.crop, cal: { H: G.cal.H, k: G.cal.k, cam: G.cal.cam }, etat: G.state, darts: G.darts, ghosts: G.ghosts, log: G.log })]) }); snapZip = new File([await db.zip(files)], 'oche-camera-souci.zip', { type: 'application/zip' }); b.disabled = false; }
    if (navigator.canShare?.({ files: [snapZip] })) { try { await navigator.share({ files: [snapZip] }); } catch (e) { if (e.name === 'NotAllowedError') { b.textContent = 'Prêt : appuie encore pour envoyer'; return; } } } else { const l = document.createElement('a'); l.href = URL.createObjectURL(snapZip); l.download = snapZip.name; l.click(); } reset();
  } catch { b.disabled = false; reset(); say('Capture impossible, réessaie'); }
};
let ready = null;
async function sendZip(btn, onlyBad) {
  const msg = $('statsMsg'); const b = $(btn);
  try {
    if (!ready || ready.btn !== btn) { b.disabled = true; msg.textContent = 'Je prépare le zip…'; const all = await db.allTurns(); const inc = await db.allOdd(); const turns = onlyBad ? all.filter((t) => t.darts.some(wrong)) : all;
      const ids = [...new Set([...turns.flatMap((t) => t.darts.flatMap((d) => [d.before, d.after])), ...inc.flatMap((o) => [o.image, o.ref])].filter(Boolean))]; const files = [{ name: 'resultats.json', blob: new Blob([JSON.stringify({ version: 5, bilan: tally(all), ua: navigator.userAgent, turns, incidents: inc })]) }]; for (const id of ids) { const f = await db.getFrame(id); if (f) files.push({ name: `${id}.jpg`, blob: f }); }
      ready = { btn, file: new File([await db.zip(files)], onlyBad ? 'oche-camera-erreurs.zip' : 'oche-camera-test.zip', { type: 'application/zip' }) }; b.disabled = false; }
    const { file } = ready; const mo = `${(file.size / 1e6).toFixed(1).replace('.', ',')} Mo`;
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'NotAllowedError') { msg.textContent = `Zip prêt (${mo}). Appuie encore une fois pour l'envoyer.`; return; } if (e.name !== 'AbortError') throw e; } }
    else { const l = document.createElement('a'); l.href = URL.createObjectURL(file); l.download = file.name; l.click(); }
    msg.textContent = `Zip : ${mo}`; ready = null;
  } catch (e) { b.disabled = false; ready = null; msg.textContent = `Export impossible (${e.name}).`; }
}
$('export').onclick = () => sendZip('export', false); $('exportBad').onclick = () => sendZip('exportBad', true);
$('replay').onclick = async () => {
  const turns = await db.allTurns(); const msg = $('statsMsg'); $('replay').disabled = true;
  try { const load = async (id) => { const f = await db.getFrame(id); const u = URL.createObjectURL(f); const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); URL.revokeObjectURL(u); return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data }; };
    for (let k = 0; k < turns.length; k++) { const t = turns[k]; msg.textContent = `Je rejoue la volée ${k + 1} sur ${turns.length}…`; const cal = makeCal(t.cal.H, t.cal.k, t.cal.cam); const occ = new Uint8Array(t.w * t.h); for (const d of t.darts) { if (d.before === d.after) { d.again = null; continue; } const r = detect(await load(d.before), await load(d.after), cal, { occ, tipRatio: d.ratio }); d.again = r.kind === 'dart' ? r.hit : null; for (let i = 0; i < occ.length; i++) if (r.mask[i]) occ[i] = 1; } await sleep(0); }
    const a = tally(turns); const b = tally(turns, 'again'); msg.textContent = `Sur le moment : ${pct(a.ok, a.n)}. Moteur actuel : ${pct(b.ok, b.n)}.`;
  } catch (e) { msg.textContent = `Relecture impossible (${e.name}).`; } $('replay').disabled = false;
};
window.__oche = G; // pour les tests automatiques
