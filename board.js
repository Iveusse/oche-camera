// Géométrie de la cible, en millimètres. y vers le bas, 0,0 = centre (même repère qu'Oche).
export const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
export const R = { innerBull: 6.35, outerBull: 15.9, trebleIn: 99, trebleOut: 107, doubleIn: 162, doubleOut: 170 };
const NOMINAL = R; // une cible peut s'en écarter un peu : l'appli mesure ses anneaux (measureRings)
export const MISS = { seg: 0, mult: 0 };
const D = Math.PI / 180;

export function hitTest(x, y, R = NOMINAL) {
  const r = Math.hypot(x, y);
  if (r > R.doubleOut) return { ...MISS };
  if (r <= R.innerBull) return { seg: 25, mult: 2 };
  if (r <= R.outerBull) return { seg: 25, mult: 1 };
  const a = (Math.atan2(x, -y) / D + 369) % 360;
  const seg = ORDER[Math.floor(a / 18)];
  const mult = r >= R.trebleIn && r <= R.trebleOut ? 3 : r >= R.doubleIn ? 2 : 1;
  return { seg, mult };
}
export const polar = (r, deg) => [r * Math.sin(deg * D), -r * Math.cos(deg * D)];
export const score = (d) => d.seg * d.mult;
export const same = (a, b) => !!a && !!b && a.seg === b.seg && a.mult === b.mult;
export const label = (d) => (!d.mult ? 'Hors' : d.seg === 25 ? (d.mult === 2 ? 'Bull' : '25') : ['', '', 'D', 'T'][d.mult] + d.seg);
export const spoken = (d) => (!d.mult ? 'hors cible' : d.seg === 25 ? (d.mult === 2 ? 'bull' : 'vingt-cinq') : ['', '', 'double ', 'triple '][d.mult] + d.seg);

// Les 4 repères de calibration : croisements de fils sur le bord extérieur du double.
export const MARKS = [
  { name: 'entre 5 et 20 (en haut)', at: polar(170, -9) },
  { name: 'entre 13 et 6 (à droite)', at: polar(170, 81) },
  { name: 'entre 17 et 3 (en bas)', at: polar(170, 171) },
  { name: 'entre 8 et 11 (à gauche)', at: polar(170, 261) },
];

// Distance (mm) au fil le plus proche : sert à dire si une lecture est serrée.
export function wireDistance(x, y, R = NOMINAL) {
  const r = Math.hypot(x, y);
  let d = Math.min(...Object.values(R).map((v) => Math.abs(r - v)));
  if (r > R.outerBull && r < R.doubleOut) {
    const a = (((Math.atan2(x, -y) / D + 369) % 18) + 18) % 18;
    d = Math.min(d, r * Math.sin(Math.min(a, 18 - a) * D));
  }
  return d;
}
// Autres zones plausibles autour du point, de la plus proche à la plus lointaine.
export function neighbours(x, y, R = NOMINAL, max = 6) {
  const out = []; const me = hitTest(x, y, R);
  for (let r = 0.75; r <= max; r += 0.75) for (let a = 0; a < 360; a += 15) {
    const h = hitTest(x + r * Math.cos(a * D), y + r * Math.sin(a * D), R);
    if (!same(h, me) && !out.some((o) => same(o, h))) out.push(h);
  }
  return out;
}
