/**
 * v6-st-rule.test.mjs — s_t (EC2 9.2.2(8)) og hvilke bøylerader som TELLES, samme regel
 * i skjemaet (`section.js:stirrupStActual`/`stirrupRowsCounted`) og i motoren
 * (`engine._stirrup_st_actual`/`_stirrup_rows`). Fasiten er ÉN fil,
 * `fixtures/v6-st-cases.json`, som `tests/python/test_v6_st_rule.py` leser på
 * motorsiden. Endres regelen på én side, blir én av de to testene rød.
 *
 * De fire første tilfellene er fra gjennomgangen og er APPENS EGEN payload: testen under
 * bygger tilstandene på nytt og krever at radene (med beinposisjonene) er de samme
 * tallene som står i fila — så plasseringen (`stirrupLegPositions`) er bundet til
 * fasiten også.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildPayload } from '../js/payload.js';
import { stirrupRowsCounted, stirrupStActual, validate } from '../js/section.js';
import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';

const FIX = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/v6-st-cases.json', import.meta.url)), 'utf8'
));

for (const c of FIX.cases) {
  test(`s_t-regelen (${c.name}): skjemaet gir fasitens s_t, grunn og tellende rader`, () => {
    const got = stirrupStActual(c.rows, c.sl_max);
    if (c.expected.st_actual === null) assert.equal(got.st_actual, null);
    else assert.ok(Math.abs(got.st_actual - c.expected.st_actual) < 1e-9, `${got.st_actual}`);
    assert.equal(got.reason, c.expected.reason);
    const counted = stirrupRowsCounted(c.rows, c.sl_max).filter((r) => r.counted).map((r) => r.id);
    assert.deepEqual(counted, c.expected.counted);
  });
}

const example = (name) => {
  const { state } = fromDocument(JSON.parse(readFileSync(
    fileURLToPath(new URL(`../examples/${name}.json`, import.meta.url)), 'utf8'
  )));
  const s = createStore();
  s.replaceState(state);
  return s;
};

/** Gjennomgangens fire tilstander, bygd som i reproduksjonsskriptene. */
const STATES = {
  legs: () => {
    const s = createStore();
    s.patch('geometry', { b: 1000, h: 600 });
    s.updateLayer('L1', { count: 7, dia: 20 });
    s.updateStirrup('S1', { dia: 10, spacing: 200 });
    s.addStirrup({ dia: 10, spacing: 200, legs: 2 });
    s.addStirrup({ dia: 8, spacing: 400, legs: 1, kind: 'link' });
    s.updateCombo('C1', { M_Ed: -500, V_Ed: 400 });
    return s;
  },
  R: () => {
    const s = example('ex1-wide-beam-two-groups');
    s.patch('shear', { stirrups: [
      { id: 'S1', dia: 8, spacing: 200, legs: 2, fywk: 500, alpha: 90, kind: 'outer' },
      { id: 'S2', dia: 10, spacing: 300, legs: 2, fywk: 500, alpha: 90, kind: 'inner' },
    ] });
    return s;
  },
  P: () => {
    const s = example('ex2-beam-interleaved-and-link');
    s.patch('geometry', { b: 800 });
    return s;
  },
  A150: () => {
    const s = example('ex1-wide-beam-two-groups');
    s.updateStirrup('S2', { spacing: 150 });
    return s;
  },
};

for (const [name, make] of Object.entries(STATES)) {
  test(`s_t-regelen (${name}): appens payload er fasitens rader, og skjemaet advarer som motoren`, () => {
    const st = make().getState();
    const fix = FIX.cases.find((c) => c.name === name);
    const rows = buildPayload(st, { analysis: 'bending' }).section.shear.stirrups;
    assert.deepEqual(rows.map((r) => r.id), fix.rows.map((r) => r.id));
    rows.forEach((r, i) => {
      assert.equal(r.kind, fix.rows[i].kind);
      assert.equal(r.spacing, fix.rows[i].spacing);
      r.leg_y.forEach((y, k) => assert.ok(Math.abs(y - fix.rows[i].leg_y[k]) < 1e-9, `${r.id}: ${y}`));
    });
    // Alle fire bryter s_t,max (motoren: `stirrup_transverse_spacing_ok = False`); skjemaet
    // skal si det samme, som advarsel.
    const w = validate(st).find((m) => m.code === 'stirrup_legs_spacing_exceeds_max');
    assert.ok(w, 'skjemaet mangler s_t-advarselen motoren gir');
    assert.equal(w.severity, 'warning');
  });
}

test('s_t-regelen: eksempel 1 som det er gir ingen s_t-advarsel', () => {
  const st = example('ex1-wide-beam-two-groups').getState();
  assert.ok(!validate(st).some((m) => m.code === 'stirrup_legs_spacing_exceeds_max'));
});

test('ρ_w,min i skjemaet teller bare radene motoren teller (tilfelle R)', () => {
  // Ytre Ø8 c200 (A_sw/s·f_ywk = 251 N/mm) + indre Ø10 c300 som motoren holder utenfor
  // V_Rd,s: under 0,08·√30·1000 = 438 N/mm. Før talte skjemaet den indre med og sa OK.
  const st = STATES.R().getState();
  const e = validate(st).find((m) => m.code === 'asw_below_minimum');
  assert.ok(e, 'skjemaet skal feile minstekravet når den indre raden ikke telles');
  assert.equal(e.severity, 'error');
});

test('fritt tverrsnitt: payloaden sender kind, men ikke leg_y (ingen falsk s_t)', () => {
  const T = { outer: [[-150, -325], [150, -325], [150, 175], [600, 175], [600, 325], [-600, 325],
    [-600, 175], [-150, 175]], holes: [] };
  const s = createStore();
  s.setSectionType('custom');
  s.setCustomPolygon(T);
  s.updateLayer(s.getState().layers[0].id, { count: 4, dia: 20 });
  s.addStirrup({ dia: 10, legs: 2 });
  s.patch('geometry', { bw: 300 });
  const rows = buildPayload(s.getState()).section.shear.stirrups;
  assert.deepEqual(rows.map((r) => r.kind), ['outer', 'inner']);
  assert.ok(rows.every((r) => !('leg_y' in r)));
});

test('f_ywk utenfor 400–600 MPa er en ADVARSEL (EC2 3.2.2(3)), enkel og flerradet', () => {
  const s = example('ex3-mixed-fywk');
  assert.ok(!validate(s.getState()).some((m) => m.code === 'stirrup_fywk_out_of_range'),
    'f_ywk = 400 og 500 er innenfor');
  s.updateStirrup('S2', { fywk: 355 });
  const w = validate(s.getState()).filter((m) => m.code === 'stirrup_fywk_out_of_range');
  assert.equal(w.length, 1);
  assert.equal(w[0].severity, 'warning');
  assert.equal(w[0].field, 'shear.stirrups.1.fywk');
  // Over 600 er en FEIL (sluttrunden, egen test i v6-final.test.mjs).
  const one = createStore();
  one.updateStirrup('S1', { fywk: 700 });
  assert.ok(validate(one.getState()).some((m) => m.code === 'stirrup_fywk_too_high' && m.severity === 'error'));
});
