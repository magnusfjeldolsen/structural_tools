/**
 * Skriver `examples/*.json` fra `v6-example-states.mjs`. Kjøres for hånd når et
 * eksempel endres med vilje:
 *
 *   node concrete_section_calculator/tests/gen-v6-examples.mjs
 *
 * `saved_at` er fast, så fila bare endrer seg når tilstanden gjør det.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { toDocument } from '../js/serialize.js';
import { EXAMPLES } from './v6-example-states.mjs';

const dir = fileURLToPath(new URL('../examples/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const [name, build] of Object.entries(EXAMPLES)) {
  const doc = { ...toDocument(build()), saved_at: '2026-12-10T00:00:00.000Z' };
  writeFileSync(`${dir}${name}.json`, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`wrote examples/${name}.json`);
}
