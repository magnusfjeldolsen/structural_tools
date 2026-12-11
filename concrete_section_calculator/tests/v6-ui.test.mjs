/**
 * v6-ui.test.mjs — sak #102, grensesnittet (spec §5): korthånd, armeringslista,
 * bøyleradene i skjærpanelet, figuren, resultat og rapport.
 *
 * FIGUR MOT MODELL: for de fire eksemplene i `examples/` skal jernsentrene og
 * bøylebeina i SVG-en være NØYAKTIG tallene `buildPayload` sender for samme
 * tilstand (etter tegnemålestokken). Det er spec §8 sitt krav, og det eneste som
 * hindrer at figuren og motoren beskriver to ulike snitt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildPayload } from '../js/payload.js';
import { validate as validateState } from '../js/section.js';
import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';
import { drawSection, sectionViewBox, stirrupRowsGeometry } from '../js/section-draw.js';
import { buildReportHtml } from '../js/report.js';
import {
  CODE_MESSAGES, ENGINE_CODES, VALIDATION_CODES, checkRows, describeWarning, messageForCode,
  shearDetailingRows, shearRowLines, shearRowsMode, SHEAR_ROW_COLUMNS, shearRowCells,
  CHECK_LABELS, OPTIONAL_CHECKS, crackSpacingNote,
} from '../js/results.js';
import {
  EXAMPLE_FILES, SHORTHAND_HELP, STIRRUP_LEGS_HELP, applyShorthand, barsText, issueFlags, wideBeamSummary, issueTarget, stirrupLegsText, validationDetail, exampleUrl, layerRowHtml, parseShorthand, planShorthand, shearPanel, shearRowsHtml,
  shorthandOf, shorthandPreview, validationWhere,
} from '../js/ui.js';
import { corpusLines, parseShorthandMaster } from './shorthand-master.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const json = (p) => JSON.parse(readFileSync(here(p), 'utf8'));
const NAMES = [
  'ex1-wide-beam-two-groups',
  'ex2-beam-interleaved-and-link',
  'ex3-mixed-fywk',
  'ex4-reference-single-group',
];
const exampleState = (name) => fromDocument(json(`../examples/${name}.json`)).state;
const v6Result = (name) => json(`./fixtures/v6-result-${name}.json`);

/* ------------------------------------------------------------------ *
 * Korthånd
 * ------------------------------------------------------------------ */

const BEAM = { sectionType: 'beam', cover: 35, cover_side: 35, layers: [
  { id: 'L1', mode: 'bars', dia: 16, count: 5, edge: 'bottom', dc: 53 },
  { id: 'L2', mode: 'bars', dia: 12, count: 5, edge: 'top', dc: 51 },
], shear: { stirrups: [{ id: 'S1', dia: 10, spacing: 200, legs: 2, fywk: 500 }] } };

test('korthånd: alt som ble godtatt før, tolkes likt (ingen nye nøkler)', () => {
  const cases = {
    '3Ø20 b 50': { mode: 'bars', dia: 20, count: 3, edge: 'bottom', dc: 50, dcGiven: true },
    '2x25 t 60': { mode: 'bars', dia: 25, count: 2, edge: 'top', dc: 60, dcGiven: true },
    'Ø12 c113 b 31': { mode: 'spacing', dia: 12, spacing: 113, edge: 'bottom', dc: 31, dcGiven: true },
    'Ø10/150 t 40': { mode: 'spacing', dia: 10, spacing: 150, edge: 'top', dc: 40, dcGiven: true },
    '2xo25 uk 45': { mode: 'bars', dia: 25, count: 2, edge: 'bottom', dc: 45, dcGiven: true },
  };
  // Platelagene (`Ø12 c113`) tolkes i en PLATE: i en bjelke er c/c uten antall nå
  // «n jern som får plass» (sluttrunden, punkt 1 — egen test i v6-final.test.mjs).
  for (const [line, want] of Object.entries(cases)) {
    const st = want.mode === 'spacing' ? { ...BEAM, sectionType: 'slab' } : BEAM;
    assert.deepEqual(parseShorthand(line, st), want, line);
  }
  // Uleselig er en FEIL med forklaring, ikke `null` (tom linje er fortsatt `null`).
  assert.match(parseShorthand('hei', BEAM).error, /No bar size/);
  assert.equal(parseShorthand('   ', BEAM), null);
});

/**
 * DIFFERENSIALKORPUS mot origin/master (`shorthand-master.mjs` er den gamle parseren
 * ordrett). Hver linje den gamle ga et lag av, gir det samme laget nå — unntatt
 * klassene under, som er endret med vilje og hver har sin egen sjekk.
 */
const REJECTED_ON_PURPOSE = new Map([
  ['3Ø20 b 50 60', /Two d_c values/], // før: første tall, det andre forsvant
  ['3Ø20 t b', /Both top and bottom/], // før: top, b forsvant
  ['3Ø20 b t', /Both top and bottom/],
  ['Ø16 o100', /needs a bar count and a c\/c/], // før: d_c 100
  ['3Ø16 o100 b', /needs a bar count and a c\/c/],
  ['Ø16 c200 o100', /needs a bar count and a c\/c/],
  ['3Ø20 foo', /Don’t understand “foo”/], // før: ukjent tekst ignorert
  ['3Ø20 b -50', /Don’t understand “-50”/], // før: d_c 50
  ['3Ø20 2Ø16 b', /Two bar sizes in one group/], // før: d_c 2 (!)
  ['0Ø20 b', /Bar count 0/],
  ['+L1 3Ø12 b', /L1 does not exist/],
]);

test('korthånd: differensialkorpus mot origin/master — likt, unntatt klassene som er endret med vilje', () => {
  const keys = ['mode', 'dia', 'count', 'spacing', 'edge', 'dcGiven'];
  const tally = {};
  const count = (k) => { tally[k] = (tally[k] || 0) + 1; };
  for (const line of corpusLines()) {
    for (const [kind, st] of [['beam', { sectionType: 'beam', layers: [] }], ['slab', { sectionType: 'slab', layers: [] }]]) {
      const m = parseShorthandMaster(line, st);
      const n = parseShorthand(line, st);
      const where = `«${line}» (${kind})`;
      if (!m) {
        assert.ok(n === null || n.error, `${where}: den gamle avviste, den nye skal også`);
        count('rejected by both');
        continue;
      }
      const slabOffset = kind === 'slab' && /(?<![a-zø×*])o\s*-?\d/.test(line);
      if (REJECTED_ON_PURPOSE.has(line) || slabOffset) {
        assert.ok(n && n.error, `${where}: skal avvises`);
        if (REJECTED_ON_PURPOSE.has(line) && !slabOffset) {
          assert.match(n.error, REJECTED_ON_PURPOSE.get(line), where);
        }
        count('now rejected with a message');
        continue;
      }
      assert.ok(n && !n.error, `${where}: ${n && n.error}`);
      if (line.includes('+')) { count('+ = same row / several groups'); continue; }
      if (/(?<![a-zø])s\s*\d/i.test(line)) {
        assert.equal(n.spacing, Number(line.match(/s\s*(\d+)/i)[1]), where);
        count('s200 = c/c (was d_c)');
        continue;
      }
      if (/dc/i.test(line)) {
        assert.equal(n.dc, 50, where);
        assert.equal(n.dcGiven, true, where);
        count('dc50 = d_c (was c/c 50)');
        continue;
      }
      if (kind === 'beam' && m.mode === 'spacing' && !/\d\s*[ø×x*]/i.test(line)) {
        // Sluttrunden: c/c uten antall i en bjelke = så mange jern som får plass.
        assert.equal(n.mode, 'bars', where);
        assert.equal(n.fit, true, where);
        assert.equal(n.spacing, m.spacing, where);
        count('beam Ød c/s = as many bars as fit (was per metre)');
        continue;
      }
      if (kind === 'beam' && m.mode === 'spacing' && /\d\s*[ø×x*]/i.test(line)) {
        assert.equal(n.mode, 'bars', where);
        assert.equal(n.spacing, m.spacing, where);
        assert.ok(n.count >= 1, where);
        count('beam nØd c/s = bar group at c/c (v6; was per metre, count dropped)');
        continue;
      }
      if (/\d\s*t(?![a-z])|(?<![a-z])t\d/i.test(line) && m.edge === 'bottom') {
        assert.equal(n.edge, 'top', where);
        count('t glued to a number = top (was silently bottom)');
        continue;
      }
      for (const k of keys) assert.equal(n[k], m[k], `${where}: ${k}`);
      if (m.dcGiven) assert.equal(n.dc, m.dc, `${where}: dc`);
      count('identical');
    }
  }
  // Rapporten i sluttmeldingen leser disse tallene; klassene skal finnes.
  // > 8000: sluttrunden flyttet ~1000 bjelkelinjer `Ø c/c` uten antall til egen klasse.
  assert.ok(tally.identical > 8000, JSON.stringify(tally));
  for (const k of ['now rejected with a message', 's200 = c/c (was d_c)', 'dc50 = d_c (was c/c 50)',
    'beam nØd c/s = bar group at c/c (v6; was per metre, count dropped)', 't glued to a number = top (was silently bottom)',
    'beam Ød c/s = as many bars as fit (was per metre)']) {
    assert.ok(tally[k] > 0, `${k}: ${JSON.stringify(tally)}`);
  }
});

test('korthånd: to grupper på én linje havner i SAMME rad; kant og d_c gjelder raden', () => {
  const s = createStore();
  s.patch('geometry', { b: 1000, h: 350 });
  s.removeLayer?.('L1');
  for (const l of s.getState().layers) s.removeLayer(l.id);
  const st = s.getState();
  const p = parseShorthand('5Ø16 c200 + 4Ø12 c200 b', st);
  assert.equal(p.groups.length, 2);
  assert.deepEqual(p.groups[1], { mode: 'bars', dia: 12, count: 4, spacing: 200 });
  assert.equal(p.dcGiven, false, '«+ 4» er ikke en d_c');
  const ids = applyShorthand(s, planShorthand(p, st).parsed);
  const layers = s.getState().layers;
  assert.equal(ids.length, 2);
  assert.equal(layers.find((l) => l.id === ids[1]).row_with, ids[0]);
  assert.ok(layers.every((l) => l.edge === 'bottom'));
  assert.match(shorthandPreview(p, st), /one new row · at c\/c 16-12-16-12-16-12-16-12-16/);
  // `s200` er det samme som `c200`.
  assert.deepEqual(parseShorthand('5Ø16 s200 b', st), parseShorthand('5Ø16 c200 b', st));
});

test('korthånd: forhåndsvisningen er det som legges inn (samme vei), også stablet d_c', () => {
  const s = createStore();
  s.patch('geometry', { b: 400, h: 600 });
  s.updateLayer('L1', { dia: 16, count: 3 }); // bunnrad på d_c 53 (35 + 10 + 8)
  const st = s.getState();
  const line = '4Ø16 b';
  const html = shorthandPreview(parseShorthand(line, st), st);
  const plan = planShorthand(parseShorthand(line, st), st);
  const shown = Number(html.match(/d<sub>c<\/sub> ([\d.]+)/)[1]);
  const [id] = applyShorthand(s, plan.parsed);
  const added = s.getState().layers.find((l) => l.id === id);
  assert.equal(shown, Number(added.dc.toFixed(1)), html);
  assert.ok(added.dc > 80, 'stablet innenfor raden som finnes, ikke oppå den');
});

test('korthånd: ukjent tekst, o uten c/c og d_c utenfor bøylen stopper linja med grunnen', () => {
  const s = createStore();
  const st = s.getState();
  const dcMin = Number(st.cover) + 12 + 10; // standardbøyle Ø12, Ø20
  const low = planShorthand(parseShorthand('3Ø20 b 30', st), st);
  assert.equal(low.errors.length, 1);
  assert.match(low.errors[0], new RegExp(`outside the stirrup — needs ≥ cover ${st.cover} \\+ stirrup Ø12 \\+ Ø20/2 = ${dcMin}\\.0 mm`));
  assert.equal(planShorthand(parseShorthand(`3Ø20 b ${dcMin}`, st), st).errors.length, 0);
  assert.match(shorthandPreview(parseShorthand('Ø16 o100', st), st), /text-rose-400.*needs a bar count and a c\/c/);
  assert.match(shorthandPreview(parseShorthand('3Ø20 b x', st), st), /Don’t understand “x”/);
});

test('korthånd: kollisjon sies med tall; samme c/c uten o forskyves s/2 når det løser den', () => {
  const s = createStore();
  s.patch('geometry', { b: 1000, h: 350 });
  for (const l of s.getState().layers) s.removeLayer(l.id);
  s.addLayer({ mode: 'bars', dia: 16, count: 4, spacing: 200, edge: 'bottom' });
  const st = s.getState();
  const id = st.layers[0].id;
  // 4Ø12 c200 sentrert ligger OPPÅ 4Ø16 c200 sentrert — automatisk forskyvning løser det.
  const p = parseShorthand(`+${id} 4Ø12 c200 b`, st);
  const plan = planShorthand(p, st);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.parsed.y_offset, 100);
  assert.match(shorthandPreview(p, st), /offset 100 mm \(auto\), interleaved/);
  // Med en eksplisitt o0-lignende kollisjon som IKKE kan forskyves bort (annen c/c):
  const bad = planShorthand(parseShorthand(`+${id} 4Ø12 c210 b`, st), st);
  assert.match(bad.errors.join(' '), new RegExp(`collides with ${id}: Ø12 \\(new\\) and Ø16 \\(${id}\\) overlap by 9\\.0 mm, `
    + 'EC2 8\\.2\\(2\\) needs 21\\.0 mm \\(4 neighbouring pairs too close\\) — add an offset, e\\.g\\. o105'));
  assert.doesNotMatch(shorthandPreview(parseShorthand(`+${id} 4Ø12 c210 b`, st), st), /interleaved|at c\/c/);
  // 5 + 5 på c/c 200 i en 1000-bjelke: forskyvningen ville lagt jern utenfor bøylen —
  // da foreslås IKKE «o100».
  const s5 = createStore();
  s5.patch('geometry', { b: 1000, h: 350 });
  for (const l of s5.getState().layers) s5.removeLayer(l.id);
  const f5 = s5.addLayer({ mode: 'bars', dia: 16, count: 5, spacing: 200, edge: 'bottom' });
  const p5 = planShorthand(parseShorthand(`+${f5.id} 5Ø12 c200 b`, s5.getState()), s5.getState());
  assert.match(p5.errors.join(' '), /an offset of 100 would put bars outside the stirrup — use fewer bars or a separate row/);
  assert.doesNotMatch(p5.errors.join(' '), /e\.g\. o100/);
});

test('korthånd: hvert eksempel i ?-hjelpen godtas, og hjelpen har eksemplene oppdraget ber om', () => {
  const s = createStore();
  s.patch('geometry', { b: 1000, h: 350 });
  const st = s.getState();
  for (const { line } of SHORTHAND_HELP) {
    const p = parseShorthand(line, line.startsWith('Ø12 c150') ? { ...st, sectionType: 'slab' } : st);
    assert.ok(p && !p.error, `${line}: ${p && p.error}`);
  }
  const lines = SHORTHAND_HELP.map((r) => r.line).join('\n');
  for (const want of ['4Ø16 b', '+ 3Ø12 b', '5Ø16 c200 + 4Ø12 c200 b', '+L1 2Ø20 b', 'o100']) assert.ok(lines.includes(want), want);
  const help = SHORTHAND_HELP.map((r) => r.help).join(' ');
  assert.match(help, /t = top, b = bottom/);
  assert.match(help, /d_c/);
  const html = readFileSync(here('../index.html'), 'utf8');
  assert.match(html, /<h2 class="font-semibold">Shorthand<\/h2>/);
  assert.match(html, /id="help-shorthand"/);
});

test('korthånd: +L9 som ikke finnes, annen kant, id-er som ikke er L<n>, og blanding av antall og per meter', () => {
  const st = { ...BEAM, layers: [...BEAM.layers, { id: 'UK1', mode: 'bars', dia: 20, count: 2, edge: 'bottom', dc: 55 }] };
  assert.match(parseShorthand('+L9 2Ø20 b', st).error, /^L9 does not exist/);
  assert.match(parseShorthand('+L1 2Ø20 t', st).error, /L1 is on the bottom edge — write b/);
  assert.equal(parseShorthand('+L1 2Ø20', st).edge, 'bottom', 'kanten følger laget når den ikke er skrevet');
  assert.equal(parseShorthand('+UK1 2Ø16 b', st).row_with, 'UK1');
  assert.equal(parseShorthand('+uk1 2Ø16', st).row_with, 'UK1');
  const joined = { id: 'X', mode: 'bars', dia: 16, count: 2, edge: 'bottom', dc: 53, row_with: 'UK1' };
  assert.equal(shorthandOf(joined), '+UK1 2Ø16 b 53');
  assert.equal(parseShorthand(shorthandOf(joined), st).row_with, 'UK1');
  const slab = { sectionType: 'slab', layers: [{ id: 'L1', mode: 'spacing', dia: 12, spacing: 150, edge: 'bottom', dc: 40 }] };
  assert.match(parseShorthand('+L1 4Ø12 c200', { ...slab, sectionType: 'beam' }).error, /cannot mix a bar count .* with bars per metre/);
  assert.doesNotMatch(parseShorthand('+L1 4Ø12 c200', { ...slab, sectionType: 'beam' }).error, /c\/c cannot be mixed/);
});

test('korthånd: «+» legger gruppa i samme rad som siste lag på kanten', () => {
  const p = parseShorthand('+ 4Ø12 b', BEAM);
  assert.equal(p.row_with, 'L1');
  assert.equal(p.count, 4);
  assert.equal(p.dcGiven, false, '«+» er ikke en d_c');
  assert.equal(parseShorthand('+ 2Ø12 t', BEAM).row_with, 'L2');
  // Eksplisitt mål — formen `shorthandOf` skriver.
  assert.equal(parseShorthand('+L1 3Ø12 b', BEAM).row_with, 'L1');
  // Ingen lag på kanten: forespurt, men ingen peker.
  const none = parseShorthand('+ 2Ø12 b', { ...BEAM, layers: [] });
  assert.equal(none.rowRequested, true);
  assert.ok(!('row_with' in none));
});

test('korthånd: c200 er c/c i en bjelke (med antall), o100 forskyvning; plata uendret', () => {
  const { dc: _dc, ...cc } = parseShorthand('5Ø16 c200 b', BEAM);
  assert.deepEqual(cc, { mode: 'bars', dia: 16, count: 5, spacing: 200, edge: 'bottom', dcGiven: false });
  const off = parseShorthand('4Ø12 c200 o100 b 41', BEAM);
  assert.equal(off.spacing, 200);
  assert.equal(off.y_offset, 100);
  assert.equal(off.dc, 41, 'o100 er ikke d_c');
  assert.equal(parseShorthand('4Ø12 c200 o-50 b', BEAM).y_offset, -50);
  // I en plate er c200 fortsatt platelagets c/c.
  assert.equal(parseShorthand('5Ø16 c200 b', { sectionType: 'slab' }).mode, 'spacing');
});

test('korthånd: shorthandOf → parseShorthand runder de nye feltene', () => {
  const layers = [
    { id: 'L1', mode: 'bars', dia: 16, count: 5, spacing: 200, edge: 'bottom', dc: 53 },
    { id: 'L2', mode: 'bars', dia: 12, count: 4, spacing: 200, y_offset: -25, row_with: 'L1', edge: 'bottom', dc: 51 },
    { id: 'L3', mode: 'bars', dia: 12, count: 5, edge: 'top', dc: 51 },
  ];
  const state = { ...BEAM, layers };
  for (const l of layers) {
    const p = parseShorthand(shorthandOf(l), state);
    for (const key of ['mode', 'dia', 'count', 'spacing', 'y_offset', 'row_with', 'edge', 'dc']) {
      assert.equal(p[key], l[key], `${l.id}.${key} fra «${shorthandOf(l)}»`);
    }
  }
  // Et lag uten de nye feltene gir den gamle strengen.
  assert.equal(shorthandOf(layers[2]), '5Ø12 t 51');
});

test('korthånd: forhåndsvisningen sier hva som skjer, med jernrekkefølgen fra plasseringen', () => {
  const s = createStore();
  s.patch('geometry', { b: 400, h: 600 });
  s.updateLayer('L1', { dia: 25, count: 3 });
  const st = s.getState();
  const html = shorthandPreview(parseShorthand('+ 2Ø16 b', st), st);
  assert.match(html, /same row as L1/);
  assert.match(html, /auto-interleaved 25-16-25-16-25/);
  // Ø16 i samme rad som Ø25: d_c = overdekning + bøyle + 8, ikke stablet innenfor.
  const dc = Number(st.cover) + 12 + 8;
  assert.ok(html.includes(`d<sub>c</sub> ${dc.toFixed(1)}`), html);
  // Et vanlig lag: den gamle linja.
  assert.match(shorthandPreview(parseShorthand('3Ø20 b 50', st), st), /^→ 3 × Ø20 · Bottom · d<sub>c<\/sub> 50\.0 · A/);
  assert.match(shorthandPreview(parseShorthand('+ 2Ø12 t', st), st), /no layer on the top edge/);
});

/* ------------------------------------------------------------------ *
 * Armeringslista og validering
 * ------------------------------------------------------------------ */

test('armeringsraden: uten radmerke er markupen den gamle; et delt lag rykkes inn uten ny tab-stopp', () => {
  const view = { id: 'L2', edge: 'bottom', label: 'x', dc: 'd', facts: 'f' };
  const plain = layerRowHtml(view);
  assert.ok(!plain.includes('data-row-tag') && !plain.includes('lrow-nested'));
  const nested = layerRowHtml({ ...view, rowTag: 'same row as L1', nested: true });
  assert.match(nested, /data-row-tag="L2">same row as L1</);
  assert.match(nested, /lrow-nested/);
  const count = (h) => (h.match(/<button\b/g) || []).length;
  assert.equal(count(nested), count(plain), 'merket skal ikke være en knapp');
});

test('validationWhere: v6-kodene sier hvilket lag/hvilken bøylerad', () => {
  const state = { layers: [{ id: 'L1' }, { id: 'L2' }], shear: { stirrups: [{ id: 'S1' }, { id: 'S2' }] } };
  assert.match(validationWhere({ code: 'row_bars_too_close', field: 'layers.1.count' }, state), /layer L2/);
  assert.match(validationWhere({ code: 'stirrup_legs_invalid', field: 'shear.stirrups.1.legs' }, state), /stirrup row S2/);
  // Gammel kode, én rad: ingenting lagt til.
  const one = { ...state, shear: { stirrups: [{ id: 'S1' }] } };
  assert.equal(validationWhere({ code: 'stirrup_spacing_exceeds_max', field: 'shear.stirrups.0.spacing' }, one), '');
  assert.match(validationWhere({ code: 'stirrup_spacing_exceeds_max', field: 'shear.stirrups.1.spacing' }, state), /S2/);
  assert.equal(validationWhere({ code: 'layer_too_wide', field: 'layers.0.count' }, state), '');
});

/* ------------------------------------------------------------------ *
 * Koder og tekster
 * ------------------------------------------------------------------ */

test('v6-kodene har engelsk tekst, og de to fjernede sperrene er borte', () => {
  for (const code of [
    'row_with_dangling', 'row_with_cycle', 'row_with_other_edge', 'row_with_prestress',
    'row_with_mode_mismatch', 'row_bars_too_close', 'row_bars_outside_stirrup',
    'stirrup_no_outer', 'stirrup_multiple_outer', 'stirrup_kind_invalid', 'stirrup_legs_invalid',
    'stirrup_leg_y_invalid', 'stirrup_row_spacing_ignored',
  ]) {
    assert.ok(VALIDATION_CODES.includes(code), code);
    assert.ok(!messageForCode(code).includes('Unspecified'), code);
  }
  for (const code of ['stirrup_row_ignored_spacing', 'stirrup_spacing_exceeded', 'stirrup_transverse_spacing_exceeded']) {
    assert.ok(ENGINE_CODES.includes(code), code);
  }
  for (const gone of ['stirrup_mixed_fywk', 'stirrup_multiple_rows_unsupported']) {
    assert.ok(!(gone in CODE_MESSAGES), gone);
    assert.ok(!VALIDATION_CODES.includes(gone), gone);
  }
  // En ukjent kode blir aldri borte: plassholderen bærer koden, detail står.
  const w = describeWarning({ code: 'brand_new_code', detail: 'row=S2' });
  assert.match(w.message, /brand_new_code/);
  assert.equal(w.detail, 'row=S2');
});

test('validate() for eksemplene gir bare koder med tekst', async () => {
  const { validate } = await import('../js/section.js');
  for (const name of NAMES) {
    for (const issue of validate(exampleState(name))) {
      assert.ok(issue.code in CODE_MESSAGES, `${name}: ${issue.code} mangler tekst`);
    }
  }
});

/* ------------------------------------------------------------------ *
 * Resultat og rapport
 * ------------------------------------------------------------------ */

const shearOf = (result) => {
  const blk = result.bending;
  return blk.combinations.find((c) => c.id === blk.shear_governing).shear;
};

test('skjærpanelet: én linje per bøylerad i radmodus, ingenting nytt ellers', () => {
  const r1 = v6Result('ex1-wide-beam-two-groups');
  const st1 = exampleState('ex1-wide-beam-two-groups');
  const html = shearPanel(r1, st1.shear.stirrups);
  assert.equal((html.match(/data-shear-row="/g) || []).length, st1.shear.stirrups.length);
  assert.match(html, /data-shear-check="st"/);
  assert.ok(!html.includes('data-shear-check="asw_force"'), 'én f_ywk: ingen kraftlinje');

  const r3 = v6Result('ex3-mixed-fywk');
  assert.match(shearPanel(r3, exampleState('ex3-mixed-fywk').shear.stirrups), /data-shear-check="asw_force"/);

  // ex4 og de gamle fixturene: ikke radmodus, panelet som før.
  for (const r of [v6Result('ex4-reference-single-group'), json('./fixtures/result-bending-beam-300x600-combos.json')]) {
    assert.equal(shearPanel(r, []), shearPanel(r));
    assert.ok(!shearPanel(r).includes('shear-rows'));
  }
});

test('bøyleradene: summen av radbidragene er V_Rd,s, og en rad utenfor telles ikke', () => {
  for (const name of NAMES.slice(0, 3)) {
    const sh = shearOf(v6Result(name));
    assert.ok(shearRowsMode(sh));
    const lines = shearRowLines(sh, exampleState(name).shear.stirrups);
    const sum = lines.filter((l) => l.counted).reduce((a, l) => a + l.V_Rd_s, 0);
    assert.ok(Math.abs(sum - sh.V_Rd_s) < 1e-6 * sh.V_Rd_s, `${name}: ${sum} mot ${sh.V_Rd_s}`);
    assert.ok(lines.every((l) => l.dia > 0 && l.legs > 0), 'Ø og bein fra tilstanden');
  }
  // Syntetisk: rad 2 er holdt utenfor (s > s_l,max).
  const sh = {
    rows: [
      { id: 'S1', kind: 'outer', asw_s: 1, fywd: 435, V_Rd_s: 100e3, spacing: 150, sl_ok: true, counted: true },
      { id: 'S2', kind: 'inner', asw_s: 0.5, fywd: 435, V_Rd_s: 0, spacing: 400, sl_ok: false, counted: false },
    ],
    st_actual: 300, st_max: 250,
  };
  const lines = shearRowLines(sh);
  assert.equal(lines[1].status, 'not_counted');
  assert.match(shearRowsHtml(sh), /not counted/);
  const st = shearDetailingRows(sh).find((c) => c.key === 'st');
  assert.equal(st.ok, false);
  // Skjermtabellen har rapportens kolonner, i samme rekkefølge, og «counted» står.
  const html = shearRowsHtml(sh);
  const heads = [...html.matchAll(/<th(?: [^>]*)?>(.*?)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(heads, SHEAR_ROW_COLUMNS.map((c) => c.html));
  const firstRow = html.match(/<tr class="border-b border-slate-800" data-shear-row="S1">(.*?)<\/tr>/s)[1];
  const cells = [...firstRow.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
  assert.deepEqual(cells, shearRowCells(lines[0]));
  assert.ok(cells.includes(lines[0].statusText));
});

test('bøyleradene: bein-tekst uten å summere ulik c/c, hjelpetekst per type, A_sw/s oppdateres på stedet', () => {
  assert.equal(stirrupLegsText([{ legs: 2, spacing: 150 }, { legs: 2, spacing: 150 }]), '4 legs');
  assert.equal(stirrupLegsText([{ legs: 2, spacing: 150 }, { legs: 1, spacing: 300 }]), '2 legs c/c 150 + 1 leg c/c 300');
  assert.equal(STIRRUP_LEGS_HELP.inner, '2 legs per closed stirrup — 4 legs = two stirrups');
  assert.equal(STIRRUP_LEGS_HELP.link, '1 leg per link');
  assert.equal(barsText(1), '1 bar');
  assert.equal(barsText(5), '5 bars');
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  const bind = src.slice(src.indexOf('function bindStirrupRows'), src.indexOf('function setupShear'));
  // Raden bygges ikke om under redigering (`stirrupEditInFlight`), så spennet MÅ settes her.
  assert.match(bind, /stirrupEditInFlight = false;[\s\S]*data-asw=[\s\S]*asw\.innerHTML = aswText\(row\)/);
  assert.match(bind, /el\.value = fmtInput\(value/, 'samme format som når raden bygges («10», ikke «10.0»)');
  assert.doesNotMatch(src, /alle\s+\/\/\s*rader er enige|krever bare at alle\s*\n?\s*\/\/\s*rader/);
});

test('valideringsmeldingene: tall i teksten, og lenke/markering til laget eller bøyleraden', () => {
  const s = createStore();
  s.patch('geometry', { b: 1000, h: 350 });
  for (const l of s.getState().layers) s.removeLayer(l.id);
  const a = s.addLayer({ mode: 'bars', dia: 16, count: 4, spacing: 200, edge: 'bottom' });
  s.addLayer({ mode: 'bars', dia: 12, count: 4, spacing: 210, edge: 'bottom', row_with: a.id });
  let st = s.getState();
  const close = validateState(st).find((i) => i.code === 'row_bars_too_close');
  assert.ok(close, 'modellen melder kollisjonen');
  assert.match(validationDetail(close, st), /Ø\d+ \(L\d+\) and Ø\d+ \(L\d+\) overlap by [\d.]+ mm, EC2 8\.2\(2\) needs 21\.0 mm/);
  const t = issueTarget(close, st);
  assert.equal(t.kind, 'layer');
  assert.ok(st.layers.some((l) => l.id === t.id));
  assert.equal(issueFlags(validateState(st), st).get(`layer:${t.id}`), 'error');

  // Bøylene: A_sw/s under minimum, s over s_l,max — tallene fra modellens melding.
  s.updateStirrup(st.shear.stirrups[0].id, { dia: 6, spacing: 400 });
  st = s.getState();
  const issues = validateState(st);
  const asw = issues.find((i) => i.code === 'asw_below_minimum');
  assert.ok(asw, JSON.stringify(issues.map((i) => i.code)));
  assert.match(validationDetail(asw, st), /^A_sw\/s = [\d.]+ mm²\/mm, minimum [\d.]+ mm²\/mm \(EC2 9\.2\.2\(5\)\)$/);
  assert.deepEqual(issueTarget(asw, st), { kind: 'shear', id: '' });
  const sl = issues.find((i) => i.code === 'stirrup_spacing_exceeds_max');
  if (sl) {
    assert.match(validationDetail(sl, st), /^s = 400 mm > s_l,max = 0\.75·d = [\d.]+ mm \(EC2 9\.2\.2\(6\)\)$/);
    assert.equal(issueTarget(sl, st).kind, 'stirrup');
  }
  // `$` gir ETT element og kan ikke itereres — det var en feil som kastet i hver
  // `render()` (funnet i nettleseren, ikke av noen test). `$$` gir lista.
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.doesNotMatch(src, /\bof \$\(/);
  assert.match(src.slice(src.indexOf('function markIssueRows')), /for \(const el of \$\$\('\[data-issue\]'\)\)/);
  // En kode uten tall i oppskriften gir ingen detalj (den generelle teksten står alene).
  assert.equal(validationDetail({ code: 'invalid_height', message: 'h må være > 0' }, st), '');
});

test('det første klikket etter et felt: omtegning venter mens en knapp holdes nede', () => {
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  const render = src.slice(src.indexOf('  function render() {'), src.indexOf('  function renderAll() {'));
  assert.match(render, /if \(pointerHeld\) \{ renderPending = true; return; \}/);
  const setup = src.slice(src.indexOf('function setupDeferredRender'), src.indexOf('  function render() {'));
  assert.match(setup, /'pointerdown'[\s\S]*closest\?\.\(PRESSABLE\)/);
  assert.match(setup, /'pointerup', release, true/);
  assert.match(setup, /setTimeout\(/, 'etter at click er levert');
  assert.match(src, /setupDeferredRender\(\);/);
});

test('kontrolltabellen: s_t-kontrollen vises bare når motoren sendte den', () => {
  const keys = (checks) => checkRows(checks).map((r) => r.key);
  assert.ok(!keys({ shear_ok: true }).includes('stirrup_transverse_spacing_ok'));
  assert.ok(keys({ shear_ok: true, stirrup_transverse_spacing_ok: false }).includes('stirrup_transverse_spacing_ok'));
});

test('rapporten: bøylerader og delt rad på papiret for v6, ikke for et gammelt snitt', () => {
  const state = exampleState('ex1-wide-beam-two-groups');
  const html = buildReportHtml(state, v6Result('ex1-wide-beam-two-groups'));
  assert.match(html, /<h4>Stirrup rows<\/h4>/);
  assert.match(html, /same row as L1/);
  assert.match(html, /s_t, largest leg spacing/);
  const ref = exampleState('ex4-reference-single-group');
  const plain = buildReportHtml(ref, v6Result('ex4-reference-single-group'));
  assert.ok(!plain.includes('Stirrup rows'));
  assert.ok(!plain.includes('same row as'));
});

/* ------------------------------------------------------------------ *
 * Eksempelmenyen
 * ------------------------------------------------------------------ */

test('eksempelmenyen: hver fil finnes, og adressen er relativ til modulen', () => {
  assert.deepEqual(EXAMPLE_FILES.map((e) => e.file), NAMES.map((n) => `${n}.json`));
  for (const e of EXAMPLE_FILES) {
    assert.ok(existsSync(here(`../examples/${e.file}`)), e.file);
    assert.ok(e.title.length > 10);
    // Eksempel 4 har en bøylebeinavstand over s_t,max som ingenting melder: tittelen
    // skal ikke love at alt holder.
    assert.doesNotMatch(e.title, /all checks|\bOK\b/i);
  }
  const base = 'https://example.org/structural_tools/concrete_section_calculator/js/ui.js';
  assert.equal(exampleUrl('ex1-wide-beam-two-groups.json', base),
    'https://example.org/structural_tools/concrete_section_calculator/examples/ex1-wide-beam-two-groups.json');
  const html = readFileSync(here('../index.html'), 'utf8');
  assert.match(html, /id="doc-examples"/);
});

test('eksempelmenyen: tittelen har eksemplets mål og sier fra om avvik fra standardverdiene; lista står utenfor Report details', () => {
  const d = createStore().getState();
  for (const e of EXAMPLE_FILES) {
    const st = exampleState(e.file.replace(/\.json$/, ''));
    assert.ok(e.title.includes(`${st.geometry.b} × ${st.geometry.h}`), `${e.file}: ${e.title}`);
    const alphaCc = st.concrete.alpha_cc !== d.concrete.alpha_cc;
    assert.equal(/α_cc = 1\.0/.test(e.title), alphaCc && st.concrete.alpha_cc === 1, e.title);
    assert.equal(/strain hardening/.test(e.title), st.steel.law === 'elasticplastic' && d.steel.law !== 'elasticplastic', e.title);
  }
  const html = readFileSync(here('../index.html'), 'utf8');
  const sel = html.indexOf('id="doc-examples"');
  const details = html.indexOf('Report details — project');
  assert.ok(sel > 0 && sel < html.indexOf('<section id="s-geo"') && sel < details, 'over seksjon 2, ikke i den lukkede boksen');
  assert.match(html, /<label for="doc-examples"[^>]*>Start from an example:/);
});

/* ------------------------------------------------------------------ *
 * Slab → bred bjelke
 * ------------------------------------------------------------------ */

test('«Calculate as wide beam»: plata blir en bjelke med samme jernposisjoner og en ytre bøyle', () => {
  const s = createStore();
  s.patch('geometry', { h: 500 }); // en bjelke brukeren har endret — den urørte teller ikke
  s.setSectionType?.('slab');
  if (s.getState().sectionType !== 'slab') return; // storen uten typebytte-API: dekket av store-testene
  const before = drawSection(s.getState());
  assert.ok(before.length > 0);
  // Bjelka ble parkert ved typebyttet: storen nekter uten samtykke (UI-et spør).
  const refused = s.convertSlabToWideBeam();
  assert.deepEqual(refused, { converted: false, reason: 'parked_beam_exists' });
  assert.equal(s.getState().sectionType, 'slab', 'ingenting endret');
  const res = s.convertSlabToWideBeam({ overwriteParkedBeam: true });
  const st = s.getState();
  assert.equal(st.sectionType, 'beam');
  assert.equal(st.shear.stirrups.length, 1);
  const text = wideBeamSummary(res);
  assert.match(text, /^Converted to a 1000 mm wide beam \(replaced the earlier beam\): /);
  for (const l of res.layers) assert.ok(text.includes(`${l.id}: Ø${l.dia} c/c ${l.spacing_before} → ${l.count} bar`), text);
  assert.match(text, new RegExp(`outer stirrup Ø${res.stirrup.dia} c/c ${res.stirrup.spacing}`));
  assert.equal(wideBeamSummary({ converted: false }), '');
  assert.match(wideBeamSummary({ converted: true, layers: [{ id: 'L1', dia: 12, spacing_before: 150, count: 7,
    area_before: 754, area_after: 792, placement: 'auto', auto_reason: 'does_not_fit' }] }),
  /L1: Ø12 c\/c 150 → 7 bars \(A_s \+5 %, c\/c does not fit inside the stirrup → auto spacing\)/);
});

/* ------------------------------------------------------------------ *
 * FIGUR MOT MODELL
 * ------------------------------------------------------------------ */

function circles(svg) {
  const g = svg.match(/<g data-role="rebar"[^>]*>(.*?)<\/g>/s)[1];
  return [...g.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"\/>/g)]
    .map((m) => ({ cx: Number(m[1]), cy: Number(m[2]) }));
}

const near = (a, b, tol = 2e-3) => Math.abs(a - b) <= tol;

for (const name of NAMES) {
  test(`figur mot modell — ${name}: jernsentre og bøylebein er payloadens tall`, () => {
    const state = exampleState(name);
    const payload = buildPayload(state);
    const opts = { width: 174 };
    const svg = drawSection(state, opts);
    const vb = sectionViewBox(state, opts);
    const px = (y) => (y - vb.minY) * vb.scale;
    const py = (z) => (vb.minZ + vb.h - z) * vb.scale;

    // 1. Jernene: hvert jern payloaden sender, finnes som en sirkel på samme sted.
    const drawn = circles(svg);
    const sent = payload.section.rebar.flatMap((r) => r.bars || []);
    assert.equal(drawn.length, sent.length, 'like mange jern');
    for (const b of sent) {
      assert.ok(drawn.some((c) => near(c.cx, px(b.y)) && near(c.cy, py(b.z))),
        `${name}: jernet (${b.y}, ${b.z}) er ikke tegnet der`);
    }

    // 2. Bøylebeina.
    const stirrups = payload.section.shear?.stirrups || [];
    const outerRect = svg.match(/<g data-role="stirrup"[^>]*><rect x="([-\d.]+)" y="[-\d.]+" width="([-\d.]+)"/);
    assert.ok(outerRect, 'den ytre bøylen er tegnet');
    const x0 = Number(outerRect[1]);
    const x1 = x0 + Number(outerRect[2]);
    const rows = stirrups.filter((st) => Array.isArray(st.leg_y));
    if (!rows.length) {
      // Det enkle oppsettet: payloaden har ingen `leg_y`; figuren er den gamle.
      assert.equal(stirrupRowsGeometry(state), null);
      return;
    }
    for (const st of rows) {
      if (st.kind === 'outer') {
        const ys = st.leg_y.slice().sort((a, b) => a - b);
        assert.ok(near(px(ys[0]), x0) && near(px(ys[ys.length - 1]), x1),
          `${name}: ytre bøyle ${x0}–${x1} mot leg_y ${ys[0]}…${ys[ys.length - 1]}`);
        continue;
      }
      const g = svg.match(new RegExp(`<g data-role="stirrup-row" data-row="${st.id}"[^>]*>(.*?)</g>`, 's'));
      assert.ok(g, `${name}: rad ${st.id} er ikke tegnet`);
      const legAttr = [...g[1].matchAll(/data-leg-y="([^"]+)"/g)]
        .flatMap((m) => m[1].split(' ').map(Number)).sort((a, b) => a - b);
      const want = st.leg_y.slice().sort((a, b) => a - b).map((v) => Math.round(v * 1000) / 1000);
      assert.deepEqual(legAttr, want, `${name}: rad ${st.id} tegnet med andre bein enn payloaden`);
      // Den TEGNEDE streken står ved beinet: høyst en bøyeradius til siden.
      const maxR = (Math.max(...sent.map((b) => b.dia)) + st.dia) / 2 * vb.scale + 1e-3;
      for (const rect of g[1].matchAll(/data-leg-y="([-\d.]+) ([-\d.]+)" x="([-\d.]+)" y="[-\d.]+" width="([-\d.]+)"/g)) {
        const [ya, yb, x, w] = rect.slice(1).map(Number);
        assert.ok(px(ya) - x >= -1e-3 && px(ya) - x <= maxR, `${name}: venstre bein ${x} mot ${px(ya)}`);
        assert.ok((x + w) - px(yb) >= -1e-3 && (x + w) - px(yb) <= maxR, `${name}: høyre bein mot ${px(yb)}`);
      }
    }
  });
}

/* ---------- Oppfølging fra modellrunden (10b6fbc, 791a53b, 41c941e) ---------- */

test('oppfølging: nye koder og kontroll har engelsk tekst; 9.2.2(4) er valgfri', () => {
  assert.ok(VALIDATION_CODES.includes('stirrup_fywk_out_of_range'));
  assert.match(CODE_MESSAGES.stirrup_fywk_out_of_range, /400–600 MPa/);
  for (const c of ['stirrup_row_invalid', 'stirrup_row_spacing_invalid', 'stirrup_row_no_fywk',
    'stirrup_row_leg_y_mismatch', 'stirrup_no_outer_row', 'stirrup_link_share_low']) {
    assert.ok(ENGINE_CODES.includes(c), c);
    assert.ok(typeof CODE_MESSAGES[c] === 'string' && CODE_MESSAGES[c].length > 40, c);
  }
  assert.ok(OPTIONAL_CHECKS.includes('stirrup_link_share_ok'));
  assert.match(CHECK_LABELS.stirrup_link_share_ok, /0\.5·V_Ed \(EC2 9\.2\.2\(4\)\)/);
  assert.ok(!checkRows({ all_ok: true }).some((r) => r.key === 'stirrup_link_share_ok'));
  assert.equal(checkRows({ stirrup_link_share_ok: false }).find((r) => r.key === 'stirrup_link_share_ok').text, 'Not OK');
  // s_t-teksten sier den nye regelen: tetteste serie + den ytre bøylens bein.
  assert.match(CHECK_LABELS.stirrup_transverse_spacing_ok, /outer stirrup’s legs/);
});

test('oppfølging: blandet f_ywk viser A_sw/s,equiv mot minimum; lukkede bøyler mot 0.5·V_Ed', () => {
  const sh = {
    evaluated: true, V_Ed: 400e3, V_Rd_c: 150e3, st_actual: 300, st_max: 225,
    asw_s: 1.2, asw_s_min: 0.9, asw_s_equiv: 1.05, asw_s_fywk: 525, asw_s_fywk_min: 450,
    V_Rd_s_closed: 180e3,
    rows: [
      { id: 'S1', kind: 'outer', counted: true, fywd: 434.8 },
      { id: 'S2', kind: 'link', counted: true, fywd: 347.8 },
    ],
  };
  const rows = shearDetailingRows(sh);
  const eq = rows.find((r) => r.key === 'asw_equiv');
  assert.equal(eq.left, 1.05); assert.equal(eq.right, 0.9); assert.equal(eq.ok, true);
  const cl = rows.find((r) => r.key === 'closed_share');
  assert.equal(cl.left, 180); assert.equal(cl.right, 200); assert.equal(cl.ok, false);
  // V_Ed ≤ V_Rd,c: kravet gjelder ikke.
  const easy = shearDetailingRows({ ...sh, V_Ed: 100e3 }).find((r) => r.key === 'closed_share');
  assert.equal(easy.ok, true); assert.match(easy.label, /not required/);
  // Uten binder ingen 9.2.2(4)-rad; uten blandet f_ywk ingen equiv-rad.
  const plain = { ...sh, rows: [{ id: 'S1', kind: 'outer', counted: true, fywd: 434.8 }] };
  assert.ok(!shearDetailingRows(plain).some((r) => r.key === 'closed_share' || r.key === 'asw_equiv'));
});

test('oppfølging: rissavstanden s sier hva den bygger på for en delt platerad', () => {
  assert.equal(crackSpacingNote({}), '');
  assert.match(crackSpacingNote({ bar_spacing_basis: 'staggered_equal' }), /c\/c ÷ 2 — assumes the two groups .* perfectly staggered/);
  assert.match(crackSpacingNote({ bar_spacing_basis: 'min_unequal' }), /smaller c\/c/);
  assert.match(crackSpacingNote({ bar_spacing_basis: 'bounds', bar_spacing: 200, bar_spacing_lower: 66.7, sr_max_branch_from_bounds: true }),
    /between 66\.7 .* and 200\.0 mm; the bounds straddle/);
});

test('oppfølging: bred bjelke spør inline (ingen confirm()), og knappeteksten lover ikke «same positions»', () => {
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.doesNotMatch(src, /window\.confirm\(|\balert\(/);
  assert.match(src, /store\.hasParkedBeam\(\)/);
  assert.match(src, /id="slab-to-beam-replace"/);
  assert.match(src, /id="slab-to-beam-cancel"/);
  assert.doesNotMatch(src, /same bars and positions/);
  assert.match(EXAMPLE_FILES.find((e) => e.file.startsWith('ex4')).title, /2-leg stirrup \(exceeds s_t,max\)/);
});
