/**
 * v6-legacy.test.mjs — spec v6 §0 punkt 4: en tilstand UTEN de nye feltene gir
 * BIT-IDENTISK payload, samme valideringsmeldinger, samme `dc`, samme
 * jernkoordinater og samme figur som før v6.
 *
 * Fasiten (`fixtures/v6-legacy-golden.json`) er skrevet med koden FØR v6, i en
 * egen commit, av `gen-v6-legacy-golden.mjs`. Den skal ikke regenereres for å få
 * denne testen grønn — se `v6-legacy-states.mjs`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { legacySnapshot } from './v6-legacy-snapshot.mjs';
import { LEGACY_STATES } from './v6-legacy-states.mjs';
import { buildPayload } from '../js/payload.js';
import { fromDocument, toDocument } from '../js/serialize.js';

const GOLDEN = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/v6-legacy-golden.json', import.meta.url)), 'utf8'
));

test('fasiten dekker alle de gamle tilstandene, og ingen ekstra', () => {
  assert.deepEqual(Object.keys(GOLDEN), Object.keys(LEGACY_STATES));
});

for (const [name, build] of Object.entries(LEGACY_STATES)) {
  test(`${name}: payloaden er BIT-IDENTISK med før v6`, () => {
    assert.equal(legacySnapshot(build()).payload, GOLDEN[name].payload);
  });

  test(`${name}: validering, dc, jern, bøyle og figur er uendret`, () => {
    const now = legacySnapshot(build());
    assert.deepEqual(now.validate, GOLDEN[name].validate);
    assert.deepEqual(now.dc, GOLDEN[name].dc);
    assert.deepEqual(now.bars, GOLDEN[name].bars);
    assert.equal(now.stirrup, GOLDEN[name].stirrup);
    assert.equal(now.svg, GOLDEN[name].svg);
  });

  test(`${name}: lagre → laste gir samme payload, uten nye nøkler i lag eller bøyler`, () => {
    const state = build();
    const back = fromDocument(JSON.parse(JSON.stringify(toDocument(state)))).state;
    assert.equal(JSON.stringify(buildPayload(back)), GOLDEN[name].payload);
    for (const l of back.layers) {
      for (const key of ['row_with', 'y_offset']) assert.ok(!(key in l), `${l.id} fikk ${key}`);
      if (l.mode !== 'spacing') assert.ok(!('spacing' in l), `${l.id} fikk spacing`);
    }
    for (const st of back.shear.stirrups) {
      assert.ok(!('kind' in st) && !('leg_y' in st), `${st.id} fikk kind/leg_y`);
    }
  });
}
