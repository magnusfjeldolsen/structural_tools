/**
 * De fire beregningseksemplene i v6-spec §7, bygd gjennom storen slik en bruker
 * ville bygd dem i appen. `gen-v6-examples.mjs` skriver dem til `examples/*.json`
 * (samme format som «Save JSON»), og `v6-examples.test.mjs` påstår at fila og
 * denne oppskriften er samme tilstand, at de laster og at payloaden bærer
 * håndregningens koordinater.
 *
 * Forutsetningene er håndregningens (`docs/bar-groups-hand-calc.py`, A1–A4):
 * C30/37 med α_cc = 1,0, B500NC, overdekning 35 mm, feltmoment med N = 0.
 * Eksempel 3 bruker eksempel 2s snitt og jern (spec-en gir ingen).
 */
import { createStore } from '../js/store.js';

function base({ b, h, M_Ed, V_Ed }) {
  const s = createStore();
  s.patch('geometry', { b, h });
  s.patch('concrete', { alpha_cc: 1.0 });
  s.updateCombo('C1', { M_Ed, V_Ed });
  return s;
}

export const EXAMPLES = {
  // 1000 × 300: UK Ø16 c200 (5) + Ø12 c200 (4) i SAMME rad, OK 5Ø12,
  // ytre Ø10 c200 + 2 indre Ø10 c200 (6 bein).
  'ex1-wide-beam-two-groups': () => {
    const s = base({ b: 1000, h: 300, M_Ed: -80, V_Ed: 150 });
    s.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
    s.addLayer({ dia: 12, count: 4, spacing: 200, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 12, count: 5, edge: 'top' });
    s.updateStirrup('S1', { dia: 10, spacing: 200 });
    s.addStirrup({ dia: 10, spacing: 200, legs: 2 });
    s.addStirrup({ dia: 10, spacing: 200, legs: 2 });
    return s.getState();
  },

  // 400 × 600: UK 3Ø25 + 2Ø16 i samme rad (auto-flettet), andre rad 2Ø20;
  // ytre Ø10 c150 + binder Ø8 c300 (1 bein).
  'ex2-beam-interleaved-and-link': () => {
    const s = base({ b: 400, h: 600, M_Ed: -300, V_Ed: 300 });
    s.updateLayer('L1', { dia: 25, count: 3 });
    s.addLayer({ dia: 16, count: 2, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 20, count: 2, edge: 'bottom' });
    s.updateStirrup('S1', { dia: 10, spacing: 150 });
    s.addStirrup({ kind: 'link', dia: 8, spacing: 300, legs: 1 });
    return s.getState();
  },

  // Som eksempel 2, men ytre Ø12 c150 (f_ywk 500) + indre Ø8 c250 (f_ywk 400).
  'ex3-mixed-fywk': () => {
    const s = base({ b: 400, h: 600, M_Ed: -300, V_Ed: 300 });
    s.updateLayer('L1', { dia: 25, count: 3 });
    s.addLayer({ dia: 16, count: 2, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 20, count: 2, edge: 'bottom' });
    s.updateStirrup('S1', { dia: 12, spacing: 150, fywk: 500 });
    s.addStirrup({ kind: 'inner', dia: 8, spacing: 250, legs: 2, fywk: 400 });
    return s.getState();
  },

  // Referansen: eksempel 1 med bare Ø16-gruppa og én bøylerad. Ingen `row`,
  // `kind` eller `leg_y` i payloaden — motoren regner det som før v6.
  'ex4-reference-single-group': () => {
    const s = base({ b: 1000, h: 300, M_Ed: -80, V_Ed: 150 });
    s.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
    s.addLayer({ dia: 12, count: 5, edge: 'top' });
    s.updateStirrup('S1', { dia: 10, spacing: 200 });
    return s.getState();
  },
};
