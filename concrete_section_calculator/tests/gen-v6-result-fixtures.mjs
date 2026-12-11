/**
 * Skriver motorsvarene for de fire v6-eksemplene til `fixtures/v6-result-*.json`,
 * regnet fra de COMMITTEDE payloadfixturene `fixtures/payload-v6-*.json` (som
 * `v6-examples.test.mjs` holder i takt med `examples/`), slik at resultatpanelet og rapporten kan testes
 * mot EKTE radmodus-svar (`shear.rows`, `st_actual`, …) uten Pyodide.
 *
 *
 * Kjøres for hånd, med vilje (som `gen-prestress-fixture.mjs`):
 *
 *     node concrete_section_calculator/tests/gen-v6-result-fixtures.mjs
 *
 * Krever `python` med `structuralcodes` på PATH. Fila og testene som leser den er
 * et øyeblikksbilde: endres eksemplene, kjøres denne på nytt.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const NAMES = [
  'ex1-wide-beam-two-groups',
  'ex2-beam-interleaved-and-link',
  'ex3-mixed-fywk',
  'ex4-reference-single-group',
];

const PY = `
import json, sys
sys.path.insert(0, sys.argv[1])
import engine
payload = json.loads(sys.stdin.read())
print(json.dumps(engine.run(payload)))
`;

for (const name of NAMES) {
  // Navnet er IKKE `result-*.json`: de filene eies av `docs/fixture-generator.py`, og
  // `test_fixtures.py` krever at den bygger hver eneste av dem.
  const payload = JSON.parse(readFileSync(here(`./fixtures/payload-v6-${name}.json`), 'utf8'));
  payload.analysis = 'bending';
  const out = execFileSync('python', ['-c', PY, here('../python')], {
    input: JSON.stringify(payload),
    maxBuffer: 64 * 1024 * 1024,
  }).toString();
  const result = JSON.parse(out.trim().split('\n').pop());
  writeFileSync(here(`./fixtures/v6-result-${name}.json`), JSON.stringify(result, null, 2) + '\n');
  console.log(`${name}: ok=${result.ok !== false}`);
}
