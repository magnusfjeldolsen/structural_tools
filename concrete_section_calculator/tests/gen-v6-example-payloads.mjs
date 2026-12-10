/**
 * Skriver payloaden appen sender for hvert v6-eksempel (`examples/*.json`) til
 * `fixtures/payload-v6-<navn>.json`. Kjøres for hånd når et eksempel endres:
 *
 *   node concrete_section_calculator/tests/gen-v6-example-payloads.mjs
 *
 * HVORFOR. `test_bar_groups.py` sammenlikner motoren med håndregningen på payloader
 * skrevet for hånd i Python — det beviser motoren, men ikke at APPEN sender det samme.
 * Disse filene er JS-sidas ekte payload: `v6-examples.test.mjs` påstår at de er
 * nøyaktig det `buildPayload` gir for eksempelfila (ingen stille drift), og
 * `tests/python/test_v6_examples_end_to_end.py` kjører dem gjennom CPython-motoren og
 * mot håndregningen. Slik går kjeden fil → store → payload → motor → håndregning uten
 * at noen av testsuitene trenger den andre sitt kjøremiljø.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildPayload } from '../js/payload.js';
import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';
import { EXAMPLES } from './v6-example-states.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/** Samme vei som «Load JSON»: fil → `fromDocument` → `replaceState` → `buildPayload`. */
export function examplePayload(name) {
  const doc = JSON.parse(readFileSync(here(`../examples/${name}.json`), 'utf8'));
  const { state } = fromDocument(doc);
  const store = createStore();
  store.replaceState(state);
  return JSON.parse(JSON.stringify(buildPayload(store.getState(), { analysis: 'bending' })));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const name of Object.keys(EXAMPLES)) {
    writeFileSync(here(`./fixtures/payload-v6-${name}.json`),
      `${JSON.stringify(examplePayload(name), null, 2)}\n`);
    console.log(`wrote fixtures/payload-v6-${name}.json`);
  }
}
