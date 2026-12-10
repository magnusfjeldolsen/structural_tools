/**
 * v6-figure.test.mjs — tverrsnittsfiguren med delte rader og flere bøylerader (sak #102).
 *
 *  1. LAYOUT: ingen to tekstbokser overlapper, og ingen går ut av viewBox — for de fire
 *     eksemplene og de oppsettene der merkelappene tidligere kolliderte
 *     (`v6-figure-states.mjs`). Boksene anslås fra skriftstørrelse × antall tegn med
 *     samme tegnbredde (`GLYPH_W`) og versalhøyde (`LABEL_ASCENT`) som figuren selv
 *     reserverer plass med; SVG kan ikke måles uten et DOM.
 *  2. FIGUR MOT MODELL, PÅ GEOMETRIEN: bøylebeina leses av de TEGNEDE strekene (rect-
 *     kanter og loddrette path-segmenter), regnet tilbake til modell-mm gjennom
 *     tegnemålestokken, og sammenliknes med payloadens `leg_y`. Ingen `data-leg-y` —
 *     en test som leser attributtet, ville bestått også om streken sto et annet sted.
 *  3. Binderen: én bøyeradius for begge krokene, streken ved siden av jernet.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPayload } from '../js/payload.js';
import { createStore } from '../js/store.js';
import {
  GLYPH_W, LABEL_ASCENT, drawSection, sectionViewBox, stirrupRowsGeometry,
} from '../js/section-draw.js';
import { EXAMPLE_NAMES, FIGURE_STATES, exampleState } from './v6-figure-states.mjs';

const near = (a, b, tol = 2e-3) => Math.abs(a - b) <= tol;
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/* ------------------------------------------------------------------ *
 * 1. Layout
 * ------------------------------------------------------------------ */

function viewBoxOf(svg) {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  return { w: Number(m[1]), h: Number(m[2]) };
}

/** Alle `<text>` som bokser i papirkoordinater: `{text, x0, x1, y0, y1}`. */
function textBoxes(svg) {
  const out = [];
  for (const m of svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)) {
    const attr = (k) => (new RegExp(`(?:^| )${k}="([^"]*)"`).exec(m[1]) || [])[1];
    const text = unesc(m[2]);
    const x = Number(attr('x'));
    const y = Number(attr('y'));
    const fs = Number(attr('font-size'));
    const w = text.length * fs * GLYPH_W;
    const anchor = attr('text-anchor') || 'start';
    const along = anchor === 'middle' ? [-w / 2, w / 2] : anchor === 'end' ? [-w, 0] : [0, w];
    if (/rotate\(-90/.test(attr('transform') || '')) {
      // Rotert −90° om (x, y): teksten går oppover, grunnlinja står loddrett i x.
      out.push({ text, x0: x - LABEL_ASCENT * fs, x1: x, y0: y - along[1], y1: y - along[0] });
    } else {
      out.push({ text, x0: x + along[0], x1: x + along[1], y0: y - LABEL_ASCENT * fs, y1: y });
    }
  }
  return out;
}

const OPTS = {
  'A4 174 mm': { width: 174 },
  'A4, rapportens etikett': { width: 174, stirrupLabel: 'strong' },
  'skjerm 600 px': { width: 600, unit: 'px' },
  'skjerm 360 px': { width: 360, unit: 'px' },
};

for (const [name, make] of Object.entries(FIGURE_STATES)) {
  for (const [optName, opts] of Object.entries(OPTS)) {
    test(`layout — ${name}, ${optName}: ingen tekst overlapper, ingen går ut av figuren`, () => {
      const svg = drawSection(make(), opts);
      const vb = viewBoxOf(svg);
      const boxes = textBoxes(svg);
      assert.ok(boxes.length >= 3, 'figuren har tekst');
      for (const b of boxes) {
        assert.ok(b.x0 >= -0.01 && b.x1 <= vb.w + 0.01 && b.y0 >= -0.01 && b.y1 <= vb.h + 0.01,
          `«${b.text}» går ut av viewBox (${b.x0.toFixed(2)}–${b.x1.toFixed(2)} × ` +
          `${b.y0.toFixed(2)}–${b.y1.toFixed(2)} i ${vb.w} × ${vb.h})`);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6
            && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6;
          assert.ok(!overlap, `«${a.text}» og «${b.text}» overlapper`);
        }
      }
    });
  }
}

test('layout: plata med delt rad bryter merkelappen i stedet for å klippe den', () => {
  const svg = drawSection(FIGURE_STATES['slab-shared-row'](), { width: 174 });
  const texts = textBoxes(svg).map((b) => b.text);
  assert.ok(texts.includes('Ø16 c/c 200 +'), texts.join(' | '));
  assert.ok(texts.includes('Ø12 c/c 200'), texts.join(' | '));
  assert.ok(texts.includes('dc = 43 / 41 mm'), texts.join(' | '));
});

test('layout: to delte rader over hverandre får luft mellom «dc»-linja og neste merkelapp', () => {
  for (const opts of Object.values(OPTS)) {
    const boxes = textBoxes(drawSection(FIGURE_STATES['two-stacked-shared-rows'](), opts));
    const dc = boxes.find((b) => b.text === 'dc = 92 / 90 mm');
    const next = boxes.find((b) => b.text === '4Ø16 + 3Ø12');
    assert.ok(dc && next);
    assert.ok(next.y0 - dc.y1 > 0.3 * (opts.width / 174), `bare ${next.y0 - dc.y1} mellom dem`);
  }
});

test('bøyleetiketten: står under snittet når den ikke får plass mellom beina', () => {
  for (const name of ['four-stirrup-rows-300', 'ex1-wide-beam-two-groups']) {
    const state = FIGURE_STATES[name]();
    const svg = drawSection(state, { width: 174 });
    const vb = sectionViewBox(state, { width: 174 });
    const bottom = (vb.minZ + vb.h - (-state.geometry.h / 2)) * vb.scale;
    const legend = [...svg.matchAll(/data-role="stirrup-legend" x="[\d.]+" y="([\d.]+)"/g)];
    assert.ok(legend.length >= 1, `${name}: etiketten er ikke under snittet`);
    for (const m of legend) assert.ok(Number(m[1]) > bottom, `${name}: ${m[1]} ≤ ${bottom}`);
  }
  // Det enkle oppsettet (én ytre rad) er uendret: midt i bøylen, med maske.
  const svg = drawSection(exampleState('ex4-reference-single-group'), { width: 174 });
  assert.ok(!/stirrup-legend/.test(svg));
  assert.match(svg, />Ø12 c\/c 200 \(2 legs\)<\/text>/);
});

test('bøyleetiketten: rapportens variant er mørk og i målskriftens størrelse', () => {
  const state = exampleState('ex4-reference-single-group');
  const muted = drawSection(state, { width: 174 });
  const strong = drawSection(state, { width: 174, stirrupLabel: 'strong' });
  const label = (svg) => /font-size="([\d.]+)" fill="([^"]+)">Ø12 c\/c 200 \(2 legs\)/.exec(svg);
  assert.equal(label(muted)[2], '#71717a');
  assert.equal(label(strong)[2], '#18181b');
  assert.ok(Number(label(strong)[1]) > Number(label(muted)[1]));
});

/* ------------------------------------------------------------------ *
 * Bøyleetikettens beinsum (punkt 12)
 * ------------------------------------------------------------------ */

test('bøyleetiketten: bein summeres bare over rader med samme c/c', () => {
  // ex2: ytre c150 og binder c300 står ikke i de samme snittene.
  assert.equal(stirrupRowsGeometry(exampleState('ex2-beam-interleaved-and-link')).label,
    'Ø10 c/c 150 (2 legs) + link Ø8 c/c 300 (1 leg)');
  // ex1: alle c200 — summen gjelder hvert snitt.
  assert.equal(stirrupRowsGeometry(exampleState('ex1-wide-beam-two-groups')).label,
    'Ø10 c/c 200 + 2 × inner Ø10 c/c 200 (6 legs)');
  assert.equal(stirrupRowsGeometry(FIGURE_STATES['four-stirrup-rows-300']()).label,
    'Ø10 c/c 150 (2 legs) + inner Ø8 c/c 150 (2 legs) + 2 × link Ø8 c/c 300 (2 legs)');
});

/* ------------------------------------------------------------------ *
 * 2. Figur mot modell, på den tegnede geometrien
 * ------------------------------------------------------------------ */

/** Loddrette streker i en SVG-bit, som papir-x: rect-kanter og loddrette path-segmenter. */
function verticalStrokes(fragment, minLength) {
  const xs = [];
  for (const m of fragment.matchAll(/<rect [^>]*?x="([-\d.]+)" y="[-\d.]+" width="([-\d.]+)" height="([-\d.]+)"/g)) {
    const [x, w, h] = m.slice(1).map(Number);
    if (h >= minLength) xs.push(x, x + w);
  }
  for (const m of fragment.matchAll(/<path [^>]*?d="([^"]+)"/g)) {
    // Bare M og L har sluttpunkt i to tall; A har sju, og buen er ikke en loddrett strek.
    const tokens = m[1].trim().split(/\s+/);
    let prev = null;
    for (let i = 0; i < tokens.length;) {
      const cmd = tokens[i];
      if (cmd === 'M' || cmd === 'L') {
        const p = [Number(tokens[i + 1]), Number(tokens[i + 2])];
        if (cmd === 'L' && prev && Math.abs(p[0] - prev[0]) < 1e-6 && Math.abs(p[1] - prev[1]) >= minLength) xs.push(p[0]);
        prev = p;
        i += 3;
      } else if (cmd === 'A') {
        prev = [Number(tokens[i + 6]), Number(tokens[i + 7])];
        i += 8;
      } else {
        i += 1;
      }
    }
  }
  return xs;
}

function linkState() {
  // Binder om et Ø25 nede og et Ø12 oppe i samme y: krokene har ulik tangeringsradius.
  const s = createStore();
  s.patch('geometry', { b: 400, h: 600 });
  s.updateLayer('L1', { dia: 25, count: 3 });
  s.addLayer({ dia: 12, count: 3, edge: 'top' });
  s.updateStirrup('S1', { dia: 10, spacing: 150 });
  s.addStirrup({ kind: 'link', dia: 8, spacing: 150, legs: 1 });
  return s.getState();
}

const GEOMETRY_CASES = {
  ...Object.fromEntries(EXAMPLE_NAMES.map((n) => [n, () => exampleState(n)])),
  'four-stirrup-rows-300': FIGURE_STATES['four-stirrup-rows-300'],
  'link-two-diameters': linkState,
};

for (const [name, make] of Object.entries(GEOMETRY_CASES)) {
  test(`figur mot modell (geometri) — ${name}: hvert bein er en tegnet strek ved payloadens leg_y`, () => {
    const state = make();
    const payload = buildPayload(state);
    const opts = { width: 174 };
    const svg = drawSection(state, opts);
    const vb = sectionViewBox(state, opts);
    const toModel = (x) => x / vb.scale + vb.minY;
    const minLen = 0.3 * state.geometry.h * vb.scale;

    const sent = payload.section.rebar.flatMap((r) => r.bars || []);
    const maxBar = Math.max(...sent.map((b) => b.dia));
    const stirrups = (payload.section.shear?.stirrups || []).filter((st) => Array.isArray(st.leg_y));
    if (!stirrups.length) {
      assert.equal(stirrupRowsGeometry(state), null, 'enkelt oppsett uten leg_y');
      return;
    }
    for (const st of stirrups) {
      if (st.kind === 'outer') {
        const g = /<g data-role="stirrup"[^>]*>(<rect [^>]*\/>)/.exec(svg);
        const xs = verticalStrokes(g[1], minLen).map(toModel).sort((a, b) => a - b);
        const want = st.leg_y.slice().sort((a, b) => a - b);
        assert.ok(near(xs[0], want[0], 0.02) && near(xs[1], want[want.length - 1], 0.02),
          `${name}: ytre bøyle tegnet ${xs} mot leg_y ${want}`);
        continue;
      }
      const g = new RegExp(`<g data-role="stirrup-row" data-row="${st.id}"[^>]*>(.*?)</g>`, 's').exec(svg);
      assert.ok(g, `${name}: rad ${st.id} er ikke tegnet`);
      const drawn = verticalStrokes(g[1], minLen).map(toModel);
      assert.equal(drawn.length, st.leg_y.length, `${name}: ${st.id} har ${drawn.length} streker, ${st.leg_y.length} bein`);
      // Streken står ved beinet: på beinet, eller høyst én bøyeradius til siden
      // (der beinet går rundt et jern). Hver strek brukes én gang.
      const maxR = (maxBar + st.dia) / 2 + 0.02;
      const free = drawn.slice();
      for (const y of st.leg_y) {
        const k = free.findIndex((x) => Math.abs(x - y) <= maxR);
        assert.ok(k >= 0, `${name}: ${st.id}, bein y = ${y} har ingen strek innen ${maxR} mm (tegnet ${drawn.map((v) => v.toFixed(1))})`);
        free.splice(k, 1);
      }
    }
  });
}

/* ------------------------------------------------------------------ *
 * 3. Binderen
 * ------------------------------------------------------------------ */

test('binder: én radius for begge krokene, streken ved siden av jernet, aldri gjennom det', () => {
  const state = linkState();
  const opts = { width: 174 };
  const svg = drawSection(state, opts);
  const vb = sectionViewBox(state, opts);
  const px = (y) => (y - vb.minY) * vb.scale;
  const link = stirrupRowsGeometry(state).rows.find((r) => r.kind === 'link').links[0];
  assert.ok(link.top && link.bottom, 'binderen griper både et over- og et underkantjern');
  assert.ok(Math.abs(link.top.radius - link.bottom.radius) > 1, 'krokene har ulik tangeringsradius');

  const d = /<g data-role="stirrup-row"[^>]*data-kind="link"[^>]*><path [^>]*d="([^"]+)"/.exec(svg)[1];
  const arcs = [...d.matchAll(/A ([\d.]+) ([\d.]+) 0 0 1 ([-\d.]+) ([-\d.]+)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(arcs.length, 2);
  const R = Math.max(link.top.radius, link.bottom.radius) * vb.scale;
  for (const [rx, ry] of arcs) assert.ok(near(rx, R) && near(ry, R), `buen har radius ${rx}, ikke ${R}`);
  // Buene er halvsirkler om jernet: endepunktene ligger symmetrisk om jernets x.
  const xBar = px(link.y);
  assert.ok(near(arcs[0][2], xBar + R), `toppbuen slutter i ${arcs[0][2]}, ikke ${xBar + R}`);
  assert.ok(near(arcs[1][2], xBar - R), `bunnbuen slutter i ${arcs[1][2]}, ikke ${xBar - R}`);
  // Den rette streken står R til siden — utenfor jernet, ikke gjennom senteret.
  const xs = verticalStrokes(`<path d="${d}"/>`, 0.3 * state.geometry.h * vb.scale);
  assert.equal(xs.length, 1);
  assert.ok(near(xs[0], xBar + R), `streken står i ${xs[0]}, jernet i ${xBar}`);
  assert.ok(xs[0] - xBar >= (25 / 2) * vb.scale - 1e-6, 'streken går gjennom jernet');
});
