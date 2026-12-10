/**
 * v6-final.test.mjs — sluttrunden for sak #102: funnene fra de to siste
 * gjennomgangene (kode/EC2 og en kald nettleserøkt), ett eller flere tester per punkt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildPayload } from '../js/payload.js';
import {
  barPlacementOpts, barPositions, barsFitAtSpacing, layerArea, legGap, legsForKind, spacingLayerToBars,
  stirrupLegPositions,
} from '../js/rebar.js';
import { drawSection, stirrupGeometry } from '../js/section-draw.js';
import { barGeometry, singleRowStCheck, validate } from '../js/section.js';
import { buildReportHtml } from '../js/report.js';
import { checkRows, checksWithSingleRowSt, CODE_MESSAGES, resultStMax } from '../js/results.js';
import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';
import {
  applyShorthand, parseShorthand, planShorthand, shorthandPreview, validationDetail, wideBeamSummary,
} from '../js/ui.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const json = (p) => JSON.parse(readFileSync(here(p), 'utf8'));
const exampleState = (name) => fromDocument(json(`../examples/${name}.json`)).state;

const codes = (st) => validate(st).map((m) => m.code);
const legsOf = (st) => stirrupLegPositions(st, barGeometry(st));

/** Ingen to bein nærmere enn `legGap`, og hver rads bein i stigende rekkefølge. */
function assertLegsApart(st) {
  const legs = legsOf(st).slice().sort((a, b) => a.y - b.y);
  for (let i = 0; i + 1 < legs.length; i++) {
    const need = legGap(legs[i].dia, legs[i + 1].dia, st.spacing);
    assert.ok(legs[i + 1].y - legs[i].y >= need - 1e-6,
      `bein ${legs[i].row_id}@${legs[i].y.toFixed(1)} og ${legs[i + 1].row_id}@${legs[i + 1].y.toFixed(1)} < ${need}`);
  }
}

/* ------------------------------------------------------------------ *
 * 2. Bøylebein som overlapper
 * ------------------------------------------------------------------ */

test('2: repro A — b 400, 6Ø20, indre 4 bein + binder 2 bein: ingen bein oppå hverandre', () => {
  const s = createStore();
  s.patch('geometry', { b: 400 });
  s.updateLayer('L1', { count: 6, dia: 20 });
  s.updateStirrup('S1', { dia: 10 });
  s.addStirrup({ kind: 'inner', dia: 10, legs: 4, spacing: 150 });
  s.addStirrup({ kind: 'link', dia: 10, legs: 2, spacing: 150 });
  const st = s.getState();
  assertLegsApart(st);
  // MÅLT før: indre ±29/±87 og bindere ±22,9 (6,1 mm fra et indre bein), ingen melding.
  // For mange bein for jernene: noen bein omfar ikke noe jern, og det står.
  assert.ok(codes(st).includes('stirrup_leg_without_bar'));
});

test('2: repro B — b 300, 4Ø16, ytre 3 bein + to indre: lukkede bøyler beholder rekkefølge og bredde', () => {
  const s = createStore();
  s.updateLayer('L1', { count: 4, dia: 16 });
  s.updateStirrup('S1', { dia: 10, legs: 3 });
  s.addStirrup({ kind: 'inner', dia: 10, legs: 2, spacing: 150 });
  s.addStirrup({ kind: 'inner', dia: 10, legs: 2, spacing: 150 });
  const st = s.getState();
  assertLegsApart(st);
  for (const id of ['S2', 'S3']) {
    const ys = legsOf(st).filter((l) => l.row_id === id).map((l) => l.y);
    assert.equal(ys.length, 2);
    // MÅLT før: S2 i [−32,3, −36,7] — en lukket bøyle 4,4 mm bred med beina byttet om.
    assert.ok(ys[1] - ys[0] >= legGap(10, 10, st.spacing) - 1e-6, `${id}: ${ys}`);
  }
});

test('2: tilfeldige bjelker — aldri to bein for nære uten stirrup_legs_too_close', () => {
  let seed = 5;
  const R = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(R() * a.length)];
  let silent = 0;
  for (let n = 0; n < 400; n++) {
    const s = createStore();
    const b = pick([250, 300, 400, 600, 1000]);
    s.patch('geometry', { b, h: 600 });
    const dia = pick([12, 16, 20, 25]);
    const maxC = Math.max(2, Math.floor((b - 70) / (dia + 22)));
    s.updateLayer('L1', { dia, count: 2 + Math.floor(R() * (maxC - 1)) });
    s.updateStirrup('S1', { dia: pick([8, 10, 12]), legs: pick([2, 3, 4]) });
    const k = 1 + Math.floor(R() * 3);
    for (let j = 0; j < k; j++) {
      const kind = pick(['inner', 'link']);
      s.addStirrup({ kind, dia: pick([8, 10]), spacing: 150, legs: kind === 'inner' ? pick([2, 4]) : pick([1, 2]) });
    }
    const st = s.getState();
    const legs = legsOf(st).slice().sort((a, b2) => a.y - b2.y);
    const close = legs.some((l, i) => i + 1 < legs.length
      && legs[i + 1].y - l.y < legGap(l.dia, legs[i + 1].dia, st.spacing) - 1e-6);
    if (close && !codes(st).includes('stirrup_legs_too_close')) silent += 1;
    // Rekkefølgen innen en lukket indre bøyle snur aldri.
    for (const row of st.shear.stirrups.filter((r) => r.kind === 'inner')) {
      const ys = legs.filter((l) => l.row_id === row.id).map((l) => l.y);
      for (let i = 0; i + 1 < ys.length; i += 2) assert.ok(ys[i + 1] - ys[i] >= 8, `${row.id}: ${ys}`);
    }
  }
  assert.equal(silent, 0);
});

test('2: manuelle leg_y oppå hverandre gir stirrup_legs_too_close med tallene', () => {
  const s = createStore();
  s.patch('geometry', { b: 600 });
  s.updateLayer('L1', { count: 5, dia: 16 });
  s.addStirrup({ kind: 'link', dia: 10, legs: 2, spacing: 150, leg_y: [-10, 5] });
  s.updateCombo('C1', { M_Ed: -150, V_Ed: 100 });
  const m = validate(s.getState()).find((x) => x.code === 'stirrup_legs_too_close');
  assert.ok(m, 'mangler stirrup_legs_too_close');
  assert.equal(m.severity, 'warning');
  assert.match(m.message, /15\.0 mm/);
});

test('2: et bindebein uten jern gir stirrup_leg_without_bar; et bein på et jern gjør ikke', () => {
  const s = createStore();
  s.patch('geometry', { b: 600 });
  s.updateLayer('L1', { count: 5, dia: 16 });
  s.addStirrup({ kind: 'link', dia: 8, legs: 1, spacing: 150 });
  s.updateCombo('C1', { M_Ed: -150, V_Ed: 100 });
  assert.ok(!codes(s.getState()).includes('stirrup_leg_without_bar'), 'midtjernet omfares');
  s.updateStirrup('S2', { leg_y: [60] });
  assert.ok(codes(s.getState()).includes('stirrup_leg_without_bar'));
});

/* ------------------------------------------------------------------ *
 * 1. `Ø c/c` uten antall i en bjelke = n jern som får plass
 * ------------------------------------------------------------------ */

/** Legger inn en korthåndslinje slik «Add» gjør (samme plan som forhåndsvisningen). */
function addLine(store, line) {
  const st = store.getState();
  const plan = planShorthand(parseShorthand(line, st), st);
  assert.deepEqual(plan.errors, [], `${line}: ${plan.errors}`);
  return applyShorthand(store, plan.parsed);
}

/** Kald vei: bjelke 1000 × 350, standardlaget fjernet. */
function wideBeam() {
  const s = createStore();
  s.patch('geometry', { b: 1000, h: 350 });
  for (const l of s.getState().layers) s.removeLayer(l.id);
  return s;
}

test('1: «Ø16 c200 b» → 5 jern, «+ Ø12 c200 b» → 4 flettet (eks. 1), forhåndsvisningen sier det', () => {
  const s = wideBeam();
  const [a] = addLine(s, 'Ø16 c200 b');
  let L = s.getState().layers.find((l) => l.id === a);
  assert.equal(L.mode, 'bars');
  assert.equal(L.count, 5);
  assert.equal(L.spacing, 200);
  assert.ok(!('fit' in L));
  const st = s.getState();
  assert.match(shorthandPreview(parseShorthand('+ Ø12 c200 b', st), st),
    /4 × Ø12 c\/c 200 \(fits 4 in \d+ mm, interleaved with L\d+\)/);
  const [b] = addLine(s, '+ Ø12 c200 b');
  L = s.getState().layers.find((l) => l.id === b);
  assert.equal(L.count, 4);
  assert.equal(L.row_with, a);
  assert.ok(!('y_offset' in L), 'sentrert — ingen forskyvning');
  const ys = barPositions(L, barGeometry(s.getState()), barPlacementOpts(s.getState())).map((p) => p.y);
  assert.deepEqual(ys, [-300, -100, 100, 300]);
  assert.ok(!validate(s.getState()).some((m) => m.severity === 'error'));
  // A_s = 5Ø16 + 4Ø12, som eksempel 1.
  const area = s.getState().layers.reduce((sum, l) => sum + layerArea(l), 0);
  assert.ok(Math.abs(area - 1457.7) < 0.5, String(area));
});

test('1: to grupper på én linje uten antall — samme svar', () => {
  const s = wideBeam();
  const ids = addLine(s, 'Ø16 c200 + Ø12 c200 b');
  const [l1, l2] = ids.map((id) => s.getState().layers.find((l) => l.id === id));
  assert.equal(l1.count, 5);
  assert.equal(l2.count, 4);
});

test('1: «Ø12 c200 t» i 400-bjelken (eks. 2) → 2 jern innenfor bøylen', () => {
  const st0 = exampleState('ex2-beam-interleaved-and-link');
  const s = createStore(st0);
  const [id] = addLine(s, 'Ø12 c200 t');
  const st = s.getState();
  const L = st.layers.find((l) => l.id === id);
  assert.equal(L.mode, 'bars');
  assert.equal(L.count, 2);
  const fit = barsFitAtSpacing(L, barGeometry(st), st);
  for (const p of barPositions(L, barGeometry(st), barPlacementOpts(st))) {
    assert.ok(Math.abs(p.y) + p.dia / 2 <= fit.inner_width / 2 + 1e-9, `jern i ${p.y} utenfor bøylen`);
  }
  assert.ok(!validate(st).some((m) => m.code === 'row_bars_outside_stirrup'));
});

test('1: et platelag i en bjelke (lagret fil) regnes som før, men gir en advarsel med tallene og kan gjøres om', () => {
  const s = createStore();
  s.patch('geometry', { b: 400 });
  s.addLayer({ mode: 'spacing', dia: 12, spacing: 200, edge: 'top' });
  s.updateCombo('C1', { M_Ed: -100 });
  const st = s.getState();
  const L = st.layers.find((l) => l.mode === 'spacing');
  // Arealet og payloaden er uendret: 565 mm² per meter, som på origin/master.
  assert.ok(Math.abs(layerArea(L) - 565.5) < 0.1);
  const before = JSON.stringify(buildPayload(st));
  const m = validate(st).find((x) => x.code === 'spacing_layer_in_beam');
  assert.ok(m, 'mangler spacing_layer_in_beam');
  assert.equal(m.severity, 'warning');
  assert.match(validationDetail(m, st), /counted per metre width: 565 mm²\/m, but the beam is 400 mm wide — convert to 2 bars/);
  assert.equal(JSON.stringify(buildPayload(st)), before);
  // «Convert to n bars».
  const patch = spacingLayerToBars(L, barGeometry(st), st);
  assert.equal(patch.mode, 'bars');
  assert.equal(patch.count, 2);
  s.updateLayer(L.id, patch);
  assert.ok(!validate(s.getState()).some((x) => x.code === 'spacing_layer_in_beam'));
});

test('1: duplikat av et platelag i en bjelke blir n jern, ikke et nytt platelag; plata er uendret', () => {
  const s = createStore();
  s.patch('geometry', { b: 400 });
  const L = s.addLayer({ mode: 'spacing', dia: 12, spacing: 200, edge: 'top' });
  const copy = s.duplicateLayer(L.id);
  assert.equal(copy.mode, 'bars');
  assert.equal(copy.count, 2);
  const slab = createStore();
  slab.setSectionType('slab');
  assert.equal(parseShorthand('Ø12 c150 b', slab.getState()).mode, 'spacing');
  const dup = slab.duplicateLayer(slab.getState().layers[0].id);
  assert.equal(dup.mode, 'spacing');
});

/* ------------------------------------------------------------------ *
 * 4. Plate → bred bjelke
 * ------------------------------------------------------------------ */

test('4: ceil(1000/s) — arealet går aldri ned; kvitteringen sier økningen og hvorfor bøyla', () => {
  const s = createStore();
  s.setSectionType('slab');
  s.updateLayer(s.getState().layers[0].id, { spacing: 300 });
  const res = s.convertSlabToWideBeam();
  assert.equal(res.converted, true, 'urørt standardbjelke: ingen spørsmål');
  assert.equal(res.replacedParkedBeam, false);
  const l = res.layers[0];
  assert.equal(l.count, 4);
  assert.ok(l.area_after >= l.area_before);
  const text = wideBeamSummary(res);
  assert.match(text, /A_s \+20 %/);
  assert.match(text, /outer stirrup Ø\d+ c\/c \d+ \(c\/c \d+ (= s_l,max = 0\.75·d = \d+ mm rounded down to 25 mm|is the maximum used)/);
  assert.match(text, /ρ_w,min/);
});

test('4: hasParkedBeam er usann for en urørt standardbjelke, sann for en bjelke brukeren har endret', () => {
  const a = createStore();
  a.setSectionType('slab');
  assert.equal(a.hasParkedBeam(), false);
  const b = createStore();
  b.updateLayer('L1', { count: 4 });
  b.setSectionType('slab');
  assert.equal(b.hasParkedBeam(), true);
  assert.deepEqual(b.convertSlabToWideBeam(), { converted: false, reason: 'parked_beam_exists' });
});

test('4: UI-teksten — «Keep the earlier beam (cancel)», og kvitteringen nulles ved dokument og typebytte', () => {
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.match(src, />Keep the earlier beam \(cancel\)</);
  assert.ok(!/>Keep it</.test(src));
  const apply = src.slice(src.indexOf('function applyDocument'), src.indexOf('async function loadJsonFile'));
  assert.match(apply, /conversionNote = ''/);
  assert.match(apply, /invalidate\(\)/);
  const seg = src.slice(src.indexOf("renderSegment('#type-seg'"), src.indexOf("renderSegment('#type-seg'") + 600);
  assert.match(seg, /conversionNote = ''/);
});

/* ------------------------------------------------------------------ *
 * 5. Gamle resultater etter lasting
 * ------------------------------------------------------------------ */

test('5: main.js forkaster et svar når payloaden er endret mens motoren regnet', () => {
  const src = readFileSync(here('../js/main.js'), 'utf8');
  assert.match(src, /const sentJson = JSON\.stringify\(payload\)/);
  assert.match(src, /if \(current !== sentJson\) \{\s*ui\.render\(\);\s*return null;/);
  // Og en lastet fil nuller resultatet i storen.
  const s = createStore();
  s.setResult({ ok: true });
  s.replaceState(exampleState('ex3-mixed-fywk'));
  assert.equal(s.getState().result, null);
});

/* ------------------------------------------------------------------ *
 * 10. Id-tellere og kollisjonsmeldingen
 * ------------------------------------------------------------------ */

test('10: etter et lastet dokument fortsetter id-ene fra dokumentet, ikke fra økten', () => {
  const s = createStore();
  for (let i = 0; i < 10; i++) s.addLayer({ dia: 12, count: 2, edge: 'top' });
  for (let i = 0; i < 4; i++) s.addStirrup({ kind: 'link', dia: 8, legs: 1 });
  s.replaceState(exampleState('ex2-beam-interleaved-and-link'));
  assert.equal(s.addLayer({ dia: 12, count: 2, edge: 'top' }).id, 'L4');
  assert.equal(s.addStirrup({ kind: 'link', dia: 8, legs: 1 }).id, 'S3');
});

test('10: «+ 20Ø20 b» sier at 20 jern ikke får plass, ikke at en gruppe kolliderer med seg selv', () => {
  const st = createStore().getState();
  const plan = planShorthand(parseShorthand('+ 20Ø20 b', st), st);
  const txt = plan.errors.join(' ');
  assert.match(txt, /20 bars do not fit: (clear distance|the bars overlap by) [\d.]+ mm &lt; 21\.0 mm/);
  assert.ok(!/collides/.test(txt), txt);
});

/* ------------------------------------------------------------------ *
 * 8. f_ywk
 * ------------------------------------------------------------------ */

test('8: f_ywk > 600 er en blokkerende FEIL med tallet; < 400 en advarsel med tallet', () => {
  const s = createStore();
  s.updateCombo('C1', { M_Ed: -100, V_Ed: 100 });
  s.updateStirrup('S1', { fywk: 5000 });
  const hi = validate(s.getState()).find((m) => m.code === 'stirrup_fywk_too_high');
  assert.ok(hi);
  assert.equal(hi.severity, 'error');
  assert.match(hi.message, /5000 MPa/);
  assert.equal(validationDetail(hi, s.getState()), 'f_ywk = 5000 MPa > 600 MPa');
  s.updateStirrup('S1', { fywk: 355 });
  const lo = validate(s.getState()).find((m) => m.code === 'stirrup_fywk_out_of_range');
  assert.equal(lo.severity, 'warning');
  assert.equal(validationDetail(lo, s.getState()), 'f_ywk = 355 MPa < 400 MPa');
  s.updateStirrup('S1', { fywk: 600 });
  assert.ok(!validate(s.getState()).some((m) => /fywk/.test(m.code)));
});

test('8: en ny bøylerad arver ikke en f_ywk utenfor 400–600', () => {
  const s = createStore();
  s.patch('steel', { fyk: 700 });
  assert.equal(s.addStirrup({ kind: 'link', legs: 1 }).fywk, 500);
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.match(src, /const fywk = f >= 400 && f <= 600 \? \{ fywk: f \} : \{\};/);
});

/* ------------------------------------------------------------------ *
 * 9. Typebytte for en bøylerad
 * ------------------------------------------------------------------ */

test('9: legsForKind — én regel for antallet bein ved typebytte', () => {
  assert.equal(legsForKind('link', 2), 1);
  assert.equal(legsForKind('link', 4), 1);
  assert.equal(legsForKind('inner', 3), 2);
  assert.equal(legsForKind('inner', 1), 2);
  assert.equal(legsForKind('inner', 4), 4);
  assert.equal(legsForKind('outer', 1), 2);
  assert.equal(legsForKind('outer', 3), 3);
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.match(src, /legs: legsForKind\(el\.value, st\?\.legs\)/);
});

test('9: ingen ytre rad — figuren tegner ingen lukket omkretsbøyle', () => {
  const s = createStore();
  s.updateStirrup('S1', { kind: 'inner' });
  const st = s.getState();
  assert.equal(stirrupGeometry(st), null);
  assert.ok(!/data-role="stirrup"/.test(drawSection(st)));
  assert.ok(codes(st).includes('stirrup_no_outer'));
  // Og en gammel rad uten `kind` tegnes som før.
  assert.ok(stirrupGeometry(createStore().getState()));
});

/* ------------------------------------------------------------------ *
 * 11. «? all shorthand» kan klikkes
 * ------------------------------------------------------------------ */

test('11: «? all shorthand» er en knapp som åpner hjelpen', () => {
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  assert.equal((src.match(/<button type="button" data-sh-help[^>]*><kbd>\?<\/kbd> all shorthand<\/button>/g) || []).length, 2);
  const setup = src.slice(src.indexOf('function setupShorthand'), src.indexOf('function setupShorthand') + 800);
  assert.match(setup, /closest\?\.\('\[data-sh-help\]'\)/);
  assert.match(setup, /\$\('#help'\)\?\.classList\.remove\('hidden'\)/);
});

/* ------------------------------------------------------------------ *
 * 6, 7, 12. Rapporten og kontrollene
 * ------------------------------------------------------------------ */

const fixture = (name) => JSON.parse(readFileSync(here(`fixtures/v6-result-${name}.json`), 'utf8'));
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&gt;/g, '>').replace(/\s+/g, ' ');

test('6/7: eksempel 4 — s_t-linja for én rad, Not OK, og samlet vurdering Not OK', () => {
  const st = exampleState('ex4-reference-single-group');
  const res = fixture('ex4-reference-single-group');
  assert.ok(!('stirrup_transverse_spacing_ok' in res.checks), 'motoren sender ikke nøkkelen for én rad');
  assert.equal(res.checks.all_ok, true, 'motorens svar er uendret');
  const one = singleRowStCheck(st, resultStMax(res));
  assert.ok(Math.abs(one.st_actual - 918) < 1, String(one.st_actual));
  assert.equal(one.ok, false);
  const v = checksWithSingleRowSt(res.checks, one);
  const rows = checkRows(v.checks, v.labels);
  const line = rows.find((r) => r.key === 'stirrup_transverse_spacing_ok');
  assert.equal(line.label, 'Transverse leg spacing s_t ≤ s_t,max (EC2 9.2.2(8)): 918 mm / 221 mm');
  assert.equal(line.text, 'Not OK');
  assert.equal(rows.find((r) => r.key === 'all_ok').text, 'Not OK');
  // Rapporten: egen del for inndatakontrollene, s_t i skjærtabellen, og kontrollinja.
  const txt = plain(buildReportHtml(st, res));
  assert.match(txt, /Warnings from the input checks Severity Message Code Warning The largest spacing between neighbouring stirrup legs/);
  assert.match(txt, /largest gap between legs 918\.0 mm > s_t,max = 221\.3 mm \(EC2 9\.2\.2\(8\)\) — add inner stirrups or links/);
  assert.match(txt, /s_t ≤ s_t,max \(EC2 9\.2\.2\(8\)\) \[mm\] 918 \/ 221 — Not OK/);
  assert.match(txt, /Overall assessment Not OK/);
});

test('7: s_t-linja kommer ikke for flere rader (motoren sender den) eller for en smal bjelke som holder', () => {
  const res = fixture('ex2-beam-interleaved-and-link');
  const st = exampleState('ex2-beam-interleaved-and-link');
  assert.equal(singleRowStCheck(st, resultStMax(res)), null);
  const narrow = createStore().getState();
  const ok = singleRowStCheck(narrow, 300);
  assert.equal(ok.ok, true);
  const v = checksWithSingleRowSt({ all_ok: true }, ok);
  assert.equal(v.checks.all_ok, true);
});

test('7: s_t-meldingen snakker ikke om «more than two legs» og gir et råd', () => {
  const m = CODE_MESSAGES.stirrup_legs_spacing_exceeds_max;
  assert.ok(!/more than two legs|inner legs/.test(m), m);
  assert.match(m, /add inner stirrups or links/);
});

test('12: rapportpuss — d_c med én desimal, ingen løs «V», engelske likningsnavn, laveste f_ywk', () => {
  const html1 = buildReportHtml(exampleState('ex1-wide-beam-two-groups'), fixture('ex1-wide-beam-two-groups'));
  assert.ok(!/result-value">V /.test(html1));
  assert.ok(!/lign\.|spec §/.test(html1));
  assert.match(plain(html1), /L1 5Ø16 c\/c 200 — same row as L2 Bottom 53\.0 1005/);
  assert.match(plain(html1), /η = M_Ed \/ M_Rd\(N_Ed\) 0\.765 η_V = V_Ed \/ V_Rd 0\.765/);
  const html3 = buildReportHtml(exampleState('ex3-mixed-fywk'), fixture('ex3-mixed-fywk'));
  assert.match(plain(html3), /A_sw\/s,required \[mm²\/mm\] \(at the lowest f_ywk\)/);
  const html2 = plain(buildReportHtml(exampleState('ex2-beam-interleaved-and-link'), fixture('ex2-beam-interleaved-and-link')));
  assert.match(html2, /Closed stirrups carry ≥ 0\.5·V_Ed \(EC2 9\.2\.2\(4\)\): V_Rd,s,closed [\d.]+ kN \/ 0\.5·V_Ed [\d.]+ kN/);
});

test('5: Ctrl+Space virker også når en nedtrekksliste har fokus (fangstfasen)', () => {
  const src = readFileSync(here('../js/ui.js'), 'utf8');
  const i = src.indexOf("if (!(e.target && e.target.tagName === 'SELECT')) return;");
  assert.ok(i > 0);
  const block = src.slice(i, i + 500);
  assert.match(block, /shortcutFor\(e, \{ inField: true \}\)/);
  assert.match(src.slice(i, i + 700), /\}, true\);/);
});
