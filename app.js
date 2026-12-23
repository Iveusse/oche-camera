import { calibrate, refine, detect, project, makeCal, motion } from './engine.js';
import { MARKS, ORDER, R, polar, hitTest, label, spoken, score, same } from './board.js';
import { findBoard } from './finder.js';
import * as db from './store.js';

const $ = (id) => document.getElementById(id); const video = $('video');
const show = (id) => { for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id; };
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem('oc_' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('oc_' + k, JSON.stringify(v)); } catch { /* tant pis */ } } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- caméra ----------
let stream = null; let lock = null;
async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam');
  if (stream && stream.active) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  video.srcObject = stream; await video.play(); for (let i = 0; i < 40 && !video.videoWidth; i++) await sleep(50);
}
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
  G.on = false; show('calib'); C.shot = null; C.taps = []; C.res = null; C.turns = null; C.seen = null; C.zoom = null; C.id = (C.id || 0) + 1; const id = C.id; row(1); $('calShot').disabled = true; $('calMsg').textContent = 'Je cherche la cible… Elle doit être vide, entière dans l\'image, et vue de biais.';
  const loop = () => { if (C.shot || $('calib').hidden || id !== C.id) return; if (video.videoWidth) {
    const W = video.videoWidth; const H = video.videoHeight; cc.width = Math.min(1280, W); cc.height = Math.round((cc.width * H) / W); cx.drawImage(video, 0, 0, cc.width, cc.height); const k = cc.width / W;
    if (Date.now() - (C.last || 0) > 350) { C.last = Date.now(); const t = seek(video, W, H); C.miss = t ? 0 : (C.miss || 0) + 1; if (t) C.seen = t; else if (C.miss > 2) C.seen = null; const on = !!C.seen; $('calShot').disabled = !on; const msg = on ? 'Cible trouvée ! Pose le téléphone sur son pied, lâche-le, puis appuie sur Calibrer.' : 'Je cherche la cible… Elle doit être vide, entière dans l\'image, et vue de biais.'; if ($('calMsg').textContent !== msg) $('calMsg').textContent = msg; }
    if (C.seen) { const t = C.seen[0]; overlay(t.cal, ([x, y]) => [(x / t.f) * k, (y / t.f) * k]); }
  } requestAnimationFrame(loop); }; loop();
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
const row = (n) => { for (const i of [1, 2, 3]) $('calRow' + i).hidden = i !== n; $('calRow4').hidden = n !== 2 || !C.turns; };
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
  C.res = r && r.rms < 1.6 ? { ...r, crop: c } : null; $('calOk').disabled = !C.res;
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
$('calOk').onclick = () => { G.cal = C.res.cal; G.crop = C.res.crop; G.vw = C.shot.width; C.shot = null; startPlay(); };

// ---------- partie ----------
const G = { on: false, darts: [], ratios: ls.get('ratios', []) };
const work = document.createElement('canvas'); const wg = work.getContext('2d', { willReadFrequently: true }); const tiny = document.createElement('canvas'); const tg = tiny.getContext('2d', { willReadFrequently: true });
const view = $('view'); const vg = view.getContext('2d');
async function grab(n = 5) { // moyenne de quelques images : beaucoup moins de bruit
  const c = G.crop; work.width = c.ow; work.height = c.oh; wg.imageSmoothingQuality = 'high'; const acc = new Uint16Array(c.ow * c.oh * 4);
  for (let i = 0; i < n; i++) { wg.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, c.ow, c.oh); const d = wg.getImageData(0, 0, c.ow, c.oh).data; for (let j = 0; j < d.length; j++) acc[j] += d[j]; await sleep(36); }
  const out = new Uint8ClampedArray(acc.length); for (let j = 0; j < out.length; j++) out[j] = acc[j] / n; return { w: c.ow, h: c.oh, data: out, id: null };
}
function small() { const c = G.crop; const w = 200; const h = Math.round((w * c.h) / c.w); if (tiny.width !== w || tiny.height !== h) { tiny.width = w; tiny.height = h; } tg.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, w, h); const d = tg.getImageData(0, 0, w, h).data; const o = new Uint8Array(w * h); for (let i = 0; i < o.length; i++) o[i] = (d[i * 4] + 2 * d[i * 4 + 1] + d[i * 4 + 2]) >> 2; return o; }
const say = (t) => { G.status = t; $('status').textContent = t; };
let voiceOn = ls.get('voice', true); const vb = () => $('voice').setAttribute('aria-pressed', voiceOn); vb();
$('voice').onclick = () => { voiceOn = !voiceOn; ls.set('voice', voiceOn); vb(); };
function speak(t) { if (!voiceOn) return; try { const u = new SpeechSynthesisUtterance(t); u.lang = 'fr-FR'; u.rate = 1.1; speechSynthesis.speak(u); } catch { /* pas de voix */ } }
const ratio = () => { const r = G.ratios; return r.length >= 5 ? [...r].sort((a, b) => a - b)[r.length >> 1] : 0; };

async function startPlay() {
  show('play'); view.width = Math.min(900, G.crop.ow); view.height = Math.round((view.width * G.crop.oh) / G.crop.ow); G.run = (G.run || 0) + 1; const run = G.run; G.on = false; say('Je regarde la cible vide…'); await sleep(400);
  const e = await grab(); if (run !== G.run) return; G.empty = e; G.ref = e; G.occ = null; G.darts = []; G.prev = null; G.on = true; G.state = 'jeu'; G.big = 0; G.calm = 0; G.dirty = false; say('Prêt, à toi de lancer'); render(); tick(run); draw(run);
}
$('quit').onclick = () => { G.on = false; G.run++; lock?.release?.().catch(() => {}); stream?.getTracks().forEach((t) => t.stop()); stream = null; show('home'); };

function draw(run) {
  if (run !== G.run || $('play').hidden) return; const c = G.crop; const k = view.width / c.ow; vg.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, view.width, view.height); wires(vg, G.cal, ([x, y]) => [x * k, y * k], 'rgba(200,240,49,.35)', 1);
  vg.font = '700 26px -apple-system,system-ui,sans-serif'; vg.textAlign = 'center';
  for (const d of G.darts) if (d.tip) { const [x, y] = [d.tip[0] * k, d.tip[1] * k]; vg.lineWidth = 3; vg.strokeStyle = '#ff4fd8'; vg.beginPath(); vg.arc(x, y, 9, 0, 7); vg.stroke(); const ty = y > 50 ? y - 16 : y + 36; vg.lineWidth = 6; vg.strokeStyle = '#000'; vg.strokeText(label(d.hit), x, ty); vg.fillStyle = '#fff'; vg.fillText(label(d.hit), x, ty); }
  setTimeout(() => requestAnimationFrame(() => draw(run)), 60);
}
async function tick(run) {
  while (run === G.run) {
    await sleep(110); if (!G.on || document.hidden || video.readyState < 2) continue;
    if (video.videoWidth !== G.vw) { say('Le téléphone a tourné : recalibre'); continue; }
    const s = small(); if (!G.prev) { G.prev = s; continue; }
    const m = motion(G.prev, s); G.prev = s; if (m > 0.0025) { G.calm = 0; G.dirty = true; continue; }
    if (!G.dirty) { // dérive lente de la lumière : on rafraîchit la référence de temps en temps
      if (!G.darts.length && G.state === 'jeu' && Date.now() - (G.fresh || 0) > 15000) { G.dirty = true; G.fresh = Date.now(); } if (G.state === 'gros' && Date.now() - G.big > 2500) await recover(run); continue; }
    if (++G.calm < 4) continue; G.dirty = false; try { await look(run); } catch (e) { console.error(e); say('Petit raté, je continue'); }
  }
}
async function look(run) {
  const t0 = performance.now(); const cur = await grab(); if (run !== G.run) return; if (motion(G.prev, small()) > 0.0025) { G.dirty = true; G.calm = 0; return; }
  const inHand = G.darts.some((d) => d.tip);
  if (inHand || G.state === 'attente') { // les fléchettes ont-elles été retirées ?
    const e = detect(G.empty, cur, G.cal); if (e.area < 160) { cleared(cur); return; }
    if (G.state === 'attente') return;
    if (e.area < (G.areaE || 0) - 70) { G.state = 'retrait'; say('Tu retires les fléchettes…'); return; }
    if (G.state === 'retrait') { if (e.kind === 'big') return; G.state = 'jeu'; } G.nextArea = e.area;
  }
  if (G.state === 'pause') { if (detect(G.empty, cur, G.cal).area < 160) { G.empty = G.ref = cur; } return; }
  const r = detect(G.ref, cur, G.cal, { occ: G.occ, tipRatio: ratio() });
  if (r.kind === 'big') { G.state = 'gros'; G.big = Date.now(); say('Quelque chose cache la cible'); return; }
  if (G.state === 'gros') G.state = 'jeu';
  if (r.kind === 'none') { if (r.area < 25) { G.ref = cur; if (!inHand) G.empty = cur; } if (G.darts.length < 3) say('Prêt, à toi de lancer'); return; }
  if (G.darts.length >= 3) return;
  const before = G.ref; if (!G.occ) G.occ = new Uint8Array(r.mask.length); for (let i = 0; i < r.mask.length; i++) if (r.mask[i]) G.occ[i] = 1;
  G.ref = cur; G.areaE = inHand ? G.nextArea : r.area; if (r.ratio && r.sure > 0.35) { G.ratios = [...G.ratios, r.ratio].slice(-40); ls.set('ratios', G.ratios); }
  G.darts.push({ hit: r.hit, got: r.hit, tip: r.tip, xy: [r.x, r.y], sure: r.sure, guessed: r.guessed, near: r.near.slice(0, 5), before, after: cur, ratio: ratio(), ms: Math.round(performance.now() - t0) }); speak(spoken(r.hit));
  if (G.darts.length === 3) { say(testing() ? 'Vérifie, puis retire tes fléchettes' : 'Volée finie, retire tes fléchettes'); setTimeout(() => speak(String(total())), 250); } else say(`Fléchette ${G.darts.length + 1}`); render();
}
async function recover(run) { // cible masquée longtemps, lumière changée ou téléphone bougé
  const cur = await grab(); if (run !== G.run) return; G.big = Date.now(); const r = refine(cur, G.cal);
  if (r.rms > 0.9 || r.found < 0.5) { say('Cible cachée ou téléphone bougé : recalibre si ça dure'); return; }
  const mv = Math.max(...MARKS.map((m) => { const a = project(G.cal, ...m.at); const b = project(r.cal, ...m.at); return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
  if (G.darts.length) { say(mv > 2 ? 'Le téléphone a bougé : retire les fléchettes, puis Volée suivante' : 'La lumière a changé : retire les fléchettes, puis Volée suivante'); if (mv > 2) G.cal = r.cal; return; }
  G.cal = r.cal; G.empty = G.ref = cur; G.occ = null; G.state = 'jeu'; say(mv > 2 ? 'Téléphone bougé, je me suis recalé' : 'Prêt, à toi de lancer');
}
const testing = () => $('test').checked; const total = () => G.darts.reduce((a, d) => a + (d.hit ? score(d.hit) : 0), 0);
function cleared(cur) {
  if (G.state === 'attente') { fresh(cur); return; }
  G.cleanRef = cur; if (testing()) { G.state = 'pause'; say('Vérifie la volée, puis valide'); } else fresh(cur);
}
function fresh(cur) { G.empty = G.ref = cur; G.occ = null; G.darts = []; G.areaE = 0; G.state = 'jeu'; G.cleanRef = null; say('Prêt, à toi de lancer'); render(); }
$('next').onclick = async () => {
  if (!G.on) return; G.on = false; const list = G.darts; const wasClean = G.state === 'pause'; say('Un instant…');
  try { if (testing() && list.length) await record(list); } catch (e) { console.error(e); alert("Je n'ai pas pu enregistrer cette volée (stockage plein ?). Exporte puis efface les résultats."); }
  G.darts = []; G.occ = null; render(); const cur = await grab();
  if (!wasClean && list.some((d) => d.tip) && detect(G.empty, cur, G.cal).area >= 160) { const q = refine(cur, G.cal); if (q.rms > 0.9 || q.found < 0.5) { /* on garde la calibration */ } G.state = 'attente'; say('Retire les fléchettes'); } else fresh(cur);
  G.prev = null; G.dirty = true; G.calm = 0; G.on = true;
};
$('test').checked = ls.get('test', true); $('test').onchange = () => { ls.set('test', testing()); render(); };

function render() {
  $('slots').replaceChildren(...[0, 1, 2].map((i) => {
    const d = G.darts[i]; const b = document.createElement('button'); b.className = 'slot'; if (!d) { b.classList.add('empty'); b.disabled = true; b.textContent = String(i + 1); return b; }
    const t = document.createElement('b'); t.textContent = d.hit ? label(d.hit) : '–'; const s = document.createElement('small'); const fixed = !same(d.hit, d.got);
    s.textContent = fixed ? (d.hit ? 'corrigé' : 'annulée') : d.guessed ? 'pointe devinée' : d.sure < 0.35 ? 'à vérifier' : 'sûr'; if (fixed) b.classList.add('fixed'); else if (d.guessed || d.sure < 0.35) b.classList.add('warn');
    b.append(t, s); b.onclick = () => openFix(i); return b;
  }));
  $('total').textContent = G.darts.length ? `Total ${total()}` : ''; $('next').textContent = testing() && G.darts.length ? 'Valider la volée' : 'Volée suivante'; $('add').disabled = G.darts.length >= 3;
}

// ---------- correction ----------
let fixI = -1;
function openFix(i) {
  fixI = i; const d = G.darts[i]; $('fixTitle').textContent = d ? `Fléchette ${i + 1} : ${d.hit ? label(d.hit) : 'annulée'}` : 'Quelle fléchette ai-je ratée ?'; $('fixDel').hidden = !d;
  const opts = d ? [d.got, ...d.near].filter((h, k, a) => h && !same(h, d.hit) && a.findIndex((q) => same(q, h)) === k) : []; $('fixNear').replaceChildren(...opts.map((h) => { const b = document.createElement('button'); b.textContent = label(h); b.onclick = () => setFix(h); return b; })); $('fix').showModal();
}
function setFix(h) { if (fixI < G.darts.length) G.darts[fixI].hit = h; else if (h) G.darts.push({ hit: h, got: null, tip: null, sure: 1, near: [], before: G.ref, after: G.ref }); $('fix').close(); render(); }
$('add').onclick = () => openFix(G.darts.length); $('fixClose').onclick = () => $('fix').close(); $('fixOut').onclick = () => setFix({ seg: 0, mult: 0 });
$('fixDel').onclick = () => { const d = G.darts[fixI]; if (d.got) setFix(null); else { G.darts.splice(fixI, 1); $('fix').close(); render(); } };
(function board() {
  const NS = 'http://www.w3.org/2000/svg'; const add = (n, a, h) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (h) { e.onclick = () => setFix(h); e.setAttribute('aria-label', label(h)); } $('fixBoard').append(e); return e; };
  // anneaux élargis pour le doigt
  const z = [[24, 88, 1], [88, 114, 3], [114, 148, 1], [148, 172, 2]];
  ORDER.forEach((seg, i) => { const a = i * 18; z.forEach(([r0, r1, mult]) => { const p = [polar(r0, a - 9), polar(r1, a - 9), polar(r1, a + 9), polar(r0, a + 9)].map((q) => q.map((v) => v.toFixed(1))); const e = i % 2 === 0; add('path', { d: `M${p[0]}L${p[1]}A${r1} ${r1} 0 0 1 ${p[2]}L${p[3]}A${r0} ${r0} 0 0 0 ${p[0]}Z`, fill: mult === 1 ? (e ? '#1d1f24' : '#d8ccab') : e ? '#c33434' : '#23824c' }, { seg, mult }); }); const [x, y] = polar(181, a); add('text', { x, y }).textContent = seg; });
  add('circle', { r: 24, fill: '#23824c' }, { seg: 25, mult: 1 }); add('circle', { r: 11, fill: '#c33434' }, { seg: 25, mult: 2 });
})();

// ---------- mode test : enregistrement, résultats, export ----------
const toBlob = (im) => new Promise((ok, ko) => { const c = document.createElement('canvas'); c.width = im.w; c.height = im.h; c.getContext('2d').putImageData(new ImageData(im.data, im.w, im.h), 0, 0); c.toBlob((b) => (b ? ok(b) : ko(new Error('jpeg'))), 'image/jpeg', 0.92); });
async function saveIm(im) { if (!im.id) { const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`; await db.putFrame(id, await toBlob(im)); im.id = id; } return im.id; }
async function record(list) {
  const darts = []; for (const d of list) darts.push({ before: await saveIm(d.before), after: await saveIm(d.after), got: d.got, truth: d.hit, xy: d.xy || null, sure: d.sure, guessed: !!d.guessed, ratio: d.ratio || 0, ms: d.ms || 0 });
  await db.putTurn({ id: Date.now(), w: G.crop.ow, h: G.crop.oh, cal: { H: G.cal.H, k: G.cal.k, cam: G.cal.cam }, darts }); navigator.storage?.persist?.();
}
function tally(turns, key = 'got') { const s = { n: 0, ok: 0, miss: 0, ghost: 0, sure: 0, sureOk: 0, turns: turns.length, clean: 0, errs: {} }; for (const t of turns) { let c = true; for (const d of t.darts) { const g = d[key]; if (d.truth) s.n++; if (same(g, d.truth)) { s.ok++; } else { c = false; if (!d.truth) { if (g) s.ghost++; } else if (!g) s.miss++; else { const e = `${label(d.truth)} lu ${label(g)}`; s.errs[e] = (s.errs[e] || 0) + 1; } } if (key === 'got' && g && !d.guessed && d.sure >= 0.35) { s.sure++; if (same(g, d.truth)) s.sureOk++; } } if (c) s.clean++; } return s; }
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1).replace('.', ',')}\u00a0%` : '–');
async function showStats() {
  show('stats'); $('statsMsg').textContent = ''; const turns = await db.allTurns(); const s = tally(turns); const has = turns.length > 0; for (const b of ['export', 'replay', 'wipe']) $(b).disabled = !has;
  if (!has) { $('statsBody').innerHTML = '<div class="card">Rien pour l\'instant. Lance quelques volées en mode test, corrige ce qui est faux et valide : tes résultats arrivent ici.</div>'; return; }
  const tm = turns.flatMap((t) => t.darts.map((d) => d.ms)).filter(Boolean).sort((a, b) => a - b); const ms = tm[tm.length >> 1];
  const errs = Object.entries(s.errs).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('statsBody').innerHTML = `<div class="card"><div class="big">${pct(s.ok, s.n)}</div>fléchettes bien lues (${s.ok} sur ${s.n})<p>Objectif : 97 %. En dessous de 93 %, autant taper. Vise 300 fléchettes pour un chiffre fiable.</p></div>
  <div class="card">Volées sans correction : <b>${pct(s.clean, s.turns)}</b><br>Quand j'affiche « sûr » : <b>${pct(s.sureOk, s.sure)}</b> de justes<br>Fléchettes non vues : <b>${s.miss}</b>, inventées : <b>${s.ghost}</b><br>Temps de lecture : <b>${ms ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : '–'}</b></div>${errs.length ? `<div class="card">Erreurs les plus fréquentes<ul class="errs">${errs.map(([e, n]) => `<li>${e}${n > 1 ? ` (${n} fois)` : ''}</li>`).join('')}</ul></div>` : ''}`;
}
$('toStats').onclick = showStats; $('statsBack').onclick = () => show('home');
$('wipe').onclick = async () => { if (confirm('Effacer toutes les images et tous les résultats du test ?')) { await db.wipe(); showStats(); } };
let ready = null;
$('export').onclick = async () => {
  const msg = $('statsMsg'); const b = $('export');
  try {
    if (!ready) { b.disabled = true; msg.textContent = 'Je prépare le zip…'; const turns = await db.allTurns(); const ids = [...new Set(turns.flatMap((t) => t.darts.flatMap((d) => [d.before, d.after])))]; const files = [{ name: 'resultats.json', blob: new Blob([JSON.stringify({ version: 1, turns })]) }]; for (const id of ids) { const f = await db.getFrame(id); if (f) files.push({ name: `${id}.jpg`, blob: f }); } ready = new File([await db.zip(files)], 'oche-camera-test.zip', { type: 'application/zip' }); b.disabled = false; }
    if (navigator.canShare?.({ files: [ready] })) { try { await navigator.share({ files: [ready] }); } catch (e) { if (e.name === 'NotAllowedError') { msg.textContent = `Zip prêt (${(ready.size / 1e6).toFixed(0)} Mo). Appuie encore une fois pour l'envoyer.`; return; } if (e.name !== 'AbortError') throw e; } }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(ready); a.download = ready.name; a.click(); }
    msg.textContent = `Zip : ${(ready.size / 1e6).toFixed(1).replace('.', ',')} Mo`; ready = null;
  } catch (e) { b.disabled = false; ready = null; msg.textContent = `Export impossible (${e.name}).`; }
};
$('replay').onclick = async () => {
  const turns = await db.allTurns(); const msg = $('statsMsg'); $('replay').disabled = true;
  try { const load = async (id) => { const f = await db.getFrame(id); const u = URL.createObjectURL(f); const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); URL.revokeObjectURL(u); return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data }; };
    for (let k = 0; k < turns.length; k++) { const t = turns[k]; msg.textContent = `Je rejoue la volée ${k + 1} sur ${turns.length}…`; const cal = makeCal(t.cal.H, t.cal.k, t.cal.cam); const occ = new Uint8Array(t.w * t.h); for (const d of t.darts) { if (d.before === d.after) { d.again = null; continue; } const r = detect(await load(d.before), await load(d.after), cal, { occ, tipRatio: d.ratio }); d.again = r.kind === 'dart' ? r.hit : null; for (let i = 0; i < occ.length; i++) if (r.mask[i]) occ[i] = 1; } await sleep(0); }
    const a = tally(turns); const b = tally(turns, 'again'); msg.textContent = `Sur le moment : ${pct(a.ok, a.n)}. Moteur actuel : ${pct(b.ok, b.n)}.`;
  } catch (e) { msg.textContent = `Relecture impossible (${e.name}).`; } $('replay').disabled = false;
};
window.__oche = G; // pour les tests automatiques
