/**
 * shorthand-master.mjs — korthåndsparseren slik den var på origin/master (før sak
 * #102), og korpuset `v6-ui.test.mjs` kjører den nye parseren mot.
 *
 * Testen sjekker at den nye parseren gir NØYAKTIG det samme for hver linje den gamle
 * ga et fornuftig lag av, unntatt klassene som er endret med vilje (listet i testen).
 * Funksjonen er kopiert ordrett fra
 * `git show origin/master:concrete_section_calculator/js/ui.js` (linje 316–354);
 * `suggestedDc` er byttet med en markør, fordi en avledet d_c ikke er en del av
 * tolkningen (den regnes nå av storen, se `planShorthand`).
 */

const suggestedDc = () => 'derived';

// ---- ordrett fra origin/master ----
export function parseShorthandMaster(raw, state = {}) {
  let t = ` ${String(raw ?? '').toLowerCase().replace(/,/g, '.').trim()} `;
  if (!t.trim()) return null;

  let edge = 'bottom';
  if (/\b(ok|overkant|topp|top|t)\b/.test(t)) {
    edge = 'top';
    t = t.replace(/\b(ok|overkant|topp|top|t)\b/g, ' ');
  } else {
    t = t.replace(/\b(uk|underkant|bunn|bottom|b)\b/g, ' ');
  }

  let spacing = null;
  let m = t.match(/(?:c\/?c|cc|c|\/)\s*(\d+(?:\.\d+)?)/);
  if (m) { spacing = Number(m[1]); t = t.replace(m[0], ' '); }

  let count = null;
  let dia = null;
  m = t.match(/(\d+)\s*[x×*]\s*(?:ø|o)?\s*(\d+(?:\.\d+)?)/);
  if (m) { count = Number(m[1]); dia = Number(m[2]); t = t.replace(m[0], ' '); }
  if (dia === null) {
    m = t.match(/(\d+)\s*ø\s*(\d+(?:\.\d+)?)/);
    if (m) { count = Number(m[1]); dia = Number(m[2]); t = t.replace(m[0], ' '); }
  }
  if (dia === null) {
    m = t.match(/ø\s*(\d+(?:\.\d+)?)/);
    if (m) { dia = Number(m[1]); t = t.replace(m[0], ' '); }
  }
  if (dia === null || !(dia > 0)) return null;

  const rest = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const dcGiven = rest.length > 0;
  const dc = dcGiven ? rest[0] : suggestedDc(state, dia);

  if (spacing !== null) {
    return { mode: 'spacing', dia, spacing, edge, dc, dcGiven };
  }
  return { mode: 'bars', dia, count: count === null ? 1 : count, edge, dc, dcGiven };
}
// ---- slutt ----

/** Korpuset: alle kombinasjoner av skrivemåtene som har vært i bruk, pluss feilskrivinger. */
export function corpusLines() {
  const bars = ['3Ø20', '3ø20', '3 Ø 20', '2x25', '2X25', '2×25', '2*25', '2xo25', '2xø25', 'Ø16', 'ø12', '1Ø32', '12Ø10', '3Ø20,5'];
  const spacings = ['', 'c150', 'c 150', 'cc150', 'c/c150', 'c/c 150', '/150', 'c150mm', 'c113.5', 'c113,5'];
  const edges = ['', 'b', 't', 'uk', 'ok', 'bottom', 'top', 'underkant', 'overkant', 'bunn', 'topp'];
  const dcs = ['', '50', '45.5', '45,5', '31'];
  const out = new Set();
  for (const b of bars) for (const s of spacings) for (const e of edges) for (const d of dcs) {
    out.add([b, s, e, d].filter(Boolean).join(' '));
  }
  // Andre rekkefølger og feilskrivinger brukere faktisk lager.
  for (const l of [
    'b 3Ø20 50', 't 50 2x25', '50 3Ø20 b', 'Ø12 b c150 31', '3Ø20 b 50 60', '3Ø20 t b', '3Ø20 b t',
    'Ø16 o100', '3Ø16 o100 b', 'Ø16 c200 o100', '3Ø20 foo', '3Ø20 b dc50', '3Ø20 b dc 50', '3Ø20 b dc=50',
    '3Ø20 2Ø16 b', '5Ø16 c200 + 4Ø12 c200 b', '+ 3Ø12 b', '+L1 3Ø12 b', '0Ø20 b', 'Ø0 b', '3Ø20 b -50',
    '3Ø20 mm', '3Ø20 t50', '3Ø20t', '2x25t 40', 'Ø12 c150t', 'Ø12 s150 b', '5Ø16 s200 b', '3Ø20b', '3Ø20 b50', 'hei', '', '   ', 'Ø', '3Ø', 'x25',
    '5Ø16 c200 b', '4Ø12 c200 o100 b 41', 'Ø10/150 t 40', 'Ø12 c113 b 31', '3Ø20 b 50', '2x25 t 60',
  ]) out.add(l);
  return [...out];
}

