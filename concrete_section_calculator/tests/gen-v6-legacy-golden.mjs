/**
 * Skrev `fixtures/v6-legacy-golden.json` med koden FØR v6 (commit 2c5b596):
 * payload, valideringsmeldinger, `dc` og jernkoordinater for hver tilstand i
 * `v6-legacy-states.mjs`. Se den fila for hvorfor fasiten ikke skal regenereres.
 *
 *   node concrete_section_calculator/tests/gen-v6-legacy-golden.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { legacySnapshot } from './v6-legacy-snapshot.mjs';
import { LEGACY_STATES } from './v6-legacy-states.mjs';

const out = fileURLToPath(new URL('./fixtures/v6-legacy-golden.json', import.meta.url));
const doc = {};
for (const [name, build] of Object.entries(LEGACY_STATES)) doc[name] = legacySnapshot(build());
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`wrote ${out}`);
