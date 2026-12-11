/**
 * Tverrsnitt som setter figurens merkelapper på prøve (v6, sak #102): de fire
 * eksemplene i `examples/` pluss de oppsettene der etiketter tidligere kolliderte —
 * tre grupper i én rad, to delte rader over hverandre, fire bøylerader i en 300 mm
 * bjelke og en plate med delt rad. Bygd gjennom storen, slik en bruker ville bygd dem.
 * Brukes av `v6-figure.test.mjs`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { fromDocument } from '../js/serialize.js';
import { createStore } from '../js/store.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export const EXAMPLE_NAMES = [
  'ex1-wide-beam-two-groups',
  'ex2-beam-interleaved-and-link',
  'ex3-mixed-fywk',
  'ex4-reference-single-group',
];

export const exampleState = (name) =>
  fromDocument(JSON.parse(readFileSync(here(`../examples/${name}.json`), 'utf8'))).state;

export const FIGURE_STATES = {
  ...Object.fromEntries(EXAMPLE_NAMES.map((n) => [n, () => exampleState(n)])),

  'three-groups-one-row': () => {
    const s = createStore();
    s.patch('geometry', { b: 500, h: 600 });
    s.updateLayer('L1', { dia: 25, count: 3 });
    s.addLayer({ dia: 16, count: 2, edge: 'bottom', row_with: 'L1' });
    s.addLayer({ dia: 12, count: 2, edge: 'bottom', row_with: 'L1' });
    return s.getState();
  },

  'two-stacked-shared-rows': () => {
    const s = createStore();
    s.patch('geometry', { b: 400, h: 600 });
    s.updateLayer('L1', { dia: 16, count: 4 });
    s.addLayer({ dia: 12, count: 3, edge: 'bottom', row_with: 'L1' });
    const l3 = s.addLayer({ dia: 16, count: 5, edge: 'bottom' });
    const id3 = l3?.id || s.getState().layers.at(-1).id;
    s.addLayer({ dia: 12, count: 4, edge: 'bottom', row_with: id3 });
    s.addLayer({ dia: 12, count: 2, edge: 'top' });
    return s.getState();
  },

  'four-stirrup-rows-300': () => {
    const s = createStore();
    s.patch('geometry', { b: 300, h: 500 });
    s.updateLayer('L1', { dia: 20, count: 4 });
    s.addLayer({ dia: 12, count: 2, edge: 'top' });
    s.updateStirrup('S1', { dia: 10, spacing: 150 });
    s.addStirrup({ kind: 'inner', dia: 8, spacing: 150, legs: 2 });
    s.addStirrup({ kind: 'link', dia: 8, spacing: 300, legs: 1 });
    s.addStirrup({ kind: 'link', dia: 8, spacing: 300, legs: 1 });
    return s.getState();
  },

  'slab-shared-row': () => {
    const s = createStore();
    s.setSectionType('slab');
    const first = s.getState().layers[0].id;
    s.updateLayer(first, { dia: 16, spacing: 200 });
    s.addLayer({ dia: 12, spacing: 200, edge: 'bottom', row_with: first });
    s.addLayer({ dia: 10, spacing: 150, edge: 'top' });
    return s.getState();
  },
};
