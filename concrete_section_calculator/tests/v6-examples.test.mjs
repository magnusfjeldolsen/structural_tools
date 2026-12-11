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
import { examplePayload } from './gen-v6-example-payloads.mjs';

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
      ...row([-400, -200, 0, 200, 400], -122, 16),
      ...row([-300, -100, 100, 300], -124, 12),
      ...row([-449, -224.5, 0, 224.5, 449], 124, 12),
    ],
    rows: { L1: 'L1', L2: 'L1' },
    stirrups: [
      { id: 'S1', kind: 'outer', leg_y: [-460, 460] },
      // Indre bein omfar nærmeste ledige jern (−276 → −300, −92 → −100 osv.).
      { id: 'S2', kind: 'inner', leg_y: [-300, -100] },
      { id: 'S3', kind: 'inner', leg_y: [100, 300] },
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
      ...row([-400, -200, 0, 200, 400], -120, 16),
      ...row([-447, -223.5, 0, 223.5, 447], 122, 12),
    ],
    rows: {},
    // GAMMEL form: ingen `kind`/`leg_y` — motoren skal regne som før v6.
    stirrups: [{ id: 'S1' }],
  },
};

/**
 * Eksemplene skal være GYLDIGE snitt som appen regner: ingen feil og ingen advarsler
 * fra `validate()`. (Med h = 300 og c200 som spec §7 først sa, var s_l,max ≈ 186 mm
 * < 200 og appen nektet å regne — derfor h = 350, og Ø12 i eksempel 4 for ρ_w,min.)
 *
 * UNNTAK, med vilje: eksempel 4 er referansen for det enkle oppsettet (én ytre rad med
 * to bein over b = 1000) og bærer NØYAKTIG én advarsel, s_t = 918 > s_t,max = 221 mm
 * (EC2 9.2.2(8)). Den kom med gjennomgangsrunden (`legs >= 2`); motorens svar er
 * uendret, og det er nettopp derfor eksempel 1 trenger de indre bøylene.
 */
const EXPECTED_ISSUES = {
  'ex4-reference-single-group': ['warning:stirrup_legs_spacing_exceeds_max'],
};

const near = (a, b) => Math.abs(a - b) < 1e-9;

for (const name of Object.keys(EXAMPLES)) {
  test(`${name}: fila er oppskriften (regenerer med gen-v6-examples.mjs)`, () => {
    const file = readExample(name);
    const fresh = toDocument(EXAMPLES[name]());
    assert.deepEqual(file.state, JSON.parse(JSON.stringify(fresh.state)));
  });

  test(`${name}: laster, validerer uten feil (og uten advarsler utover de forventede), og gir en payload`, () => {
    const state = load(name);
    assert.deepEqual(validate(state).map((m) => `${m.severity}:${m.code}`), EXPECTED_ISSUES[name] || []);
    assert.doesNotThrow(() => buildPayload(state));
  });

  // Payloaden CPython-motoren regner i `tests/python/test_v6_examples_end_to_end.py`
  // er appens EGEN payload for fila — ikke en avskrift. Regenerer med
  // gen-v6-example-payloads.mjs når eksemplet endres med vilje.
  test(`${name}: fixtures/payload-v6 er appens payload for fila`, () => {
    const fixture = JSON.parse(readFileSync(fileURLToPath(
      new URL(`./fixtures/payload-v6-${name}.json`, import.meta.url)), 'utf8'));
    assert.deepEqual(examplePayload(name), fixture);
  });

  test(`${name}: én ULS- og én kvasi-permanent kombinasjon`, () => {
    const types = load(name).combos.map((c) => c.type);
    assert.deepEqual(types, ['uls', 'quasi_permanent']);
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

// Indre bein og bindere omfar et jern: de går til nærmeste ledige jern uten
// avstandsvindu (−276 → −300 ligger 24 mm unna, utenfor det gamle vinduet på
// 19,5 mm som fortsatt gjelder ekstra bein i en ytre rad). Dette er håndregningens tall.
test('ex1: indre bein lik håndregningen ([-300, -100] og [100, 300])', () => {
  const sts = buildPayload(load('ex1-wide-beam-two-groups')).section.shear.stirrups;
  assert.deepEqual(sts[1].leg_y, [-300, -100]);
  assert.deepEqual(sts[2].leg_y, [100, 300]);
});
