/**
 * rebar-rows.test.mjs — v6 (sak #102): jerngrupper i samme rad og flere
 * bøylerader, modellsiden. Plassering, auto-dc for rader, fri avstand på tvers
 * av grupper, bøylebein, butikkens radrydding, platekonvertering og rundtur.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPayload } from '../js/payload.js';
import {
  barPlacementOpts, barPositions, createLayer, createStirrup, interleavePattern, layerArea, layerRows,
  recomputeAutoDc, resolveRows, rowBarPositions, stackedDc, stirrupCoverDia, stirrupLegPositions,
  stirrupSideDia,
} from '../js/rebar.js';
import { barGeometry, validate } from '../js/section.js';
import { stirrupGeometry } from '../js/section-draw.js';
import { fromDocument, toDocument } from '../js/serialize.js';
import { fromLink, toLink } from '../js/share-link.js';
import { createStore } from '../js/store.js';

const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol;
const codes = (s) => validate(s).map((m) => m.code);
const pattern = (groups) => interleavePattern(groups).map((g) => groups[g].dia).join('-');

/* ------------------------------------------------------------------ *
 * Fletting (spec §1.1)
 * ------------------------------------------------------------------ */

test('interleavePattern: mønstrene spec-en navngir', () => {
  assert.equal(pattern([{ count: 4, dia: 16 }, { count: 3, dia: 12 }]), '16-12-16-12-16-12-16');
  assert.equal(pattern([{ count: 2, dia: 25 }, { count: 1, dia: 16 }]), '25-16-25');
  assert.equal(pattern([{ count: 5, dia: 16 }, { count: 2, dia: 12 }]), '16-12-16-16-16-12-16');
});

test('interleavePattern: hjørnene til størst Ø uansett rekkefølge i lista, og symmetri', () => {
  assert.equal(pattern([{ count: 2, dia: 16 }, { count: 3, dia: 25 }]), '25-16-25-16-25');
  assert.equal(pattern([{ count: 4, dia: 12 }, { count: 5, dia: 16 }]), '16-12-16-12-16-12-16-12-16');
  for (const groups of [[{ count: 3, dia: 25 }, { count: 4, dia: 16 }], [{ count: 6, dia: 20 }, { count: 3, dia: 12 }]]) {
    const p = pattern(groups).split('-');
    assert.deepEqual(p, p.slice().reverse(), `${p} er ikke symmetrisk`);
  }
});

test('interleavePattern: lik Ø — først i state.layers får hjørnene', () => {
  const slots = interleavePattern([{ count: 3, dia: 16 }, { count: 2, dia: 16 }]);
  assert.deepEqual(slots, [0, 1, 0, 1, 0]);
  const slots2 = interleavePattern([{ count: 2, dia: 16 }, { count: 3, dia: 16 }]);
  assert.equal(slots2[0], 0);
  assert.equal(slots2[4], 0);
});

/* ------------------------------------------------------------------ *
 * Plassering i rad
 * ------------------------------------------------------------------ */

const beam = (layers, extra = {}) => createStore({
  geometry: { b: 400, h: 600 },
  layers,
  ...extra,
}).getState();

test('barPositions: lag alene uten c/c gir NØYAKTIG dagens koordinater, med og uten opts.layers', () => {
  const s = createStore().getState();
  const l = s.layers[0];
  const g = barGeometry(s);
  assert.deepEqual(barPositions(l, g, barPlacementOpts(s)),
    barPositions(l, g, { cover_side: s.cover_side, stirrup_dia: 12 }));
});

test('auto-fletting 3Ø25 + 2Ø16: ytterjernene an mot bøylen med SIN Ø, jevnt imellom', () => {
  const s = beam([
    { id: 'L1', mode: 'bars', dia: 25, count: 3, edge: 'bottom', dc_auto: true },
    { id: 'L2', mode: 'bars', dia: 16, count: 2, edge: 'bottom', dc_auto: true, row_with: 'L1' },
  ]);
  const st = { ...s, layers: recomputeAutoDc(s) };
  const g = barGeometry(st);
  const o = barPlacementOpts(st);
  const [a, b] = st.layers.map((l) => barPositions(l, g, o).map((p) => p.y));
  // b/2 − cover_side − Ø_bøyle − Ø/2 = 200 − 35 − 12 − 12,5 = 140,5
  assert.deepEqual(a, [-140.5, 0, 140.5]);
  assert.deepEqual(b, [-70.25, 70.25]);
});

test('c/c-gruppe: y = y_c + y_offset + (k − (n−1)/2)·s, også alene i raden', () => {
  const l = { id: 'L1', mode: 'bars', dia: 16, count: 4, spacing: 100, y_offset: 25, edge: 'bottom', dc: 60 };
  const ys = barPositions(l, { b: 1000, h: 300 }, { cover_side: 35, stirrup_dia: 10, layers: [l] }).map((p) => p.y);
  assert.deepEqual(ys, [-125, -25, 75, 175]);
});

test('rowBarPositions: hvert jern beholder sitt eget lags z og Ø', () => {
  const members = [
    { id: 'A', mode: 'bars', dia: 16, count: 2, edge: 'bottom', dc: 53 },
    { id: 'B', mode: 'bars', dia: 12, count: 1, edge: 'bottom', dc: 51 },
  ];
  const [a, b] = rowBarPositions(members, { b: 300, h: 300 }, { cover_side: 35, stirrup_dia: 10 });
  assert.ok(a.every((p) => p.z === -97 && p.dia === 16));
  assert.deepEqual(b, [{ y: 0, z: -99, dia: 12 }]);
});

test('plate i delt rad: andre lag forskjøvet s/2, ett jern færre (5 + 4 flettet)', () => {
  const l1 = { id: 'L1', mode: 'spacing', dia: 16, spacing: 200, edge: 'bottom', dc: 43 };
  const l2 = { id: 'L2', mode: 'spacing', dia: 12, spacing: 200, edge: 'bottom', dc: 41, row_with: 'L1' };
  const o = { layers: [l1, l2] };
  assert.deepEqual(barPositions(l1, { b: 1000, h: 200 }, o).map((p) => p.y), [-400, -200, 0, 200, 400]);
  assert.deepEqual(barPositions(l2, { b: 1000, h: 200 }, o).map((p) => p.y), [-300, -100, 100, 300]);
});

/* ------------------------------------------------------------------ *
 * Rader: oppløsning
 * ------------------------------------------------------------------ */

test('resolveRows: transitiv, radens id = første lag i state-rekkefølge', () => {
  const layers = [
    { id: 'L3', edge: 'bottom', row_with: 'L2' },
    { id: 'L1', edge: 'bottom' },
    { id: 'L2', edge: 'bottom', row_with: 'L1' },
  ];
  const rows = layerRows(layers);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'L3');
});

test('resolveRows: dinglende, motsatt kant, seg selv, ring og spennlag kuttes med kode', () => {
  const { rows, problems } = resolveRows([
    { id: 'A', edge: 'bottom', row_with: 'X' },
    { id: 'B', edge: 'top', row_with: 'C' },
    { id: 'C', edge: 'bottom', row_with: 'C' },
    { id: 'D', edge: 'bottom', row_with: 'E' },
    { id: 'E', edge: 'bottom', row_with: 'D' },
    { id: 'F', edge: 'bottom', row_with: 'G', prestress: { area_per_tendon: 93 } },
    { id: 'G', edge: 'bottom' },
  ]);
  assert.equal(rows.length, 7, 'alle er egne rader');
  const byId = Object.fromEntries([...problems].map(([l, c]) => [l.id, c]));
  assert.deepEqual(byId, {
    A: 'row_with_dangling', B: 'row_with_other_edge', C: 'row_with_cycle',
    D: 'row_with_cycle', E: 'row_with_cycle', F: 'row_with_prestress',
  });
});

test('validate: hver kuttet row_with gir en feil med kode og felt', () => {
  const s = beam([
    { id: 'L1', mode: 'bars', dia: 20, count: 3, edge: 'bottom', dc: 57, dc_auto: true },
    { id: 'L2', mode: 'bars', dia: 20, count: 2, edge: 'top', dc: 57, dc_auto: true, row_with: 'L1' },
  ]);
  const m = validate(s).find((x) => x.code === 'row_with_other_edge');
  assert.ok(m);
  assert.equal(m.severity, 'error');
  assert.equal(m.field, 'layers.1.row_with');
});

/* ------------------------------------------------------------------ *
 * Auto-dc for rader (spec §1.1)
 * ------------------------------------------------------------------ */

test('recomputeAutoDc: Ø16 og Ø12 i samme rad får ULIK dc (53 og 51) — og ulik d', () => {
  const store = createStore({ geometry: { b: 1000, h: 300 } });
  store.updateStirrup('S1', { dia: 10 });
  store.updateLayer('L1', { dia: 16, count: 5 });
  store.addLayer({ dia: 12, count: 4, row_with: 'L1' });
  const [l1, l2] = store.getState().layers;
  assert.equal(l1.dc, 53);
  assert.equal(l2.dc, 51);
});

test('recomputeAutoDc: neste rad stables fra radens innerkant med radens STØRSTE Ø', () => {
  const store = createStore({ geometry: { b: 400, h: 600 } });
  store.updateStirrup('S1', { dia: 10 });
  store.updateLayer('L1', { dia: 25, count: 3 });
  store.addLayer({ dia: 16, count: 2, row_with: 'L1' });
  const l3 = store.addLayer({ dia: 20, count: 2 });
  // 35 + 10 + 25 (innerkant Ø25) + max(25, 21, 20) + 10 = 105
  assert.equal(l3.dc, 105);
  assert.equal(stackedDc(store.getState(), 'bottom', 20), 105 + 20 + 21);
});

test('recomputeAutoDc: et låst lag i raden bestemmer radens ytterkant', () => {
  const s = createStore().getState();
  const layers = recomputeAutoDc({
    ...s,
    layers: [
      { id: 'L1', mode: 'bars', dia: 20, count: 2, edge: 'bottom', dc: 70, dc_auto: false },
      { id: 'L2', mode: 'bars', dia: 12, count: 1, edge: 'bottom', dc: 0, dc_auto: true, row_with: 'L1' },
    ],
  });
  assert.equal(layers[0].dc, 70);
  assert.equal(layers[1].dc, 66);
});

/* ------------------------------------------------------------------ *
 * Fri avstand på tvers av grupper
 * ------------------------------------------------------------------ */

test('validate: for nære nabojern på tvers av grupper — sier hvilke to og hvor mye som mangler', () => {
  const s = beam([
    { id: 'L1', mode: 'bars', dia: 16, count: 3, spacing: 100, edge: 'bottom', dc: 55, dc_auto: false },
    { id: 'L2', mode: 'bars', dia: 12, count: 2, spacing: 100, edge: 'bottom', dc: 53, dc_auto: false, row_with: 'L1' },
  ]);
  // Ø16 i −100, 0, 100; Ø12 i −50, 50: fri avstand 50 − 14 = 36 ≥ 21 → ok
  assert.ok(!codes(s).includes('row_bars_too_close'));
  const tight = { ...s, layers: s.layers.map((l) => (l.id === 'L2' ? { ...l, spacing: 70, count: 2 } : l)) };
  // Ø12 i −35, 35: nærmeste Ø16 i 0 → fri avstand 35 − 14 = 21 ≥ 21 → ok; 60 c/c → 30 − 14 = 16
  assert.ok(!codes(tight).includes('row_bars_too_close'));
  const tighter = { ...s, layers: s.layers.map((l) => (l.id === 'L2' ? { ...l, spacing: 60 } : l)) };
  const m = validate(tighter).find((x) => x.code === 'row_bars_too_close');
  assert.ok(m, 'mangler row_bars_too_close');
  assert.equal(m.severity, 'error');
  assert.match(m.message, /Ø16, lag L1/);
  assert.match(m.message, /Ø12, lag L2/);
  assert.match(m.message, /mangler 5\.0 mm/);
  assert.ok(!codes(tighter).includes('layer_too_wide'), 'erstatter layer_too_wide for delte rader');
  assert.ok(!codes(tighter).includes('layers_overlap'), 'side om side i samme rad er ikke overlapp');
  assert.ok(!codes(tighter).includes('insufficient_layer_spacing'));
});

test('validate: c/c-gruppe som stikker ut av bøylen', () => {
  const s = beam([
    { id: 'L1', mode: 'bars', dia: 20, count: 3, spacing: 160, edge: 'bottom', dc: 57, dc_auto: false },
  ]);
  // ytterjern 160 + 10 = 170 > 200 − 35 − 12 = 153
  const m = validate(s).find((x) => x.code === 'row_bars_outside_stirrup');
  assert.ok(m);
  assert.match(m.message, /17\.0 mm/);
});

/* ------------------------------------------------------------------ *
 * Bøylerader og bein (spec §1.2)
 * ------------------------------------------------------------------ */

test('stirrupCoverDia: lukkede rader teller, binder ikke; sideveis er den ytre', () => {
  const shear = { stirrups: [
    { id: 'S1', dia: 8 }, { id: 'S2', dia: 10, kind: 'inner' }, { id: 'S3', dia: 16, kind: 'link' },
  ] };
  assert.equal(stirrupCoverDia({ shear }), 10);
  assert.equal(stirrupSideDia({ shear }), 8);
  assert.equal(stirrupSideDia({ shear: { stirrups: [{ id: 'S1', dia: 12 }] } }), 12);
  assert.equal(stirrupSideDia({ shear: { stirrups: [] } }), 0);
});

test('stirrupLegPositions: én rad legs > 2 gir de samme beina som figuren tegner', () => {
  const store = createStore({ geometry: { b: 500, h: 700 } });
  store.updateLayer('L1', { count: 6 });
  store.updateStirrup('S1', { legs: 4, dia: 10 });
  const s = store.getState();
  const legs = stirrupLegPositions(s, barGeometry(s));
  assert.equal(legs.length, 4);
  assert.deepEqual(legs.filter((l) => !l.outer).map((l) => l.y), stirrupGeometry(s).legY);
  assert.ok(near(legs[0].y, -(250 - 35 - 5)));
});

test('stirrupLegPositions: flere rader — samlet jevn fordeling, sammenhengende per rad, leg_y overstyrer', () => {
  const store = createStore({ geometry: { b: 1000, h: 300 } });
  store.removeLayer('L1');
  store.addLayer({ dia: 12, count: 2 });
  store.updateStirrup('S1', { dia: 10 });
  store.addStirrup({ dia: 10, legs: 2 });
  store.addStirrup({ dia: 10, legs: 2 });
  const s = store.getState();
  const legs = stirrupLegPositions(s, barGeometry(s));
  assert.deepEqual(legs.map((l) => l.row_id), ['S1', 'S1', 'S2', 'S2', 'S3', 'S3']);
  const ys = legs.map((l) => l.y).sort((a, b) => a - b);
  assert.ok([-460, -276, -92, 92, 276, 460].every((y, i) => near(ys[i], y)));
  store.updateStirrup('S3', { leg_y: [50, 150] });
  const s2 = store.getState();
  const s3 = stirrupLegPositions(s2, barGeometry(s2)).filter((l) => l.row_id === 'S3');
  assert.deepEqual(s3.map((l) => l.y), [50, 150]);
  assert.ok(s3.every((l) => l.manual));
});

test('stirrupLegPositions: indre bein og bindere omfar nærmeste ledige jern, uten vindu', () => {
  // 1000 bred, Ø16 c200 (5 stk: 0, ±200, ±400) i UK, ytre + indre (2 bein) + binder
  // (1 bein): tre automatiske bein, pitch = 920/4 = 230 → −230, 0, 230. Den lukkede
  // indre bøyla får speilparet ±230 og binderen midtplassen (symmetrisk tildeling,
  // gjennomgangsrunden). Hvert går til nærmeste ledige jern: −200, 0, 200 — 30 mm
  // unna, utenfor det gamle vinduet min(pitch/2, 1,5·(16 + 10)/2) = 19,5 mm.
  const store = createStore({ geometry: { b: 1000, h: 350 } });
  store.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
  store.updateStirrup('S1', { dia: 10, spacing: 200 });
  store.addStirrup({ dia: 10, spacing: 200, legs: 2 });
  store.addStirrup({ kind: 'link', dia: 10, spacing: 200, legs: 1 });
  const s = store.getState();
  const legs = stirrupLegPositions(s, barGeometry(s));
  assert.deepEqual(legs.filter((l) => l.row_id === 'S2').map((l) => l.y), [-200, 200]);
  assert.deepEqual(legs.filter((l) => l.row_id === 'S3').map((l) => l.y), [0]);
  assert.ok(legs.filter((l) => !l.outer).every((l) => l.snapped));
});

test('stirrupLegPositions: symmetrisk tildeling — én indre bøyle får ±x, bindere i midten', () => {
  // Gjennomgangens tilfelle: b = 1000, 7Ø20 (0, ±148,3, ±296,7, ±445), ytre + én indre
  // (2 bein) + binder (1 bein). Før: indre [−296,7, 0] og binder 296,7.
  const store = createStore();
  store.patch('geometry', { b: 1000, h: 600 });
  store.updateLayer('L1', { count: 7, dia: 20 });
  store.updateStirrup('S1', { dia: 10, spacing: 200 });
  store.addStirrup({ dia: 10, spacing: 200, legs: 2 });
  store.addStirrup({ dia: 8, spacing: 400, legs: 1, kind: 'link' });
  const s = store.getState();
  const by = (id) => stirrupLegPositions(s, barGeometry(s)).filter((l) => l.row_id === id).map((l) => l.y);
  const [a, b] = by('S2');
  assert.ok(near(a, -b) && near(b, 296.6666666666667), `${a}, ${b}`);
  assert.deepEqual(by('S3'), [0]);

  // To bindere à 1 bein: symmetrisk om midten.
  const two = createStore({ geometry: { b: 1000, h: 350 } });
  two.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
  two.updateStirrup('S1', { dia: 10 });
  two.addStirrup({ kind: 'link', dia: 8, legs: 1 });
  two.addStirrup({ kind: 'link', dia: 8, legs: 1 });
  const t = two.getState();
  const ys = stirrupLegPositions(t, barGeometry(t)).filter((l) => !l.outer).map((l) => l.y);
  assert.deepEqual(ys, [-200, 200]);
});

test('stirrupLegPositions: tre indre bøyler — venstre, høyre og den siste om midten', () => {
  // 1000 bred, 11Ø12 auto i UK; seks automatiske bein. Enhetene utenfra og inn:
  // S2 venstre (plass 1–2), S3 høyre (5–6), S4 det innerste speilparet (3–4).
  const store = createStore({ geometry: { b: 1000, h: 400 } });
  store.updateLayer('L1', { dia: 12, count: 11 });
  store.updateStirrup('S1', { dia: 10 });
  store.addStirrup({ dia: 10, legs: 2 });
  store.addStirrup({ dia: 10, legs: 2 });
  store.addStirrup({ dia: 10, legs: 2 });
  const s = store.getState();
  const legs = stirrupLegPositions(s, barGeometry(s)).filter((l) => !l.outer);
  const of = (id) => legs.filter((l) => l.row_id === id).map((l) => l.y);
  assert.ok(of('S2').every((y) => y < 0) && of('S3').every((y) => y > 0));
  assert.ok(near(of('S4')[0], -of('S4')[1]), `${of('S4')}`);
  assert.ok(near(of('S2')[0], -of('S3')[1]) && near(of('S2')[1], -of('S3')[0]));
});

test('stirrupLegPositions: færre ledige jern enn bein — speilparet beholder jevn plass', () => {
  // 3Ø16 auto: hjørnejernene (±447) ligger an mot den ytre bøyla (±460, 13 mm =
  // (16 + 10)/2) og er tatt av den; bare midtjernet er ledig. Et speilpar snappes
  // begge eller ingen (gjennomgangsrunden): med ett ledig jern til to bein står
  // begge på ±153,33, symmetrisk, i stedet for [0, 153,33].
  const store = createStore({ geometry: { b: 1000, h: 350 } });
  store.updateLayer('L1', { dia: 16, count: 3 });
  store.updateStirrup('S1', { dia: 10 });
  store.addStirrup({ dia: 10, legs: 2 });
  const s = store.getState();
  const inner = stirrupLegPositions(s, barGeometry(s)).filter((l) => l.row_id === 'S2');
  assert.ok(near(inner[0].y, -460 / 3, 1e-9));
  assert.ok(near(inner[1].y, 460 / 3, 1e-9));
  assert.ok(!inner[0].snapped && !inner[1].snapped);
});

test('stirrupLegPositions: ekstra bein i ÉN ytre rad beholder vinduet (uendret)', () => {
  // Ytre bøyle med 4 bein: ±153,33 ligger 46,7 mm fra nærmeste jern (±200) — utenfor
  // vinduet min(pitch/2, 19,5) — og står der de står, som før v6.
  const store = createStore({ geometry: { b: 1000, h: 350 } });
  store.updateLayer('L1', { dia: 16, count: 5, spacing: 200 });
  store.updateStirrup('S1', { dia: 10, legs: 4 });
  const s = store.getState();
  const legs = stirrupLegPositions(s, barGeometry(s));
  assert.ok(near(legs[1].y, -460 / 3) && near(legs[2].y, 460 / 3), `${legs.map((l) => l.y)}`);
  assert.ok(!legs[1].snapped && !legs[2].snapped);
});

test('validate: s_l,max med flere rader — advarsel når en annen rad bærer, feil når ingen gjør', () => {
  // 400 × 600 med 3Ø25: d = 542,5 ⇒ s_l,max = 406,9 mm. Samme regel som motorens
  // `_stirrup_rows`: en rad over grensa holdes utenfor V_Rd,s når en annen rad
  // (s > 0, f_ywk satt) oppfyller den.
  const store = createStore({ geometry: { b: 400, h: 600 } });
  store.updateLayer('L1', { dia: 25, count: 3 });
  store.updateStirrup('S1', { dia: 10, spacing: 150 });
  store.addStirrup({ kind: 'link', dia: 8, spacing: 450, legs: 1 });
  const pick = (st) => validate(st).filter((m) => /stirrup_(row_)?spacing/.test(m.code))
    .map((m) => [m.code, m.severity, m.field]);
  assert.deepEqual(pick(store.getState()),
    [['stirrup_row_spacing_ignored', 'warning', 'shear.stirrups.1.spacing']]);

  // Begge radene over grensa: ingen rad bærer — motoren teller alle og kontrollen
  // feiler, så det er den blokkerende feilen, én per rad.
  store.updateStirrup('S1', { spacing: 450 });
  assert.deepEqual(pick(store.getState()), [
    ['stirrup_spacing_exceeds_max', 'error', 'shear.stirrups.0.spacing'],
    ['stirrup_spacing_exceeds_max', 'error', 'shear.stirrups.1.spacing'],
  ]);

  // En rad uten f_ywk kan ikke bære (motoren: `usable`), så den andre er alene om
  // kravet, og dens brudd er en feil.
  store.updateStirrup('S1', { spacing: 150, fywk: 0 });
  assert.ok(pick(store.getState()).some(([c, sev, f]) => c === 'stirrup_spacing_exceeds_max'
    && sev === 'error' && f === 'shear.stirrups.1.spacing'));
});

test('validate: ÉN rad i enkelt oppsett — s_l,max er fortsatt en sperre (uendret)', () => {
  const store = createStore({ geometry: { b: 400, h: 600 } });
  store.updateLayer('L1', { dia: 25, count: 3 });
  store.updateStirrup('S1', { dia: 10, spacing: 450 });
  const msgs = validate(store.getState()).filter((m) => /stirrup_(row_)?spacing/.test(m.code));
  assert.deepEqual(msgs.map((m) => [m.code, m.severity]), [['stirrup_spacing_exceeds_max', 'error']]);
});

test('validate: nøyaktig én ytre rad, beinregler og leg_y', () => {
  const base = createStore().getState();
  const st = (p) => ({ id: 'S', dia: 10, spacing: 150, legs: 2, fywk: 500, alpha: 90, ...p });
  const withRows = (...rows) => ({ ...base, shear: { ...base.shear, stirrups: rows } });
  assert.ok(codes(withRows(st({ id: 'S1', kind: 'inner' }))).includes('stirrup_no_outer'));
  assert.ok(codes(withRows(st({ id: 'S1' }), st({ id: 'S2', kind: 'outer' }))).includes('stirrup_multiple_outer'));
  assert.ok(codes(withRows(st({ id: 'S1' }), st({ id: 'S2', kind: 'inner', legs: 3 }))).includes('stirrup_legs_invalid'));
  assert.ok(!codes(withRows(st({ id: 'S1' }), st({ id: 'S2', kind: 'link', legs: 1 }))).includes('stirrup_legs_invalid'));
  assert.ok(codes(withRows(st({ id: 'S1', leg_y: [0] }))).includes('stirrup_leg_y_invalid'));
  assert.ok(codes(withRows(st({ id: 'S1', leg_y: [-500, 0] }))).includes('stirrup_leg_y_invalid'));
  assert.ok(codes(withRows(st({ id: 'S1', kind: 'banana' }))).includes('stirrup_kind_invalid'));
});

test('validate: blandet f_ywk kontrolleres kraftekvivalent', () => {
  const base = createStore({ geometry: { b: 1000, h: 600 } }).getState();
  const rows = (fywk2) => ({ ...base, shear: { ...base.shear, stirrups: [
    { id: 'S1', dia: 8, spacing: 150, legs: 2, fywk: 500, alpha: 90 },
    { id: 'S2', dia: 8, spacing: 150, legs: 2, fywk: fywk2, alpha: 90, kind: 'inner' },
  ] } });
  // Σ A_sw/s·f_ywk = 0,670·500 + 0,670·400 = 603 < 0,08·√30·1000 = 438? nei: 603 ≥ 438 → ok
  assert.ok(!codes(rows(400)).includes('asw_below_minimum'));
  // f_ywk 100 på S2: 335 + 67 = 402 < 438 → feil
  const m = validate(rows(100)).find((x) => x.code === 'asw_below_minimum');
  assert.ok(m);
  assert.match(m.message, /f_ywk/);
});

/* ------------------------------------------------------------------ *
 * Payload (spec §2)
 * ------------------------------------------------------------------ */

test('payload: row bare på lag som deler rad; kind/leg_y bare utenfor det enkle oppsettet', () => {
  const store = createStore();
  store.addLayer({ dia: 12, count: 2, row_with: 'L1' });
  store.addLayer({ dia: 12, count: 2, edge: 'top' });
  let p = buildPayload(store.getState());
  assert.deepEqual(p.section.rebar.map((r) => r.row), ['L1', 'L1', undefined]);
  assert.ok(!('row' in p.section.rebar[2]));
  assert.ok(!('kind' in p.section.shear.stirrups[0]) && !('leg_y' in p.section.shear.stirrups[0]));

  store.updateStirrup('S1', { kind: 'outer' });
  p = buildPayload(store.getState());
  assert.ok(!('kind' in p.section.shear.stirrups[0]), '«outer» på eneste rad er det enkle oppsettet');

  store.addStirrup({ dia: 8, legs: 2 });
  p = buildPayload(store.getState());
  const [s1, s2] = p.section.shear.stirrups;
  assert.equal(s1.kind, 'outer');
  assert.equal(s2.kind, 'inner');
  assert.equal(s1.leg_y.length, 2);
  assert.equal(s2.leg_y.length, 2);
});

test('payload: jernene ER barPositions og beina ER stirrupLegPositions', () => {
  const store = createStore({ geometry: { b: 600, h: 500 } });
  store.addLayer({ dia: 16, count: 2, row_with: 'L1' });
  store.addStirrup({ kind: 'link', dia: 8, legs: 1 });
  const s = store.getState();
  const p = buildPayload(s);
  s.layers.forEach((l, i) => assert.deepEqual(p.section.rebar[i].bars,
    barPositions(l, barGeometry(s), barPlacementOpts(s))));
  const legs = stirrupLegPositions(s, barGeometry(s));
  p.section.shear.stirrups.forEach((st, i) => assert.deepEqual(st.leg_y,
    legs.filter((l) => l.row_index === i).map((l) => l.y).sort((a, b) => a - b)));
});

/* ------------------------------------------------------------------ *
 * Fabrikker og store
 * ------------------------------------------------------------------ */

test('createLayer/createStirrup: tomme nye felt fjernes, gyldige normaliseres', () => {
  const l = createLayer({}, { id: 'L1', row_with: '', spacing: '', y_offset: 'x' });
  assert.ok(!('row_with' in l) && !('spacing' in l) && !('y_offset' in l));
  const l2 = createLayer({}, { id: 'L2', row_with: 'L1', spacing: '150', y_offset: '-20' });
  assert.equal(l2.row_with, 'L1');
  assert.equal(l2.spacing, 150);
  assert.equal(l2.y_offset, -20);
  const slab = createLayer({ sectionType: 'slab' }, { id: 'L3' });
  assert.equal(slab.spacing, 200, 'platens c/c røres ikke');
  const st = createStirrup({}, { kind: ' Link ', leg_y: ['5', 6] });
  assert.equal(st.kind, 'link');
  assert.deepEqual(st.leg_y, [5, 6]);
  const bad = createStirrup({}, { kind: 'x', leg_y: 'nope' });
  assert.ok(!('kind' in bad) && !('leg_y' in bad));
});

test('store: flere bøylerader — ny rad er «inner», dc følger største lukkede', () => {
  const store = createStore();
  const s2 = store.addStirrup({ dia: 16 });
  assert.equal(s2.kind, 'inner');
  assert.equal(store.getState().layers[0].dc, 35 + 16 + 10);
  store.updateStirrup(s2.id, { kind: 'link' });
  store.updateStirrup('S1', { dia: 12 });
  assert.equal(store.getState().layers[0].dc, 35 + 12 + 10, 'binderen teller ikke i dc');
});

test('store: sletting av laget det pekes på holder resten av raden samlet', () => {
  const store = createStore();
  store.addLayer({ dia: 12, count: 2, row_with: 'L1' });
  store.addLayer({ dia: 10, count: 2, row_with: 'L2' });
  store.removeLayer('L1');
  const [l2, l3] = store.getState().layers;
  assert.ok(!('row_with' in l2));
  assert.equal(l3.row_with, 'L2');
  store.removeLayer('L2');
  assert.ok(!('row_with' in store.getState().layers[0]));
});

test('store: lag som bytter kant forlater raden; kopi blir egen rad', () => {
  const store = createStore();
  store.addLayer({ dia: 12, count: 2, row_with: 'L1' });
  const copy = store.duplicateLayer('L2');
  assert.ok(!('row_with' in copy));
  store.updateLayer('L2', { edge: 'top' });
  assert.ok(!('row_with' in store.getState().layers.find((l) => l.id === 'L2')));
  assert.ok(!validate(store.getState()).some((m) => m.code.startsWith('row_with')));
});

test('store: plate → bred bjelke — alene i rad beholder c/c, delt rad flettes automatisk', () => {
  const store = createStore();
  // En bjelke brukeren HAR endret (sluttrunden: en urørt standardbjelke teller ikke).
  store.patch('geometry', { b: 350 });
  store.setSectionType('slab');
  const l1 = store.getState().layers[0];
  store.updateLayer(l1.id, { dia: 16 });
  store.addLayer({ dia: 12, row_with: l1.id });
  store.addLayer({ dia: 10, edge: 'top' });
  const slab = store.getState();
  const topBefore = barPositions(slab.layers[2], barGeometry(slab), barPlacementOpts(slab)).map((p) => p.y);
  // Den parkerte bjelken erstattes bare med eksplisitt flagg.
  assert.equal(store.hasParkedBeam(), true);
  assert.deepEqual(store.convertSlabToWideBeam(), { converted: false, reason: 'parked_beam_exists' });
  assert.equal(store.getState().sectionType, 'slab', 'ingenting endret uten flagget');
  const r = store.convertSlabToWideBeam({ overwriteParkedBeam: true });
  assert.equal(r.converted, true);
  assert.equal(r.replacedParkedBeam, true);
  const s = store.getState();
  assert.equal(s.sectionType, 'beam');
  assert.equal(s.geometry.b, 1000);
  // count = round(1000/s) for HVERT lag: arealet per meter er bevart (c200: eksakt).
  assert.deepEqual(s.layers.map((l) => [l.mode, l.count, l.spacing]),
    [['bars', 5, undefined], ['bars', 5, undefined], ['bars', 5, 200]]);
  assert.deepEqual(r.layers.map((l) => [l.id, l.placement, l.auto_reason]),
    s.layers.map((l, i) => [l.id, i < 2 ? 'auto' : 'cc', i < 2 ? 'shared_row' : null]));
  r.layers.forEach((l) => assert.ok(Math.abs(l.area_after - l.area_before) < 1e-9));
  // Laget alene i sin rad ligger der plata tegnet det.
  const topAfter = barPositions(s.layers[2], barGeometry(s), barPlacementOpts(s)).map((p) => p.y);
  assert.deepEqual(topAfter, topBefore);
  assert.equal(s.shear.stirrups.length, 1);
  assert.ok(!('kind' in s.shear.stirrups[0]));
  assert.equal(r.stirrup.spacing, s.shear.stirrups[0].spacing);
  assert.ok(r.stirrup.spacing <= r.stirrup.sl_max && r.stirrup.spacing % 25 === 0);
  assert.ok(s.stash.slab, 'plata er parkert');
  assert.deepEqual(store.convertSlabToWideBeam(), { converted: false, reason: 'not_slab' });
  store.setSectionType('slab');
  assert.equal(store.getState().stirrups, undefined);
  assert.deepEqual(store.getState().shear.stirrups, []);
});

test('store: plate → bred bjelke gir INGEN valideringsfeil for c100/c150/c200 og h = 200/250/300', () => {
  for (const h of [200, 250, 300]) {
    for (const sp of [100, 150, 200]) {
      const store = createStore();
      store.setSectionType('slab');
      store.patch('geometry', { h });
      store.updateLayer(store.getState().layers[0].id, { spacing: sp });
      const before = layerArea(store.getState().layers[0]);
      const r = store.convertSlabToWideBeam({ overwriteParkedBeam: true });
      const s = store.getState();
      const errors = validate(s).filter((m) => m.severity === 'error').map((m) => m.code);
      assert.deepEqual(errors, [], `h = ${h}, c${sp}: ${errors}`);
      const l = r.layers[0];
      assert.equal(l.count, Math.ceil(1000 / sp));
      assert.equal(l.area_before, before);
      // c/c beholdes bare når rutenettet får plass innenfor bøylen (c200), ellers auto.
      assert.equal(l.placement, sp === 200 ? 'cc' : 'auto', `h = ${h}, c${sp}`);
      assert.ok(r.stirrup.spacing <= r.stirrup.sl_max, `h = ${h}: ${r.stirrup.spacing}`);
    }
  }
});

test('store: updateStirrup regner dc på nytt når en rad blir link (Ø_lukket endres uten dia)', () => {
  const store = createStore();
  store.updateStirrup('S1', { dia: 8 });
  const row = store.addStirrup({ dia: 12 });
  assert.equal(store.getState().layers[0].dc, 35 + 12 + 10);
  store.updateStirrup(row.id, { kind: 'link' });
  assert.equal(store.getState().layers[0].dc, 35 + 8 + 10, 'binderen teller ikke i dc');
});

/* ------------------------------------------------------------------ *
 * Rundtur (spec §6)
 * ------------------------------------------------------------------ */

function richState() {
  const store = createStore({ geometry: { b: 600, h: 500 } });
  store.updateLayer('L1', { dia: 20, count: 3, spacing: 150, y_offset: 10 });
  store.addLayer({ dia: 12, count: 2, row_with: 'L1' });
  store.addStirrup({ kind: 'link', dia: 8, legs: 1 });
  store.updateStirrup('S1', { leg_y: [-250, 250] });
  return store.getState();
}

test('rundtur fil: lagre → laste gir identisk payload og bevarer de nye feltene', () => {
  const s = richState();
  const { state } = fromDocument(JSON.parse(JSON.stringify(toDocument(s))));
  const store = createStore();
  store.replaceState(state);
  const back = store.getState();
  assert.equal(JSON.stringify(buildPayload(back)), JSON.stringify(buildPayload(s)));
  assert.equal(back.layers[1].row_with, 'L1');
  assert.equal(back.layers[0].y_offset, 10);
  assert.deepEqual(back.shear.stirrups[0].leg_y, [-250, 250]);
  assert.equal(back.shear.stirrups[1].kind, 'link');
});

test('rundtur lenke: samme payload etter toLink → fromLink', async () => {
  const s = richState();
  const link = await toLink(s);
  if (link === null) return; // ingen CompressionStream i denne node-versjonen
  const { state } = await fromLink(link);
  const store = createStore();
  store.replaceState(state);
  assert.equal(JSON.stringify(buildPayload(store.getState())), JSON.stringify(buildPayload(s)));
});
