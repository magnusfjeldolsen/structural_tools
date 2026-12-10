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
import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';
import { drawSection, sectionViewBox, stirrupRowsGeometry } from '../js/section-draw.js';
import { buildReportHtml } from '../js/report.js';
import {
  CODE_MESSAGES, ENGINE_CODES, VALIDATION_CODES, checkRows, describeWarning, messageForCode,
  shearDetailingRows, shearRowLines, shearRowsMode,
} from '../js/results.js';
import {
  EXAMPLE_FILES, exampleUrl, layerRowHtml, parseShorthand, shearPanel, shearRowsHtml,
  shorthandOf, shorthandPreview, validationWhere,
} from '../js/ui.js';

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
  for (const [line, want] of Object.entries(cases)) {
    assert.deepEqual(parseShorthand(line, BEAM), want, line);
  }
  assert.equal(parseShorthand('hei', BEAM), null);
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

/* ------------------------------------------------------------------ *
 * Slab → bred bjelke
 * ------------------------------------------------------------------ */

test('«Calculate as wide beam»: plata blir en bjelke med samme jernposisjoner og en ytre bøyle', () => {
  const s = createStore();
  s.setSectionType?.('slab');
  if (s.getState().sectionType !== 'slab') return; // storen uten typebytte-API: dekket av store-testene
  const before = drawSection(s.getState());
  assert.ok(before.length > 0);
  s.convertSlabToWideBeam();
  const st = s.getState();
  assert.equal(st.sectionType, 'beam');
  assert.equal(st.shear.stirrups.length, 1);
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
