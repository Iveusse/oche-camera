import test from 'node:test'; import assert from 'node:assert/strict';
import { hitTest, label, polar, MARKS, neighbours } from '../board.js'; import { homography, makeCal, project, unproject, project3 } from '../engine.js';
const at = (r, a) => label(hitTest(...polar(r, a)));
test('zones de la cible', () => { assert.equal(at(103, 0), 'T20'); assert.equal(at(166, 90), 'D6'); assert.equal(at(50, 180), '3'); assert.equal(at(0, 0), 'Bull'); assert.equal(at(10, 40), '25'); assert.equal(at(171, 0), 'Hors'); assert.equal(at(103, 9.1), 'T1'); assert.equal(at(103, 8.9), 'T20'); });
test('suggestions voisines', () => { assert.equal(label(neighbours(...polar(103, 8.5))[0]), 'T1'); });
test('aller-retour millimètres / pixels', () => {
  const H = homography(MARKS.map((m) => m.at), [[380, 90], [700, 380], [420, 720], [130, 420]]); const c = makeCal(H, 0.02, { cx: 400, cy: 400, s: 900 });
  for (const [r, a] of [[0, 0], [103, 45], [166, 200], [180, 300]]) { const p = polar(r, a); const q = unproject(c, ...project(c, ...p)); assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05); }
});
