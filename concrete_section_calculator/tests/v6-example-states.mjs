/**
 * De fire beregningseksemplene i v6-spec §7, bygd gjennom storen slik en bruker
 * ville bygd dem i appen. `gen-v6-examples.mjs` skriver dem til `examples/*.json`
 * (samme format som «Save JSON»), og `v6-examples.test.mjs` påstår at fila og
 * denne oppskriften er samme tilstand, at de laster og at payloaden bærer
 * håndregningens koordinater.
 *
 * Forutsetningene er håndregningens (`docs/bar-groups-hand-calc.py`, A1–A4):
 * C30/37 med α_cc = 1,0, B500NC MED FASTNING (`elasticplastic`, f_tk = k·f_yk =
 * 540 — samme arbeidsdiagram som håndregningen, ellers ville M_Rd avvike ca. 1 %),
 * overdekning 35 mm, feltmoment med N = 0. Eksempel 3 bruker eksempel 2s snitt og
 * jern (spec-en gir ingen).
 *
 * Hvert eksempel har én ULS-kombinasjon med M_Ed og V_Ed på 75–80 % utnyttelse og én
 * kvasi-permanent SLS-kombinasjon (eksponeringsklasse XC3, w_max = 0,3 mm), slik at
 * brukeren ser meningsfulle tall i alle kortene — ikke bare en kapasitet.
 *
 * Eksempel 1 og 4 er 1000 × 350, IKKE 1000 × 300 som spec-en først sa: med h = 300 er
 * d ≈ 248 og s_l,max = 0,75·d ≈ 186 < 200, og appen nekter å regne (EC2 9.2.2(6)).
 */
import { createStore } from '../js/store.js';

function base({ b, h, M_Ed, V_Ed, M_qp }) {
  const s = createStore();
  s.patch('geometry', { b, h });
  s.patch('concrete', { alpha_cc: 1.0 });
  s.patch('steel', { law: 'elasticplastic' });
  s.patch('sls', { exposure_class: 'XC3' });
  s.updateCombo('C1', { M_Ed, V_Ed });
  s.addCombo({ type: 'quasi_permanent', M_Ed: M_qp, V_Ed: 0 });
  return s;
}

export const EXAMPLES = {
  // 1000 × 350: UK Ø16 c200 (5) + Ø12 c200 (4) i SAMME rad, OK 5Ø12,
  // ytre Ø10 c200 + 2 indre Ø10 c200 (6 bein). M_Rd ≈ 183 kNm, V_Rd ≈ 274 kN.
  'ex1-wide-beam-two-groups': () => {
    const s = base({ b: 1000, h: 350, M_Ed: -140, V_Ed: 210, M_qp: -90 });
    s.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
    s.addLayer({ dia: 12, count: 4, spacing: 200, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 12, count: 5, edge: 'top' });
    s.updateStirrup('S1', { dia: 10, spacing: 200 });
    s.addStirrup({ dia: 10, spacing: 200, legs: 2 });
    s.addStirrup({ dia: 10, spacing: 200, legs: 2 });
    return s.getState();
  },

  // 400 × 600: UK 3Ø25 + 2Ø16 i samme rad (auto-flettet), andre rad 2Ø20;
  // ytre Ø10 c150 + binder Ø8 c300 (1 bein). M_Rd ≈ 505 kNm, V_Rd ≈ 253 kN.
  'ex2-beam-interleaved-and-link': () => {
    const s = base({ b: 400, h: 600, M_Ed: -380, V_Ed: 200, M_qp: -150 });
    s.updateLayer('L1', { dia: 25, count: 3 });
    s.addLayer({ dia: 16, count: 2, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 20, count: 2, edge: 'bottom' });
    s.updateStirrup('S1', { dia: 10, spacing: 150 });
    s.addStirrup({ kind: 'link', dia: 8, spacing: 300, legs: 1 });
    return s.getState();
  },

  // Som eksempel 2, men ytre Ø12 c150 (f_ywk 500) + indre Ø8 c250 (f_ywk 400).
  // M_Rd ≈ 503 kNm, V_Rd ≈ 379 kN.
  'ex3-mixed-fywk': () => {
    const s = base({ b: 400, h: 600, M_Ed: -380, V_Ed: 300, M_qp: -190 });
    s.updateLayer('L1', { dia: 25, count: 3 });
    s.addLayer({ dia: 16, count: 2, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 20, count: 2, edge: 'bottom' });
    s.updateStirrup('S1', { dia: 12, spacing: 150, fywk: 500 });
    s.addStirrup({ kind: 'inner', dia: 8, spacing: 250, legs: 2, fywk: 400 });
    return s.getState();
  },

  // Referansen: eksempel 1 med bare Ø16-gruppa og én bøylerad. Ingen `row`,
  // `kind` eller `leg_y` i payloaden — motoren regner det som før v6.
  // Bøylen er Ø12 c200 og ikke Ø10: to bein Ø10 c200 over b = 1000 gir
  // A_sw/s = 0,785 < 0,876 (ρ_w,min, EC2 9.2.2(5)). M_Rd ≈ 131 kNm, V_Rd ≈ 131 kN.
  'ex4-reference-single-group': () => {
    const s = base({ b: 1000, h: 350, M_Ed: -100, V_Ed: 100, M_qp: -65 });
    s.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
    s.addLayer({ dia: 12, count: 5, edge: 'top' });
    s.updateStirrup('S1', { dia: 12, spacing: 200 });
    return s.getState();
  },
};
