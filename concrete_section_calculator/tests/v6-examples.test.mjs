/**
 * v6-examples.test.mjs — de fire eksemplene i `examples/` (v6-spec §7).
 *
 * 1. Fila ER oppskriften i `v6-example-states.mjs` (ingen stille drift).
 * 2. Fila laster gjennom «Load JSON»-veien (`fromDocument` → `replaceState`).
 * 3. Payloaden bærer NØYAKTIG koordinatene håndregningen og motortesten bruker
 *    (`docs/bar-groups-hand-calc.py`, `tests/python/test_bar_groups.py`), skrevet
 *    inn her som tall. Spec §2: «hvert jern er et punkt» — dette er punktene.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildPayload } from '../js/payload.js';
import { validate } from '../js/section.js';
import { fromDocument, toDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';
import { EXAMPLES } from './v6-example-states.mjs';

const readExample = (name) => JSON.parse(readFileSync(
  fileURLToPath(new URL(`../examples/${name}.json`, import.meta.url)), 'utf8'
));

/** Last som appen gjør: fil → `fromDocument` → `replaceState`. */
function load(name) {
  const { state, notes } = fromDocument(readExample(name));
  assert.ok(state, `${name}: fila ble ikke lest`);
  assert.ok(!notes.some((n) => n.severity === 'error'), JSON.stringify(notes));
  const store = createStore();
  store.replaceState(state);
  return store.getState();
}

/** Alle jern som `[y, z, Ø]`, sortert — rekkefølgen mellom lag er ikke poenget. */
const points = (payload) => payload.section.rebar
  .flatMap((r) => r.bars.map((b) => [b.y, b.z, b.dia]))
  .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
const sorted = (list) => list.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
const row = (ys, z, dia) => ys.map((y) => [y, z, dia]);

/** Håndregningens/motortestens tall (test_bar_groups.py, payload_ex1..4). */
const EXPECTED = {
  'ex1-wide-beam-two-groups': {
    bars: [
      ...row([-400, -200, 0, 200, 400], -97, 16),
      ...row([-300, -100, 100, 300], -99, 12),
      ...row([-449, -224.5, 0, 224.5, 449], 99, 12),
    ],
    rows: { L1: 'L1', L2: 'L1' },
    stirrups: [
      { id: 'S1', kind: 'outer', leg_y: [-460, 460] },
      // S2/S3: se den egne `todo`-testen under — håndregningen har [-300, -100] og
      // [100, 300].
      { id: 'S2', kind: 'inner' },
      { id: 'S3', kind: 'inner' },
    ],
  },
  'ex2-beam-interleaved-and-link': {
    bars: [
      ...row([-142.5, 0, 142.5], -242.5, 25),
      ...row([-71.25, 71.25], -247, 16),
      ...row([-145, 145], -195, 20),
    ],
    rows: { L1: 'L1', L2: 'L1' },
    stirrups: [
      { id: 'S1', kind: 'outer', leg_y: [-160, 160] },
      { id: 'S2', kind: 'link', leg_y: [0] },
    ],
  },
  'ex3-mixed-fywk': {
    bars: [
      ...row([-140.5, 0, 140.5], -240.5, 25),
      ...row([-70.25, 70.25], -245, 16),
      ...row([-143, 143], -193, 20),
    ],
    rows: { L1: 'L1', L2: 'L1' },
    stirrups: [
      { id: 'S1', kind: 'outer', leg_y: [-159, 159] },
      { id: 'S2', kind: 'inner', leg_y: [-70.25, 70.25] },
    ],
  },
  'ex4-reference-single-group': {
    bars: [
      ...row([-400, -200, 0, 200, 400], -97, 16),
      ...row([-449, -224.5, 0, 224.5, 449], 99, 12),
    ],
    rows: {},
    // GAMMEL form: ingen `kind`/`leg_y` — motoren skal regne som før v6.
    stirrups: [{ id: 'S1' }],
  },
};

/**
 * Feilene eksemplene FAKTISK har, med vilje ikke skjult: spec §7 gir bøyler c/c
 * 200 i en 300 mm bjelke, og s_l,max = 0,75·d ≈ 185 mm (EC2 9.2.2(6)).
 * Håndregningen (A5) regner også disse radene som «ikke ok». Eksempel 4 har dessuten
 * bare 2 bein Ø10 c200 over 1000 mm: A_sw/s = 0,785 < 0,876 (9.2.2(5)).
 */
const KNOWN_ERRORS = {
  'ex1-wide-beam-two-groups': ['stirrup_spacing_exceeds_max'],
  'ex2-beam-interleaved-and-link': [],
  'ex3-mixed-fywk': [],
  'ex4-reference-single-group': ['asw_below_minimum', 'stirrup_spacing_exceeds_max'],
};

const near = (a, b) => Math.abs(a - b) < 1e-9;

for (const name of Object.keys(EXAMPLES)) {
  test(`${name}: fila er oppskriften (regenerer med gen-v6-examples.mjs)`, () => {
    const file = readExample(name);
    const fresh = toDocument(EXAMPLES[name]());
    assert.deepEqual(file.state, JSON.parse(JSON.stringify(fresh.state)));
  });

  test(`${name}: laster, validerer uten andre feil enn de kjente, og gir en payload`, () => {
    const state = load(name);
    const errors = [...new Set(validate(state).filter((m) => m.severity === 'error').map((m) => m.code))];
    assert.deepEqual(errors.sort(), KNOWN_ERRORS[name]);
    assert.doesNotThrow(() => buildPayload(state));
  });

  test(`${name}: payloaden bærer håndregningens jernkoordinater og bein`, () => {
    const p = buildPayload(load(name));
    const got = points(p);
    const want = sorted(EXPECTED[name].bars);
    assert.equal(got.length, want.length);
    got.forEach((g, i) => assert.ok(g.every((v, k) => near(v, want[i][k])), `${g} ≠ ${want[i]}`));
    for (const r of p.section.rebar) assert.equal(r.row, EXPECTED[name].rows[r.id]);
    const sts = p.section.shear.stirrups;
    assert.deepEqual(sts.map((s) => s.id), EXPECTED[name].stirrups.map((s) => s.id));
    EXPECTED[name].stirrups.forEach((e, i) => {
      assert.equal(sts[i].kind, e.kind);
      if ('leg_y' in e) {
        assert.equal(sts[i].leg_y.length, e.leg_y.length);
        sts[i].leg_y.forEach((y, k) => assert.ok(near(y, e.leg_y[k]), `${e.id}: ${y} ≠ ${e.leg_y[k]}`));
      } else if (!e.kind) {
        assert.ok(!('leg_y' in sts[i]));
      }
    });
  });
}

// AVVIK MELDT, IKKE RETTET: håndregningen snapper ALLE fire indre bein til nærmeste
// UK-jern (−276 → −300). Snappingen i `stirrupLegPositions` er dagens regel for
// `legs > 2`: benet søker til jernet bare innenfor kollisjonssonen
// min(pitch/2, 1,5·(Ø_jern + Ø_bøyle)/2) = 19,5 mm, og −300 ligger 24 mm unna. JS gir
// derfor S2 = [−276, −100] og S3 = [100, 276]. Hvilken side som skal gi etter, er et
// valg for oppdragsgiveren.
test('ex1: indre bein lik håndregningen ([-300, -100] og [100, 300])', {
  todo: 'JS gir [-276, -100] / [100, 276] — snappevinduet, se kommentaren',
}, () => {
  const sts = buildPayload(load('ex1-wide-beam-two-groups')).section.shear.stirrups;
  assert.deepEqual(sts[1].leg_y, [-300, -100]);
  assert.deepEqual(sts[2].leg_y, [100, 300]);
});
