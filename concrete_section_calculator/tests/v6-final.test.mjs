/**
 * v6-final.test.mjs — sluttrunden for sak #102: funnene fra de to siste
 * gjennomgangene (kode/EC2 og en kald nettleserøkt), ett eller flere tester per punkt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { legGap, stirrupLegPositions } from '../js/rebar.js';
import { barGeometry, validate } from '../js/section.js';
import { createStore } from '../js/store.js';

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
