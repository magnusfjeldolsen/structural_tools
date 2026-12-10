/**
 * v6-legacy-states.mjs — tilstander UTEN v6-feltene (`row_with`, c/c i bjelke,
 * `y_offset`, `kind`, `leg_y`), bygd gjennom storen slik appen bygger dem.
 *
 * HVORFOR: spec v6 §0 punkt 4 krever at en tilstand uten de nye feltene gir
 * BIT-IDENTISK payload som før. `fixtures/v6-legacy-golden.json` ble skrevet av
 * `gen-v6-legacy-golden.mjs` med koden FØR v6 (commit 2c5b596), og
 * `v6-legacy.test.mjs` påstår at dagens kode gir nøyaktig de samme bytene. Fila
 * skal derfor IKKE regenereres for å få testen grønn — en forskjell er en
 * regresjon, ikke en utdatert fasit.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createStore } from '../js/store.js';
import { parseSectionDocument } from '../js/polygon.js';

const HD265 = parseSectionDocument(
  readFileSync(fileURLToPath(new URL('./fixtures/section-hd265-7holes.json', import.meta.url)), 'utf8')
).polygon;

/** Navn → funksjon som gir en ferdig tilstand. Rekkefølgen er fasitens. */
export const LEGACY_STATES = {
  default_beam: () => createStore().getState(),

  default_slab: () => {
    const s = createStore();
    s.setSectionType('slab');
    return s.getState();
  },

  slab_two_layers: () => {
    const s = createStore();
    s.setSectionType('slab');
    s.addLayer({ dia: 10, edge: 'top' });
    s.addLayer({ dia: 16, edge: 'bottom' });
    return s.getState();
  },

  beam_stacked_and_top: () => {
    const s = createStore();
    s.addLayer({ dia: 25, count: 4, edge: 'bottom' });
    s.addLayer({ dia: 12, count: 2, edge: 'top' });
    s.updateCombo('C1', { M_Ed: -180, V_Ed: 120 });
    s.addCombo({ type: 'quasi_permanent', M_Ed: -90 });
    return s.getState();
  },

  beam_four_legs: () => {
    const s = createStore();
    s.patch('geometry', { b: 500, h: 700 });
    s.updateLayer('L1', { count: 6, dia: 20 });
    s.updateStirrup('S1', { dia: 10, legs: 4, spacing: 200 });
    s.updateCombo('C1', { M_Ed: -300, V_Ed: 250 });
    return s.getState();
  },

  beam_three_legs_locked_dc: () => {
    const s = createStore();
    s.updateLayer('L1', { count: 5, dia: 16 });
    s.updateLayer('L1', { dc: 60 });
    s.addLayer({ dia: 20, count: 2, edge: 'bottom' });
    s.updateStirrup('S1', { legs: 3, dia: 8 });
    s.updateCombo('C1', { M_Ed: 150 });
    return s.getState();
  },

  // `stirrup_legs_spacing_exceeds_max` skal fortsatt komme med SAMME tall.
  beam_wide_three_legs: () => {
    const s = createStore();
    s.patch('geometry', { b: 1200 });
    s.updateLayer('L1', { count: 7, dia: 16 });
    s.updateStirrup('S1', { dia: 10, legs: 3 });
    s.updateCombo('C1', { M_Ed: -250, V_Ed: 200 });
    return s.getState();
  },

  beam_too_wide_layer: () => {
    const s = createStore();
    s.updateLayer('L1', { count: 8, dia: 25 });
    return s.getState();
  },

  beam_no_stirrups: () => {
    const s = createStore();
    s.removeStirrup('S1');
    s.updateCombo('C1', { M_Ed: -100 });
    return s.getState();
  },

  custom_default: () => {
    const s = createStore();
    s.setSectionType('custom');
    return s.getState();
  },

  custom_hd265: () => {
    const s = createStore();
    s.setSectionType('custom');
    s.setCustomPolygon(HD265);
    s.updateLayer(s.getState().layers[0].id, { dia: 12, count: 8 });
    return s.getState();
  },
};
