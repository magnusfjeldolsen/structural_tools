/**
 * Det som fryses for en gammel tilstand: alt en bruker kan se eller motoren kan
 * få. Brukes både av generatoren (før v6) og av testen (etter), så de to kan
 * aldri måle ulike ting.
 */
import { buildPayload } from '../js/payload.js';
import { barPositions, recomputeAutoDc, stirrupCoverDia } from '../js/rebar.js';
import { barGeometry, validate } from '../js/section.js';
import { drawSection, stirrupGeometry } from '../js/section-draw.js';

export function legacySnapshot(state) {
  const opts = { ...state, stirrup_dia: stirrupCoverDia(state) };
  return {
    payload: JSON.stringify(buildPayload(state)),
    validate: validate(state).map((m) => ({ code: m.code, severity: m.severity, message: m.message })),
    dc: recomputeAutoDc(state).map((l) => l.dc),
    bars: (state.layers || []).map((l) => barPositions(l, barGeometry(state), opts)),
    stirrup: JSON.stringify(stirrupGeometry(state)),
    svg: drawSection(state),
  };
}
