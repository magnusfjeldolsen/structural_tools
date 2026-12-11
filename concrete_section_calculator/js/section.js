/**
 * section.js — geometrimodellen, de avledede størrelsene, og valideringen.
 *
 * HVORFOR VALIDERINGEN RETURNERER EN LISTE OG IKKE KASTER
 * Et halvutfylt skjema er normaltilstanden mens brukeren skriver, ikke en
 * feilsituasjon. `validate()` gir derfor en liste med `{code, severity,
 * message, field}` som UI-en kan tegne ved feltene og rapporten kan gjenta —
 * og den gir NORSK tekst, fordi alternativet er at en rå engelsk `ValueError`
 * fra `structuralcodes` lekker ut i grensesnittet (plan §4.4).
 *
 * INVARIANTEN SOM BESKYTTES HER
 * Regel 1 er den viktige: et jern som ligger UTENFOR tverrsnittet integreres
 * glad med full stålspenning og uten omkringliggende betong. Motoren feiler
 * ikke, den svarer bare med et tøvete tall. Det er derfor `dc + Ø/2 < h`
 * sjekkes på JS-siden, før payloaden i det hele tatt bygges.
 *
 * `N_Ed` mot `n_min`/`n_max` sjekkes IKKE her: de tallene finnes først etter at
 * motoren har regnet dem, og hører derfor hjemme i `engine.py` (plan §5.3).
 *
 * SAMME GRENSE GJELDER `derived()`: `d_eff`, `As_tension` og `rho` derfra er
 * ESTIMATER for skjemaet før første beregning. EC2-`d` avhenger av
 * tøyningsplanet ved brudd, som bare motoren har. Se `derived()` og
 * `rebar.js:effectiveDepthGeometric()`.
 *
 * DOM-fri og ren (plan §2.3 punkt 2).
 */

import { concreteProps } from './materials.js';
import { circleInConcrete, chordIntervals, polygonIssues, polygonProps } from './polygon.js';
import {
  aswPerSpacing,
  barPlacementOpts,
  barPositions,
  effectiveDepth,
  effectiveDepthGeometric,
  layerArea,
  layerBarCount,
  layerCentroidZ,
  layerDepth,
  layersOnEdge,
  layerSpan,
  legGap,
  spacingLayerToBars,
  minClearBetween,
  minClearDistance,
  outerStirrupIndex,
  resolveRows,
  STIRRUP_KINDS,
  isSimpleStirrupSetup,
  stirrupKind,
  stirrupLegPositions,
  stirrupSideDia,
  tensionArea,
  totalArea,
  totalAswPerSpacing,
} from './rebar.js';

/** Plata er ALLTID 1000 mm bred — alt regnes per meter (plan §1). */
export const SLAB_WIDTH = 1000;

// Selve konstanten bor i `rebar.js` (`minClearDistance` sin forbruker), for å
// unngå en sirkulær import mellom denne fila og den. Re-eksportert her fordi
// dette er der navnet historisk har hørt hjemme, og andre filer importerer
// det herfra.
export { MIN_CLEAR_SPACING } from './rebar.js';

function num(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Er snittet et fritt tverrsnitt (polygon med hull, sak #83)?
 *
 * Alle de gamle testene på `sectionType === 'slab'` lar `'custom'` falle i bjelkegrenen,
 * og det er med vilje: et fritt tverrsnitt har `antall × Ø`-lag, bøyler og sidedekning
 * som en bjelke. Det som er ANNERLEDES — arealet, `b_t`, `b_w`, `h₀`, tegningen — spør
 * denne funksjonen eksplisitt.
 */
export function isCustomSection(state = {}) {
  return state.sectionType === 'custom';
}

/**
 * Polygonet for et fritt tverrsnitt, i modulens system (omskrevet rektangel sentrert i
 * origo — `store.js` normaliserer ved hver dør inn), eller `null` for rektangel og plate.
 *
 * `geometry.b`/`geometry.h` holdes av `store.js` lik det omskrevne rektangelet, slik at
 * de 14 rå leserne av `b`/`h` (tegningens ramme, `dc` fra kanten, `d`) ser de riktige
 * tallene uten å vite at snittet er et polygon. Polygonet er den ENE kilden; `b`/`h` er
 * avledet av den, aldri omvendt.
 */
export function sectionPolygon(state = {}) {
  if (!isCustomSection(state)) return null;
  const g = state.geometry || {};
  if (!Array.isArray(g.outer)) return null;
  return { outer: g.outer, holes: Array.isArray(g.holes) ? g.holes : [] };
}

/**
 * Geometrien `barPositions()` skal ha: `{b, h}`, pluss polygonet for et fritt
 * tverrsnitt. ÉN funksjon for payloaden og tegningen, slik at de to aldri kan spørre
 * med ulike argumenter (se `rebar.js` sitt hode).
 */
export function barGeometry(state = {}) {
  const g = { b: sectionWidth(state), h: sectionHeight(state) };
  const polygon = sectionPolygon(state);
  if (polygon) g.polygon = polygon;
  return g;
}

/**
 * `b_w` til skjær (EC2 6.2). Rektangel og plate: bredden. Fritt tverrsnitt: det
 * EKSPLISITTE `geometry.bw`, eller `NaN` når det mangler — stegbredden kan ikke leses av
 * et vilkårlig polygon, og motoren regner da ikke skjær (svarer «ikke regnet» med grunn).
 */
export function shearWidth(state = {}) {
  if (!isCustomSection(state)) return sectionWidth(state);
  const bw = num((state.geometry || {}).bw);
  return bw > 0 ? bw : NaN;
}

/**
 * HJELPETALL for `b_w` i et fritt tverrsnitt: den MINSTE summen av betongkorder over
 * høyden skjæret virker over — fra tyngdepunktet av den (geometriske) strekkarmeringen
 * og en indre momentarm `z = z_factor·d` mot trykkanten. For hulldekket er det
 * 1200 − 7·140 = 220 mm (gjennom hullsentrene), for en T steget.
 *
 * Det er et HJELPETALL ved feltet og grunnlaget for en advarsel — det fylles ALDRI inn
 * stille som standard: EC2 sin b_w er et ingeniørvalg (minste bredde i strekksonen,
 * hensyn til kabelrør osv.), og et tall brukeren ikke har sett er en gjetning.
 *
 * `NaN` når det ikke finnes noen strekkarmering å måle fra, eller snittet ikke er et
 * fritt tverrsnitt.
 */
export function minShearChord(state = {}) {
  const polygon = sectionPolygon(state);
  if (!polygon) return NaN;
  const h = sectionHeight(state);
  const theta = activeComboTheta(state);
  const d = effectiveDepthGeometric(state.layers || [], h, theta);
  if (!(d > 0)) return NaN;
  const sagging = Math.cos(theta) >= 0;
  const zs = sagging ? h / 2 - d : -h / 2 + d;
  const zf = num((state.shear || {}).z_factor);
  const lever = (zf > 0 ? zf : 0.9) * d;
  const z1 = sagging ? zs + lever : zs - lever;
  const N = 400;
  let best = Infinity;
  for (let i = 0; i <= N; i++) {
    // Litt innenfor endepunktene: nøyaktig på et hjørne er korden udefinert.
    const t = (i + 0.5) / (N + 1);
    const z = zs + (z1 - zs) * t;
    const sum = chordIntervals(polygon, z).reduce((s, [a, b]) => s + (b - a), 0);
    if (sum < best) best = sum;
  }
  // Rett gjennom hullsentrene ligger mellom to prøvepunkter; ta også med hullenes
  // og hjørnenes egne høyder innenfor området, der korden typisk er minst.
  const lo = Math.min(zs, z1); const hi = Math.max(zs, z1);
  for (const ring of [polygon.outer, ...polygon.holes]) {
    let zmin = Infinity; let zmax = -Infinity;
    for (const [, z] of ring) { zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); }
    const mid = (zmin + zmax) / 2;
    for (const z of [mid, ...ring.map((p) => p[1])]) {
      if (z <= lo || z >= hi) continue;
      const sum = chordIntervals(polygon, z).reduce((s, [a, b]) => s + (b - a), 0);
      if (sum > 0 && sum < best) best = sum;
    }
  }
  return Number.isFinite(best) ? best : NaN;
}

/**
 * Tverrsnittsbredden. Plata overstyrer `geometry.b` — brukeren skal ikke kunne
 * skrive noe annet enn 1000 og få et resultat som later som det er per meter.
 */
export function sectionWidth(state = {}) {
  if (state.sectionType === 'slab') return SLAB_WIDTH;
  return num((state.geometry || {}).b);
}

export function sectionHeight(state = {}) {
  return num((state.geometry || {}).h);
}

/**
 * `M_Ed` (signert, `structuralcodes` sin egen konvensjon) → θ i radianer.
 *
 * ENDRINGSRUNDE 4 §1.2/§1.3: `direction` finnes ikke lenger — retningen ER
 * fortegnet. Regelen er eksakt `M_Ed <= 0 ⇒ θ = 0` (trykksone ØVERST,
 * feltmoment — sagging er NEGATIV i denne konvensjonen, IKKE norsk praksis),
 * `M_Ed > 0 ⇒ θ = π` (trykksone NEDERST, støttemoment). `NaN`/`undefined`
 * havner i `<= 0`-grenen, samme fallback som den gamle default-retningen
 * («sagging») ga.
 *
 * @param {number} M_Ed
 * @returns {number} 0 eller Math.PI
 */
export function thetaFor(M_Ed) {
  return Number(M_Ed) > 0 ? Math.PI : 0;
}

/** Kombinasjonen `state.activeCombo` peker på, eller `null`. */
export function activeCombo(state = {}) {
  return (state.combos || []).find((c) => c.id === state.activeCombo) || null;
}

/**
 * θ for den AKTIVE kombinasjonen. Brukt til estimatene som skal vises FØR
 * første beregning (`asMin`, `derived`, `layerSummary`) og til payloadens
 * `options.theta` (§1.3) — som er tverrsnittstegningens retning, ikke en
 * bestemt rads. Erstatter det gamle `state.direction`.
 */
export function activeComboTheta(state = {}) {
  const c = activeCombo(state);
  return thetaFor(c ? c.M_Ed : undefined);
}

/**
 * Sant når NOEN kombinasjon har en ikke-null aksialkraft (§2, endringsrunde 4).
 *
 * EKSAKT NULL, ingen toleranse — verdiene kommer rett fra brukerens felt via
 * `evaluate()`. `NaN`/tom teller som FRAVÆR, ikke som «har aksialkraft»: et
 * tomt felt er ikke det samme som en bevisst 0, men her skal begge tolkes
 * likt (ingen grunn til å automatisk kreve N–M for et tomt/ugyldig felt).
 *
 * @param {object} state
 */
export function axialForcesPresent(state = {}) {
  return (state.combos || []).some((c) => {
    const n = num(c.N_Ed);
    return Number.isFinite(n) && n !== 0;
  });
}

/**
 * Analysene brukeren får velge blant. Uten aksialkraft: alle tre. Med: uten
 * `'bending'` — «et resistance quoted at a single axial force is one point on
 * a curve» (§2). Rekkefølgen er den UI-en viser dem i.
 *
 * @param {object} state
 * @returns {Array<'bending'|'moment_curvature'|'nm_domain'>}
 */
export function allowedAnalyses(state = {}) {
  const all = ['bending', 'moment_curvature', 'nm_domain'];
  return axialForcesPresent(state) ? all.filter((a) => a !== 'bending') : all;
}

/** Tverrsnittets ytterkanter, sentrert om origo (plan §3.6: nullpunkt i (0,0)). */
export function sectionBounds(state = {}) {
  const b = sectionWidth(state);
  const h = sectionHeight(state);
  return { minY: -b / 2, maxY: b / 2, minZ: -h / 2, maxZ: h / 2 };
}

/** Brutto betongareal [mm²]. Stålarealet trekkes IKKE fra (plan §3.8). */
export function grossArea(state = {}) {
  const polygon = sectionPolygon(state);
  if (polygon) return polygonProps(polygon).area;
  return sectionWidth(state) * sectionHeight(state);
}

/**
 * Bøyeminimum etter EC2 9.2.1.1. Finnes IKKE i `structuralcodes` —
 * `ec2_2004.As_min` er rissviddeminimum etter 7.3.2 med en helt annen
 * signatur (plan §3.6). Derfor regnes det her.
 *
 * `d` er ESTIMATET `effectiveDepthGeometric`, ikke `effectiveDepth` (som er
 * vektet over alle lag). Med trykkarmeringen med i vektingen trekkes `d` ned,
 * og minimumet blir for LITE — altså på usikker side. Estimatet finnes for at
 * `A_s,min` skal kunne vises i skjemaet FØR første beregning; etter en kjøring
 * gjelder motorens tall.
 */
export function asMin(state = {}) {
  // Fritt tverrsnitt: `b_t` er ikke ett tall (se `engine.py`, `as_min`). Ikke tilgjengelig.
  if (isCustomSection(state)) return NaN;
  const b_t = sectionWidth(state);
  const d = effectiveDepthGeometric(
    state.layers || [],
    sectionHeight(state),
    activeComboTheta(state)
  );
  const fctm = concreteProps(state.concrete).fctm;
  const fyk = num((state.steel || {}).fyk);
  return Math.max((0.26 * fctm * b_t * d) / fyk, 0.0013 * b_t * d);
}

/** Maksimum armering, EC2 9.2.1.1(3): `A_s,max = 0,04·A_c`. */
export function asMax(state = {}) {
  return 0.04 * grossArea(state);
}

/**
 * Alle avledede tverrsnittsstørrelser, med SAMME feltnavn som
 * `result.section_props` (plan §5.2), slik at skjemaet kan vise dem FØR motoren
 * har svart.
 *
 * ⚠ `d_eff`, `As_tension` og `rho` herfra er ESTIMATER.
 * De bygger på den GEOMETRISKE strekksiden, fordi JS-siden ikke har noe
 * tøyningsplan. Motoren leser strekksiden av tøyningsplanet ved brudd, og der
 * nøytralaksen havner under begge armeringslagene står begge i strekk — A1 har
 * målt `d = 146,8 mm` i et tilfelle der den geometriske regelen sier 550.
 *
 * ETTER EN KJØRING SKAL UI OG RAPPORT BRUKE `result.section_props`, ALDRI
 * DISSE TALLENE. `d_eff_source` er satt nettopp for at ingen skal kunne blande
 * dem sammen ved et uhell. `Ag`, `As_total`, `b_t` og `As_max` er derimot ren
 * geometri og gjelder uansett.
 */
export function derived(state = {}) {
  const b = sectionWidth(state);
  const h = sectionHeight(state);
  const theta = activeComboTheta(state);
  const layers = state.layers || [];
  // `d_eff` = estimatet fra den geometriske strekksiden. `d_eff_all` = vektet
  // over alle lag, som er motorens `d_eff_all` og et eksakt geometrisk tall.
  const d = effectiveDepthGeometric(layers, h, theta);
  const asT = tensionArea(layers, h, theta);
  const custom = isCustomSection(state);
  return {
    Ag: custom ? grossArea(state) : b * h,
    As_total: totalArea(layers),
    As_tension: asT,
    // EC2 sin ρ_l: teller og nevner fra SAMME utvalg. Fritt tverrsnitt: `b_t` finnes
    // ikke, og da heller ikke ρ_l — samme svar som motoren.
    rho: custom ? NaN : asT / (b * d),
    b_t: custom ? NaN : b,
    d_eff: d,
    d_eff_all: effectiveDepth(layers, h, theta),
    As_min: asMin(state),
    As_max: asMax(state),
    theta,
    d_eff_source: 'geometric-estimate',
  };
}

/** Bygger ett meldingsobjekt. Egen funksjon bare for å slippe fem like literaler. */
function issue(code, severity, message, field) {
  return { code, severity, message, field };
}

/* ------------------------------------------------------------------ *
 * Bøylerader slik motoren ser dem (v6, gjennomgangsrunden)
 * ------------------------------------------------------------------ */

/**
 * `section.shear.stirrups` slik payloaden sender dem — ÉN kilde for `payload.js` og
 * for `validate()`, slik at skjemaet kontrollerer nøyaktig de radene og beina motoren
 * får.
 *
 * `kind`/`leg_y` bare utenfor det enkle oppsettet (v6 §2: gamle payloader er
 * bit-identiske). For et FRITT TVERRSNITT sendes `kind`, men ikke `leg_y`: beina
 * fordeles over det omskrevne rektangelets bredde, og i et T- eller hulsnitt er de
 * posisjonene meningsløse (MÅLT: T-snitt med 300 mm steg og 1200 mm flens fikk ytre
 * bein i ±559, og motoren meldte s_t-brudd i en flens uten bøyler). Uten `leg_y`
 * kontrollerer motoren ikke s_t, som for et fritt tverrsnitt før v6.
 */
export function stirrupPayloadRows(state = {}) {
  const shear = state.shear || {};
  const simple = isSimpleStirrupSetup(state);
  const custom = isCustomSection(state);
  const legs = simple || custom ? [] : stirrupLegPositions(state, barGeometry(state));
  return (shear.stirrups || []).map((st, i) => ({
    id: st.id,
    dia: num(st.dia),
    spacing: num(st.spacing),
    legs: num(st.legs),
    fywk: num(st.fywk),
    alpha: num(st.alpha),
    ...(simple ? {} : { kind: stirrupKind(st, i) }),
    ...(simple || custom ? {} : {
      leg_y: legs.filter((l) => l.row_index === i).map((l) => l.y).sort((a, b) => a - b),
    }),
  }));
}

/**
 * Hvilke rader motoren TELLER i `V_Rd,s` — samme regel som `engine._stirrup_rows`.
 *
 * - Brukbar: `Ø > 0`, `bein > 0`, `s > 0` og en positiv `f_ywk` (en rad uten `f_ywk`
 *   arver den første radens som har en).
 * - Telles: brukbar OG (`s ≤ s_l,max` ELLER ingen brukbar rad oppfyller `s_l,max`).
 * - `leg_y` med et annet antall enn `legs` brukes ikke (`leg_y: null`).
 *
 * @param {Array<{id:string, kind?:string, dia:number, spacing:number, legs:number,
 *   fywk:number, leg_y?:number[]}>} rows payloadens rader (`stirrupPayloadRows`)
 * @param {number} slMax s_l,max [mm]
 * @returns {Array<object>} radene med `kind`, `usable`, `sl_ok`, `counted`, `leg_y`
 */
export function stirrupRowsCounted(rows = [], slMax) {
  const ok = (v) => Number.isFinite(v) && v > 0;
  const fallback = rows.map((r) => r.fywk).find((f) => Number.isFinite(f));
  const out = rows.map((r, i) => {
    const fywk = Number.isFinite(r.fywk) ? r.fywk : fallback;
    const legs = Number(r.legs);
    const legY = Array.isArray(r.leg_y) && r.leg_y.length === Math.round(legs)
      ? r.leg_y.map(Number) : null;
    return {
      id: r.id,
      kind: (typeof r.kind === 'string' && r.kind) || (i === 0 ? 'outer' : 'inner'),
      spacing: r.spacing,
      usable: ok(r.dia) && ok(legs) && ok(r.spacing) && ok(fywk),
      sl_ok: ok(r.spacing) && r.spacing <= slMax,
      leg_y: legY,
    };
  });
  const anySlOk = out.some((r) => r.usable && r.sl_ok);
  out.forEach((r) => { r.counted = r.usable && (r.sl_ok || !anySlOk); });
  return out;
}

/**
 * Største tverravstand mellom nabobein i ÉN bøyleserie (EC2 9.2.2(8)) — samme regel
 * som `engine._stirrup_st_actual`, låst av `tests/fixtures/v6-st-cases.json` på begge
 * sider:
 *
 * 1. Bare de TETTESTE tellende radene (minst c/c; lik c/c slås sammen) står i hver
 *    serie. En rad med større c/c, eller som ikke telles, tetter ikke gapet.
 * 2. Spennet måles ALLTID mellom stegets sider — den ytre radens ytterste bein —
 *    også når den ytre raden ikke selv er i den tetteste serien.
 *
 * @returns {{st_actual:number|null, reason:string|null}} `reason` er motorens kode
 *   (`no_outer`, `outer_legs`, `no_counted`, `series_legs`) når tallet ikke kan måles
 */
export function stirrupStActual(rows = [], slMax) {
  const counted = stirrupRowsCounted(rows, slMax);
  const outer = counted.find((r) => r.kind === 'outer');
  if (!outer) return { st_actual: null, reason: 'no_outer' };
  if (!outer.leg_y || outer.leg_y.length < 2) return { st_actual: null, reason: 'outer_legs' };
  const c = counted.filter((r) => r.counted);
  if (!c.length) return { st_actual: null, reason: 'no_counted' };
  const sMin = Math.min(...c.map((r) => r.spacing));
  const series = c.filter((r) => r.spacing === sMin);
  if (series.some((r) => !r.leg_y)) return { st_actual: null, reason: 'series_legs' };
  const ys = [...new Set([Math.min(...outer.leg_y), Math.max(...outer.leg_y),
    ...series.flatMap((r) => r.leg_y)])].sort((a, b) => a - b);
  let gap = 0;
  for (let k = 0; k + 1 < ys.length; k++) gap = Math.max(gap, ys[k + 1] - ys[k]);
  return { st_actual: gap, reason: null };
}

/**
 * s_t for ÉN bøylerad (det enkle oppsettet), til resultatvisningen (sluttrunden, punkt 7).
 *
 * Motoren sender `stirrup_transverse_spacing_ok` bare når payloaden har beinposisjoner
 * (v6 §3.2), og en enkel rad har ingen — det er det som holder et gammelt svar
 * byte-likt. MÅLT før: eksempel 4 (b = 1000, to bein i ±459) viste «Overall assessment:
 * OK» med s_t = 918 mm mot s_t,max = 221 mm; bare en advarsel i skjemaet sa noe. Her
 * regnes den samme kontrollen i resultatlaget, med de samme beina som figuren tegner
 * (`stirrupLegPositions`) og den samme regelen som flerradstilfellet (`stirrupStActual`).
 * Motoren endres ikke.
 *
 * @param {object} state
 * @param {number} stMax  s_t,max fra motorens skjærsvar [mm]
 * @returns {{st_actual:number, st_max:number, ok:boolean}|null}  `null` utenfor en
 *   rektangulær bjelke med én enkel bøylerad, eller når et tall mangler
 */
export function singleRowStCheck(state, stMax) {
  const max = Number(stMax);
  if (!state || !(max > 0)) return null;
  if (state.sectionType === 'slab' || state.sectionType === 'custom') return null;
  const list = (state.shear || {}).stirrups || [];
  if (list.length !== 1 || !isSimpleStirrupSetup(state)) return null;
  const st = list[0] || {};
  const ys = stirrupLegPositions(state, barGeometry(state))
    .filter((l) => l.row_index === 0 && Number.isFinite(l.y))
    .map((l) => l.y)
    .sort((a, b) => a - b);
  if (ys.length < 2) return null;
  const row = {
    id: st.id, kind: 'outer', dia: num(st.dia), legs: ys.length,
    spacing: num(st.spacing), fywk: num(st.fywk), leg_y: ys,
  };
  // s_l,max spiller ingen rolle med én rad: den telles uansett (`stirrupRowsCounted`).
  const { st_actual: gap } = stirrupStActual([row], Infinity);
  if (gap === null) return null;
  return { st_actual: gap, st_max: max, ok: gap <= max + 1e-9 };
}

/**
 * To advarsler om bøylebeina (sluttrunden):
 *
 * - `stirrup_legs_too_close`: to bein (automatiske eller manuelle `leg_y`) står
 *   nærmere enn `legGap` = (Ø_a+Ø_b)/2 + minste fri avstand (EC2 8.2(2)). MÅLT før:
 *   169 av 3000 tilfeldige bjelker hadde to bein < 8 mm fra hverandre uten melding.
 *   Plasseringen unngår det nå når det går; gjør det ikke det, er det for mange bein
 *   for bredden, og det skal stå.
 * - `stirrup_leg_without_bar`: et bein i en indre bøyle eller binder uten et
 *   lengdejern innenfor (Ø_jern+Ø_bein)/2 + 5 mm. EC2 9.2.2(3): bøyler og bindere skal
 *   forankres rundt lengdejern — et bein i tom betong omfar ingenting. De ekstra beina
 *   i en ytre rad med flere enn to bein er ikke med: de har aldri vært snappet til jern
 *   (gamle tilstander), og meldingen ville vært ny for dem.
 *
 * ADVARSEL, ikke feil: V_Rd,s regnes fortsatt riktig av A_sw/s; det er detaljeringen
 * som er gal.
 */
function stirrupLegIssues(state) {
  const out = [];
  const rows = (state.shear || {}).stirrups || [];
  const g = barGeometry(state);
  const legs = stirrupLegPositions(state, g).filter((l) => Number.isFinite(l.y) && Number.isFinite(l.dia));
  const idx = (l) => l.row_index;
  const sorted = legs.slice().sort((a, b) => a.y - b.y);
  let worst = null;
  let failing = 0;
  for (let k = 0; k + 1 < sorted.length; k++) {
    const a = sorted[k];
    const c = sorted[k + 1];
    const need = legGap(a.dia, c.dia, state.spacing);
    const have = c.y - a.y;
    if (have < need - 1e-6) {
      failing += 1;
      if (!worst || need - have > worst.need - worst.have) worst = { a, c, need, have };
    }
  }
  if (worst) {
    const name = (l) => `bein i ${l.row_id} (Ø${l.dia}) i y = ${l.y.toFixed(1)}`;
    out.push(issue('stirrup_legs_too_close', 'warning',
      `Bøylebein for nære: ${name(worst.a)} og ${name(worst.c)} har senteravstand `
        + `${worst.have.toFixed(1)} mm, minst ${worst.need.toFixed(1)} mm `
        + '((Ø_a+Ø_b)/2 + fri avstand etter EC2 8.2(2)).'
        + (failing > 1 ? ` ${failing} nabopar er for nære.` : '')
        + ' Bruk færre bein eller bredere snitt.',
      `shear.stirrups.${idx(worst.c)}.legs`));
  }
  const opts = barPlacementOpts(state);
  const bars = (state.layers || []).flatMap((l) => barPositions(l, g, opts) || [])
    .filter((p) => Number.isFinite(p.y) && Number.isFinite(p.dia));
  if (bars.length) {
    const lonely = legs.filter((l) => l.kind !== 'outer'
      && !bars.some((p) => Math.abs(p.y - l.y) <= (p.dia + l.dia) / 2 + 5 + 1e-9));
    if (lonely.length) {
      const first = lonely[0];
      const st = rows[first.row_index] || {};
      out.push(issue('stirrup_leg_without_bar', 'warning',
        `Bøyle ${st.id || first.row_index + 1} (${first.kind}): beinet i y = ${first.y.toFixed(1)} mm `
          + `har ikke noe lengdejern innenfor (Ø_jern+Ø_bein)/2 + 5 mm`
          + (lonely.length > 1 ? ` (${lonely.length} bein uten jern)` : '')
          + '. EC2 9.2.2(3): bøyler og bindere skal omfare lengdejern — bruk færre bein eller flere jern.',
        `shear.stirrups.${first.row_index}.legs`));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Rader (v6 §1.1) — hjelpere til `validate()`
 * ------------------------------------------------------------------ */

/** Ligger `a` og `b` i samme rad? */
function sameRow(rows, a, b) {
  return rows.some((r) => r.layers.length > 1 && r.layers.includes(a) && r.layers.includes(b));
}

/** Største Ø i raden laget ligger i — den rå verdien, som `minClearBetween` alltid har fått. */
function rowMaxDiaOf(rows, layer) {
  const row = rows.find((r) => r.layers.includes(layer));
  if (!row || row.layers.length < 2) return layer.dia;
  return row.layers.reduce((m, l) => (num(l.dia) > num(m) ? l.dia : m), row.layers[0].dia);
}

/** Norsk tekst for en kuttet `row_with` (koden fra `rowLinkProblem`). */
function rowLinkMessage(code, layer, i, layers) {
  const id = layer.id || i + 1;
  const target = layer.row_with;
  const tail = ' Laget regnes som egen rad.';
  switch (code) {
    case 'row_with_dangling':
      return `Lag ${id}: «samme rad som ${target}» peker på et lag som ikke finnes.${tail}`;
    case 'row_with_other_edge':
      return `Lag ${id}: «samme rad som ${target}» peker på et lag på motsatt kant.${tail}`;
    case 'row_with_prestress':
      return `Lag ${id}: spennlag kan ikke dele rad med andre lag i denne versjonen.${tail}`;
    case 'row_with_mode_mismatch':
      return `Lag ${id}: et lag med antall jern og et lag med senteravstand kan ikke dele rad.${tail}`;
    default: {
      const self = target === layer.id || !layers.some((l) => l.id === target);
      return self
        ? `Lag ${id}: «samme rad som» peker på laget selv.${tail}`
        : `Lag ${id}: «samme rad som» går i ring (${target} → … → ${id}).${tail}`;
    }
  }
}

/**
 * Fri avstand mellom ALLE nabojern i hver rad, på tvers av grupper, mot
 * `minClearBetween(ØA, ØB)` — og at ytterjernene ligger innenfor bøylen
 * (v6 §1.1). Erstatter `layer_too_wide` for delte rader og c/c-grupper:
 * koordinatene er de samme `barPositions` gir payloaden og figuren, så
 * meldingen kan si NØYAKTIG hvilke to jern som er for nære og hvor mye som
 * mangler. Feil, ikke advarsel — samme alvor som `layer_too_wide`.
 */
function rowSpacingIssues(state, rows) {
  const out = [];
  const layers = state.layers || [];
  const geometry = barGeometry(state);
  const opts = barPlacementOpts(state);
  const coverSide = num(state.cover_side) || 0;
  const side = num(opts.stirrup_dia) || 0;
  for (const row of rows) {
    const bars = [];
    for (const l of row.layers) {
      for (const p of barPositions(l, geometry, opts) || []) bars.push({ ...p, layer: l });
    }
    bars.sort((a, b) => a.y - b.y);
    const label = (k) => `jern ${k + 1} (Ø${bars[k].dia}, lag ${bars[k].layer.id})`;
    let worst = null;
    let failing = 0;
    for (let k = 0; k + 1 < bars.length; k++) {
      const a = bars[k];
      const b = bars[k + 1];
      const free = (b.y - a.y) - (num(a.dia) + num(b.dia)) / 2;
      const need = minClearBetween(a.dia, b.dia, state.spacing);
      if (free < need - 1e-9) {
        failing += 1;
        if (!worst || need - free > worst.need - worst.free) worst = { k, free, need };
      }
    }
    if (worst) {
      const lead = layers.indexOf(bars[worst.k + 1].layer);
      out.push(issue(
        'row_bars_too_close',
        'error',
        `Rad ${row.id}: ${label(worst.k)} og ${label(worst.k + 1)} har fri avstand `
          + `${worst.free.toFixed(1)} mm, EC2 8.2(2) krever ${worst.need} mm — mangler `
          + `${(worst.need - worst.free).toFixed(1)} mm.`
          + (failing > 1 ? ` ${failing} nabopar i raden er for nære.` : ''),
        `layers.${lead}.count`
      ));
    }
    // Innenfor bøylen: målt mot bøylas innerside i radens høyde.
    const span = layerSpan(row.layers[0], geometry);
    if (!bars.length || (geometry.polygon && !span)) continue;
    const yc = span ? (span[0] + span[1]) / 2 : 0;
    const inner = (span ? (span[1] - span[0]) / 2 : num(geometry.b) / 2) - coverSide - side;
    const first = bars[0];
    const last = bars[bars.length - 1];
    const over = Math.max((yc - inner) - (first.y - num(first.dia) / 2), (last.y + num(last.dia) / 2) - (yc + inner));
    if (over > 1e-6) {
      const at = (first.y - num(first.dia) / 2) < yc - inner ? first : last;
      out.push(issue(
        'row_bars_outside_stirrup',
        'error',
        `Rad ${row.id}: ytterjernet Ø${at.dia} i lag ${at.layer.id} stikker ${over.toFixed(1)} mm `
          + 'utenfor bøylas innerside.',
        `layers.${layers.indexOf(at.layer)}.count`
      ));
    }
  }
  return out;
}

/**
 * Sant når kombinasjonen ikke påfører tverrsnittet noe som helst.
 *
 * NaN/tom teller som FRAVÆR av last — samme konvensjon som
 * `axialForcesPresent` over. Et halvskrevet felt er ikke en last, og den
 * motsatte lesningen ville fått advarselen til å blinke bort i det brukeren
 * sletter det siste sifferet.
 */
function comboIsUnloaded(c = {}) {
  return ['N_Ed', 'M_Ed', 'V_Ed'].every((key) => {
    const v = num(c[key]);
    return !Number.isFinite(v) || v === 0;
  });
}

/**
 * Validerer tilstanden. Rekkefølgen er geometri → lastvirkning →
 * materialfaktorer → lag → lag-mot-lag → skjær, slik at den første meldingen
 * brukeren ser er den mest grunnleggende.
 *
 * @param {object} state
 * @returns {Array<{code:string, severity:'error'|'warning', message:string, field:string}>}
 */
export function validate(state = {}) {
  const out = [];
  const b = sectionWidth(state);
  const h = sectionHeight(state);
  const layers = state.layers || [];
  const concrete = state.concrete || {};
  const steel = state.steel || {};

  // --- 4. Grunnleggende geometri ---
  // For et fritt tverrsnitt er `b`/`h` avledet av polygonet; et polygon uten høyde er
  // allerede en polygonfeil (4c), og to meldinger om samme feil hjelper ingen.
  if (!(h > 0) && !isCustomSection(state)) {
    out.push(issue('invalid_height', 'error', 'Høyden h må være større enn 0.', 'geometry.h'));
  }
  if (!(b > 0) && !isCustomSection(state)) {
    out.push(issue('invalid_width', 'error', 'Bredden b må være større enn 0.', 'geometry.b'));
  }
  if (layers.length === 0) {
    out.push(
      issue('no_reinforcement', 'error', 'Tverrsnittet må ha minst ett armeringslag.', 'layers')
    );
  }

  // --- 4c. Fritt tverrsnitt (sak #83) ---
  // Samme kontroller som motoren (`csc_polygon.validated_polygon`), slik at skjemaet sier
  // fra FØR «Beregn». Motoren kontrollerer uansett selv; dette er ikke sikringen, bare
  // tilbakemeldingen.
  const custom = isCustomSection(state);
  const polygon = sectionPolygon(state);
  let polygonOk = false;
  if (custom) {
    const problems = polygon ? polygonIssues(polygon) : polygonIssues(null);
    // `detail` bærer den konkrete teksten («Hole 3 …»): `describeWarning` viser
    // kodetabellens faste tekst for en kjent kode og kaster `message`.
    for (const p of problems) {
      out.push({ ...issue(p.code, 'error', p.message, 'geometry.outer'), detail: p.message });
    }
    polygonOk = problems.length === 0;
    // b_w MOT SNITTET (review av #83). Bredere enn det omskrevne rektangelet finnes ikke
    // — FEIL, og motoren avviser det likt (`invalid_bw`). Bredere enn den minste
    // kordsummen der skjæret virker er nesten alltid en feilinntasting (hele bredden i
    // stedet for stegene) — ADVARSEL med tallet, men ingen stille utfylling.
    const bwGiven = num((state.geometry || {}).bw);
    if (polygonOk && bwGiven > 0) {
      if (bwGiven > b * (1 + 1e-9)) {
        out.push({
          ...issue('bw_exceeds_section', 'error',
            `b_w = ${bwGiven} mm er bredere enn snittet (${b} mm).`, 'geometry.bw'),
          detail: `b_w = ${bwGiven} mm > bounding-box width ${b} mm`,
        });
      } else {
        const web = minShearChord(state);
        if (Number.isFinite(web) && bwGiven > web * (1 + 1e-6)) {
          const webTxt = Math.round(web * 10) / 10;
          out.push({
            ...issue('bw_exceeds_web', 'warning',
              `b_w = ${bwGiven} mm er større enn minste betongbredde ${webTxt} mm der skjæret virker.`,
              'geometry.bw'),
            detail: `b_w = ${bwGiven} mm; smallest sum of concrete chords between the tension `
              + `reinforcement and z = z_factor·d above it: ${webTxt} mm`,
          });
        }
      }
    }
    if (!(shearWidth(state) > 0)
      && (state.combos || []).some((c) => Number.isFinite(num(c.V_Ed)) && num(c.V_Ed) !== 0)) {
      out.push(
        issue(
          'bw_missing',
          'warning',
          'Skjær regnes ikke: et fritt tverrsnitt trenger stegbredden b_w oppgitt eksplisitt.',
          'geometry.bw'
        )
      );
    }
  }

  // --- 4b. Lastvirkning (runde 6 §2.1) ---
  // Standardtilstanden er `{N_Ed: 0, M_Ed: 0, V_Ed: 0}` (`store.js`), og med
  // `M_Ed = 0` blir η = 0 og hele svaret tomt. Det er den ENESTE seksjonen
  // uten en brukbar standardverdi, så en førstegangsbruker får et resultat som
  // ser vellykket ut og ikke inneholder noe. Advarselen står her, sammen med
  // geometri og armering, fordi lastvirkning er en av de tre tingene et snitt
  // ikke kan være uten — materialfaktorene under er parametere.
  //
  // ADVARSEL, IKKE FEIL, med vilje: `main.js` stopper kjøringen på
  // `severity: 'error'`, og `M_Rd` alene er et fullt gyldig spørsmål å stille.
  // En tom kombinasjonsliste faller i samme gren — ingen rader er like lite
  // last som bare nullrader.
  if ((state.combos || []).every(comboIsUnloaded)) {
    out.push(
      issue(
        'no_load',
        'warning',
        'Ingen lastvirkning er lagt inn: alle lastkombinasjoner har '
          + 'N_Ed = M_Ed = V_Ed = 0. Beregningen kjører, men utnyttelsen blir 0 og '
          + 'resultatet står tomt.',
        'combos'
      )
    );
  }

  // --- 3. Materialfaktorer ---
  // `alpha_cc` og `gamma_c` er `self._x or default` i pakken, så 0 blir stille
  // 1,0 / 1,5 i stedet for en feil. Derfor er dette en ERROR, ikke en advarsel.
  if (!(num(concrete.alpha_cc) > 0)) {
    out.push(
      issue('invalid_alpha_cc', 'error', 'α_cc må være større enn 0.', 'concrete.alpha_cc')
    );
  }
  if (!(num(concrete.gamma_c) > 0)) {
    out.push(issue('invalid_gamma_c', 'error', 'γ_c må være større enn 0.', 'concrete.gamma_c'));
  }
  if (!(num(steel.gamma_s) > 0)) {
    out.push(issue('invalid_gamma_s', 'error', 'γ_s må være større enn 0.', 'steel.gamma_s'));
  }
  if (!(num(steel.k) >= 1)) {
    out.push(
      issue('invalid_k', 'error', 'k = f_tk/f_yk må være minst 1,0.', 'steel.k')
    );
  }

  // --- 1b. Rader (v6 §1.1) ---
  // Pekere som ikke kan følges er kuttet i modellen (laget er egen rad); her sies
  // det fra, med koden fra `rowLinkProblem`.
  const { rows, problems: rowProblems } = resolveRows(layers);
  layers.forEach((layer, i) => {
    const code = rowProblems.get(layer);
    if (code) out.push(issue(code, 'error', rowLinkMessage(code, layer, i, layers), `layers.${i}.row_with`));
  });
  // Lag som plasseres av raden (delt rad eller egen c/c) i et bjelkesnitt.
  const placedByRow = new Set();
  if (state.sectionType !== 'slab') {
    for (const row of rows) {
      const shared = row.layers.length > 1;
      if (row.layers.some((l) => l.mode === 'spacing')) continue;
      if (shared || row.layers.some((l) => num(l.spacing) > 0)) row.layers.forEach((l) => placedByRow.add(l));
    }
  }

  // --- 1 og 2. Per lag ---
  layers.forEach((layer, i) => {
    const dia = num(layer.dia);
    const dc = num(layer.dc);
    if (!(dc + dia / 2 < h)) {
      out.push(
        issue(
          'bar_outside_section',
          'error',
          `Lag ${layer.id || i + 1}: jernet ligger utenfor tverrsnittet (dc + Ø/2 = ` +
            `${dc + dia / 2} mm ≥ h = ${h} mm).`,
          `layers.${i}.dc`
        )
      );
    }
    // FRITT TVERRSNITT: bredden laget har å fordele seg over er BETONGEN i lagets høyde
    // (`layerSpan`, samme funksjon som plasserer jernene), ikke det omskrevne rektangelet.
    let available = b;
    if (custom && polygonOk && layer.mode !== 'spacing') {
      const span = layerSpan(layer, barGeometry(state));
      if (!span) {
        const z = layerCentroidZ(layer, h);
        const parts = Number.isFinite(z) ? chordIntervals(polygon, z).length : 0;
        out.push(
          issue(
            'layer_span_ambiguous',
            'error',
            `Lag ${layer.id || i + 1}: laget ligger i en høyde der betongen er delt i ${parts} `
              + 'partier (gjennom hull eller mellom steg). Flytt laget, eller del det i ett lag '
              + 'per parti.',
            `layers.${i}.dc`
          )
        );
        return;
      }
      available = span[1] - span[0];
      const outside = barPositions(layer, barGeometry(state), barPlacementOpts(state))
        .some((p) => !circleInConcrete(polygon, p.y, p.z, p.dia / 2));
      if (outside) {
        out.push(
          issue(
            'bar_outside_concrete',
            'error',
            `Lag ${layer.id || i + 1}: minst ett jern ligger utenfor betongen — i et hull `
              + 'eller utenfor randen.',
            `layers.${i}.dc`
          )
        );
      }
    }
    // Delte rader og c/c-grupper kontrolleres jern for jern under (`rowSpacingIssues`,
    // v6 §1.1) — `layer_too_wide` antar jevn fordeling av ETT lag over hele bredden,
    // og det er ikke lenger sant for dem.
    if (state.sectionType !== 'slab' && layer.mode !== 'spacing' && !placedByRow.has(layer)) {
      const n = layerBarCount(layer);
      // EC2 8.2(2), ikke lenger bare et gulv på 20 mm — k1/k2/d_g er
      // brukerstyrte NA-parametere (§2 i endringsrunde 2).
      const clear = minClearDistance(dia, state.spacing);
      const needed =
        2 * (num(state.cover_side) + stirrupSideDia(state)) + n * dia + (n - 1) * clear;
      if (available < needed) {
        out.push(
          issue(
            'layer_too_wide',
            'error',
            `Lag ${layer.id || i + 1}: ${n}Ø${dia} får ikke plass i bredden. ` +
              `Trenger ${Math.round(needed)} mm, har ${custom ? Math.round(available * 10) / 10 : b} mm.`,
            `layers.${i}.count`
          )
        );
      }
    }
  });

  // --- 1c. Platelag (per meter) i en bjelke (sluttrunden, punkt 1) ---
  // Et `Ø c/c s`-lag gir A_s = 1000/s·A_jern uansett bredde. Det er platemodellen, og
  // i en bjelke betyr det at arealet ikke har noe med bjelkens bredde å gjøre — MÅLT:
  // Ø12 c200 i en 400 mm bjelke ga 565 mm², jern tegnet utenfor betongen og alle
  // kontroller grønne. Slike lag kan ikke lenger lages i en bjelke (korthånden og
  // editoren gjør c/c uten antall om til n jern), men en lagret fil kan ha dem, og
  // de regnes som før (bit-identisk). Her sies det fra, med tallene.
  if (state.sectionType !== 'slab') {
    layers.forEach((layer, i) => {
      if (layer.mode !== 'spacing') return;
      const conv = b > 0 ? spacingLayerToBars(layer, barGeometry(state), state) : null;
      out.push(issue('spacing_layer_in_beam', 'warning',
        `Lag ${layer.id || i + 1}: Ø${layer.dia} c/c ${layer.spacing} regnes per meter bredde: `
          + `${layerArea(layer).toFixed(0)} mm²/m, men bjelken er ${Math.round(b)} mm bred — gjør om til `
          + `${conv ? `${conv.count} jern` : 'et antall jern'}.`,
        `layers.${i}.spacing`));
    });
  }

  // --- 5a. Fri avstand i raden, jern for jern (v6 §1.1) ---
  out.push(...rowSpacingIssues(state, rows.filter((r) => r.layers.some((l) => placedByRow.has(l)))));

  // --- 5. Overlappende lag ---
  // Arealene integreres uavhengig, så ULS-momentet blir riktig — men inndataen
  // er nesten alltid feil. Derfor advarsel, ikke feil.
  for (let i = 0; i < layers.length; i++) {
    for (let j = i + 1; j < layers.length; j++) {
      const a = layers[i];
      const c = layers[j];
      // To lag i SAMME rad ligger side om side med vilje; om jernene deres
      // kolliderer, er det `rowSpacingIssues` som måler det, jern for jern.
      if (sameRow(rows, a, c)) continue;
      const gap = Math.abs(layerCentroidZ(a, h) - layerCentroidZ(c, h));
      if (gap < (num(a.dia) + num(c.dia)) / 2) {
        out.push(
          issue(
            'layers_overlap',
            'warning',
            `Lag ${a.id || i + 1} og ${c.id || j + 1} overlapper hverandre. ` +
              'Arealene regnes hver for seg, så kontroller inndataen.',
            `layers.${j}.dc`
          )
        );
      }
    }
  }

  // --- 6. Fri avstand mellom lag på samme kant, EC2 8.2(2) ---
  // Sortert etter dc (`layersOnEdge`), IKKE arrayrekkefølge — to lag på samme
  // kant kan være tegnet i vilkårlig rekkefølge i `state.layers`. Advarsel,
  // ikke feil: beregningen er gyldig (arealene integreres uavhengig), det er
  // et utførbarhetsproblem, og brukeren kan ha overstyrt `dc` bevisst.
  for (const edge of ['bottom', 'top']) {
    const onEdge = layersOnEdge(layers, edge);
    for (let i = 0; i < onEdge.length - 1; i++) {
      const a = onEdge[i];
      const b = onEdge[i + 1];
      // Lagene i SAMME rad ligger side om side, ikke over hverandre (v6 §1.1).
      if (sameRow(rows, a, b)) continue;
      const free = Math.abs(num(b.dc) - num(a.dc)) - (num(a.dia) + num(b.dia)) / 2;
      // Radens STØRSTE Ø styrer den frie avstanden til naboraden (v6 §1.1). For
      // et lag alene er det laget selv, og tallet er det gamle.
      const minClear = minClearBetween(rowMaxDiaOf(rows, a), rowMaxDiaOf(rows, b), state.spacing);
      if (free < minClear) {
        out.push(
          issue(
            'insufficient_layer_spacing',
            'warning',
            `Lag ${a.id ?? layers.indexOf(a) + 1} og ${b.id ?? layers.indexOf(b) + 1}: ` +
              `fri avstand ${free.toFixed(1)} mm er mindre enn kravet ${minClear} mm ` +
              'etter EC2 8.2(2).',
            `layers.${layers.indexOf(b)}.dc`
          )
        );
      }
    }
  }

  // --- 7. Skjær, EC2 6.2.3(2) og 9.2.2 (endringsrunde 4 §4.4) ---
  const shear = state.shear || {};
  const stirrups = shear.stirrups || [];
  const strutAngle = num(shear.strut_angle_deg);
  // Gjelder ALLTID, uansett om bøyler finnes: trykkstavvinkelen inngår også i
  // V_Rd,max (steg-knusing), som er relevant selv for et snitt uten bøyler
  // dersom brukeren senere legger dem til. Standardverdien 45° er gyldig, så
  // dette gir ingen falsk feil på en fersk plate.
  if (!(strutAngle >= 21.8 && strutAngle <= 45)) {
    out.push(
      issue(
        'invalid_strut_angle',
        'error',
        `Trykkstavvinkelen må ligge mellom 21,8° og 45° (EC2 6.2.3(2)). Har ${shear.strut_angle_deg}°.`,
        'shear.strut_angle_deg'
      )
    );
  }

  if (stirrups.length > 0) {
    // `d` til sl_max/st_max: samme geometriske ESTIMAT resten av skjemaet
    // viser FØR første beregning (se `derived()`) — motorens egen skjær-`d`
    // (endringsrunde 4 §4.1b) er per KOMBINASJON og finnes ikke før en kjøring.
    const d = derived(state).d_eff;
    const slMax = 0.75 * d;
    const stMax = Math.min(0.75 * d, 600);
    // `shearWidth` og ikke `sectionWidth`: for et fritt tverrsnitt er `b_w` stegbredden,
    // oppgitt eksplisitt. Mangler den (`NaN`), faller kontrollene under bort av seg selv
    // (`NaN < x` er usant) — og `bw_missing` over har allerede sagt hvorfor.
    const bw = shearWidth(state);
    // `d` er NaN når ingen armering står på strekksiden — f.eks. et
    // støttemoment på en bjelke med bare underkantjern. Da FINNES det ingen
    // s_l,max, og et tall regnet fra trykkarmeringen ville vært oppdiktet.
    //
    // MÅLT før reservegrenen i `tensionLayers` ble fjernet: nøyaktig det
    // snittet ga `s_l,max = 42,8 mm` og en HARD FEIL som blokkerte kjøringen.
    // Motoren svarer `evaluated: false` for den samme lasten og lar snittet
    // regnes. En kalkulator som nekter å regne på grunn av et tall den selv
    // har funnet på, er verre enn en som lar være å svare på ett punkt.
    const hasTensionDepth = Number.isFinite(d) && d > 0;

    // FLERE BØYLERADER (v6 §1.2). Sperrene `stirrup_multiple_rows_unsupported` og
    // `stirrup_mixed_fywk` er borte: motoren summerer V_Rd,s rad for rad med
    // radens egen f_ywd, og figuren, `dc` og bøylebeina leser nå alle radene.
    // Det enkle oppsettet fra før v6 (én ytre rad uten manuelle bein) går de
    // gamle kontrollene under, uendret.
    const simple = isSimpleStirrupSetup(state);
    const outerCount = stirrups.filter((st, i) => stirrupKind(st, i) === 'outer').length;
    if (outerCount === 0) {
      out.push(issue('stirrup_no_outer', 'error',
        'Ingen bøylerad er en ytre bøyle. Nøyaktig én rad må være «outer» — den lukkede '
          + 'bøylen langs omkretsen som jernene ligger an mot.', 'shear.stirrups'));
    } else if (outerCount > 1) {
      out.push(issue('stirrup_multiple_outer', 'error',
        `${outerCount} bøylerader er satt som ytre bøyle. Bare én rad kan ligge langs omkretsen.`,
        'shear.stirrups'));
    }
    const frameIdx = Math.max(0, outerStirrupIndex(state));
    const frameDia = num((stirrups[frameIdx] || {}).dia) || 0;
    const legEdge = b / 2 - (num(state.cover_side) || 0) - frameDia / 2;
    stirrups.forEach((st, i) => {
      const id = st.id || i + 1;
      if ('kind' in st && st.kind !== undefined && st.kind !== null && !STIRRUP_KINDS.includes(st.kind)) {
        out.push(issue('stirrup_kind_invalid', 'error',
          `Bøyle ${id}: ukjent type «${st.kind}». Lovlige typer er outer, inner og link.`,
          `shear.stirrups.${i}.kind`));
      }
      if (!simple) {
        const kind = stirrupKind(st, i);
        const legs = num(st.legs);
        const ok = Number.isInteger(legs) && (kind === 'outer' ? legs >= 2
          : kind === 'inner' ? legs >= 2 && legs % 2 === 0 : legs >= 1);
        if (!ok) {
          const rule = kind === 'outer' ? 'minst 2' : kind === 'inner' ? 'et partall, minst 2' : 'minst 1';
          out.push(issue('stirrup_legs_invalid', 'error',
            `Bøyle ${id} (${kind}): antall bein må være ${rule}. Har ${st.legs}.`,
            `shear.stirrups.${i}.legs`));
        }
      }
      if (Array.isArray(st.leg_y)) {
        const ys = st.leg_y.map((v) => num(v));
        const wrongCount = ys.length !== num(st.legs);
        const bad = ys.some((y) => !Number.isFinite(y) || Math.abs(y) > legEdge + 1e-6);
        if (wrongCount || bad) {
          out.push(issue('stirrup_leg_y_invalid', 'error',
            wrongCount
              ? `Bøyle ${id}: ${ys.length} beinposisjoner oppgitt, men raden har ${st.legs} bein.`
              : `Bøyle ${id}: en beinposisjon er ikke et tall eller ligger utenfor den ytre bøylen `
                + `(±${legEdge.toFixed(1)} mm).`,
            `shear.stirrups.${i}.leg_y`));
        }
      }
    });

    // s_l,max MED FLERE RADER (v6 §3.2) — samme regel som motorens `_stirrup_rows`:
    // en rad «kan telle» når s > 0 og f_ywk er satt, og den oppfyller kravet når
    // 0 < s ≤ 0,75·d (α = 90° er det eneste som slippes gjennom, se
    // `stirrup_alpha_unsupported`, så 1 + cot α = 1). Oppfyller minst én rad kravet,
    // holder motoren de andre utenfor V_Rd,s og regner videre — da er det en
    // ADVARSEL her, ikke en sperre. Oppfyller ingen rad det, telles alle og
    // kontrollen feiler: da er det den samme blokkerende feilen som for én rad.
    // `d` er skjemaets estimat over (motorens skjær-`d` finnes først etter en kjøring);
    // for et feltmoment er det samme arealvektede dybde av strekklagene.
    const multiRow = stirrups.length > 1;
    // Radene slik motoren får dem, og hvilke den TELLER (`stirrupRowsCounted`, samme
    // regel som `engine._stirrup_rows`) — s_l,max, s_t og ρ_w,min under leser alle
    // dette ene settet, slik at skjema og motor ikke kan være uenige om hvilke rader
    // som er skjærarmering.
    const payloadRows = stirrupPayloadRows(state);
    const countedRows = stirrupRowsCounted(payloadRows, hasTensionDepth ? slMax : Infinity);
    const anyRowQualifies = multiRow && countedRows.some((r) => r.usable && r.sl_ok);

    stirrups.forEach((st, i) => {
      // FØRST: en senteravstand som ikke er positiv er ikke et skjevt tall, det
      // er ingen bøylerad. Motoren hopper over raden (`engine.py`, bøyleløkka),
      // og uten denne feilen ville brukeren sett en tegning med bøyler i, en
      // `A_sw/s` som ikke var et tall, og et svar som var regnet HELT UTEN
      // skjærarmering — tre beskrivelser av tre ulike snitt, alle grønne.
      //
      // `error` og ikke `warning`: alle tallene som følger av senteravstanden —
      // V_Rd,s, A_sw/s, minstekravet — er meningsløse til den er rettet.
      if (!(num(st.spacing) > 0)) {
        out.push(
          issue(
            'stirrup_spacing_not_positive',
            'error',
            `Bøyle ${st.id || i + 1}: senteravstanden må være større enn null. `
              + `Har s = ${st.spacing}.`,
            `shear.stirrups.${i}.spacing`
          )
        );
      }
      if (hasTensionDepth && num(st.spacing) > slMax && anyRowQualifies) {
        out.push(issue('stirrup_row_spacing_ignored', 'warning',
          `Bøyle ${st.id || i + 1}: senteravstand ${st.spacing} mm overskrider `
            + `s_l,max = 0,75·d = ${slMax.toFixed(1)} mm (EC2 9.2.2(6)). Raden regnes IKKE med i `
            + 'V_Rd,s — en trykkdiagonal kan passere mellom bøylene; de andre radene bærer.',
          `shear.stirrups.${i}.spacing`));
      } else if (hasTensionDepth && num(st.spacing) > slMax) {
        out.push(
          issue(
            'stirrup_spacing_exceeds_max',
            'error',
            `Bøyle ${st.id || i + 1}: senteravstand ${st.spacing} mm overskrider ` +
              `s_l,max = 0,75·d = ${slMax.toFixed(1)} mm (EC2 9.2.2(6)).`,
            `shear.stirrups.${i}.spacing`
          )
        );
      }
      if (num(st.alpha) !== 90) {
        out.push(
          issue(
            'stirrup_alpha_unsupported',
            'error',
            `Bøyle ${st.id || i + 1}: kun α = 90° støttes i v1. Har α = ${st.alpha}°.`,
            `shear.stirrups.${i}.alpha`
          )
        );
      }
      // f_ywk UTENFOR 400–600 MPa (EC2 3.2.2(3)): reglene i EC2 gjelder armering med
      // f_yk i dette området.
      // - Over 600: FEIL (sluttrunden). Det er den usikre retningen — V_Rd,s vokser
      //   lineært med f_ywd. MÅLT før: f_ywk = 5000 ga V_Rd,s = 3869 kN med en advarsel.
      // - Under 400: ADVARSEL som før — motoren regner med tallet, og det er på sikker side.
      const fywk = num(st.fywk);
      if (Number.isFinite(fywk) && fywk > 600) {
        out.push(issue('stirrup_fywk_too_high', 'error',
          `Bøyle ${st.id || i + 1}: f_ywk = ${st.fywk} MPa er over 600 MPa, øvre grense for `
            + 'armering EC2 3.2.2(3) gjelder for. V_Rd,s ville vært regnet på usikker side.',
          `shear.stirrups.${i}.fywk`));
      } else if (Number.isFinite(fywk) && fywk < 400) {
        out.push(issue('stirrup_fywk_out_of_range', 'warning',
          `Bøyle ${st.id || i + 1}: f_ywk = ${st.fywk} MPa ligger utenfor 400–600 MPa, `
            + 'området EC2 3.2.2(3) gjelder for.',
          `shear.stirrups.${i}.fywk`));
      }
      // Benavstand i det ENKLE oppsettet og det frie tverrsnittet (der beina ikke har
      // noen plassering å lese — `b_w` er stegbredden). Flere rader: se under.
      //
      // `>= 2`, ikke `> 2` (gjennomgangsrunden): med to ben ER avstanden mellom de to
      // ytre benene tverravstanden, og den gjelder like mye (EC2 9.2.2(8)). MÅLT før:
      // eksempel 4, b = 1000 med to ben i ±459, ga s_t = 918 mm mot s_t,max = 221 mm
      // uten et ord. ADVARSEL, som før — motorens svar er uendret for én rad.
      if ((simple || custom) && hasTensionDepth && num(st.legs) >= 2) {
        const legPitch =
          (bw - 2 * (num(state.cover_side) + num(st.dia) / 2)) / (num(st.legs) - 1);
        if (legPitch > stMax) {
          out.push(
            issue(
              'stirrup_legs_spacing_exceeds_max',
              'warning',
              `Bøyle ${st.id || i + 1}: benavstand ${legPitch.toFixed(1)} mm overskrider ` +
                `s_t,max = min(0,75·d, 600) = ${stMax.toFixed(1)} mm (EC2 9.2.2(8)).`,
              `shear.stirrups.${i}.legs`
            )
          );
        }
      }
    });

    // MINIMUMSKRAVET GJELDER BARE NÅR BØYLER FINNES (EC2 6.2.1(4) og 9.3.2) —
    // uten dette unntaket ville standardplata (b_w = 1000, ingen bøyler)
    // fått en HARD feil på hver eneste kjøring, og det samme ville hver
    // bjelke gjort før brukeren rakk å legge inn bøyler.
    // s_t FRA BEINA (v6 §1.2, EC2 9.2.2(8)): største avstand mellom nabobein,
    // samlet over alle rader, fra `stirrupLegPositions` — samme bein som figuren
    // tegner og payloaden sender som `leg_y`.
    // Samme regel som motoren (`stirrupStActual`): den tetteste serien av tellende
    // rader, målt mellom stegets sider. MÅLT før: skjemaet slo sammen ALLE beina, også
    // fra rader med større c/c eller som var holdt utenfor V_Rd,s, og sa ingenting der
    // motoren meldte brudd.
    if (!simple && !custom && hasTensionDepth) {
      const { st_actual: gap } = stirrupStActual(payloadRows, slMax);
      if (gap !== null && gap > stMax) {
        out.push(issue('stirrup_legs_spacing_exceeds_max', 'warning',
          `Største avstand mellom nabobein i én bøyleserie (de tetteste radene som telles, `
            + `målt mellom stegets sider) er ${gap.toFixed(1)} mm og `
            + `overskrider s_t,max = min(0,75·d, 600) = ${stMax.toFixed(1)} mm (EC2 9.2.2(8)).`,
          'shear.stirrups'));
      }
    }

    // BEINA MOT HVERANDRE OG MOT JERNENE (sluttrunden). Samme bein som figuren tegner
    // og payloaden sender (`stirrupLegPositions`). Ikke for et fritt tverrsnitt: der
    // fordeles beina over det omskrevne rektangelet og har ingen fysisk plassering.
    if (!custom && b > 0) out.push(...stirrupLegIssues(state));

    const fywks = stirrups.map((st) => num(st.fywk));
    const mixedFywk = new Set(fywks).size > 1;
    // FLERE RADER: minstekravet over de TELLENDE radene, kraftekvivalent — samme sett
    // og samme form som motoren. MÅLT før (eks. 1 med ytre Ø8 c200 + indre Ø10 c300):
    // skjemaet talte med den indre raden som motoren holder utenfor (c300 > s_l,max) og
    // sa «OK», motoren sa `asw_min_not_met`.
    if (multiRow) {
      const spacingBrokenMulti = stirrups.some((st) => !(num(st.spacing) > 0));
      const fallback = fywks.find((f) => Number.isFinite(f));
      const force = stirrups.reduce((sum, st, i) => (countedRows[i] && countedRows[i].counted
        ? sum + aswPerSpacing(st) * (Number.isFinite(num(st.fywk)) ? num(st.fywk) : fallback)
        : sum), 0);
      const need = 0.08 * Math.sqrt(num((state.concrete || {}).fck)) * bw;
      if (!spacingBrokenMulti && force < need) {
        out.push(issue('asw_below_minimum', 'error',
          `Σ A_sw/s · f_ywk = ${force.toFixed(1)} N/mm (bare radene som telles i V_Rd,s) er `
            + `mindre enn minstekravet 0,08·√f_ck·b_w = ${need.toFixed(1)} N/mm etter EC2 9.2.2(5).`,
          'shear.stirrups'));
      }
    }
    const rhoWMin = (0.08 * Math.sqrt(num((state.concrete || {}).fck))) / num(stirrups[0].fywk);
    const aswSMin = rhoWMin * bw;
    const aswS = totalAswPerSpacing(stirrups);
    // Hopp over minstekravet når en rad allerede er avvist over: da er `aswS`
    // regnet uten den raden, og en «A_sw/s = 0 er under minstekravet» ved siden
    // av «senteravstanden må være større enn null» er den samme feilen sagt to
    // ganger, hvorav den ene peker på feil årsak.
    const spacingBroken = stirrups.some((st) => !(num(st.spacing) > 0));
    // BLANDET f_ywk (v6 §3.2): minstekravet kontrolleres KRAFTEKVIVALENT,
    // Σ A_sw,i/s_i · f_ywk,i ≥ 0,08·√f_ck·b_w — samme regel som motoren. Med én
    // f_ywk er det nøyaktig den gamle sammenlikningen, som står urørt under.
    if (multiRow) {
      // Kontrollert over, over de tellende radene.
    } else if (mixedFywk) {
      const force = stirrups.reduce((sum, st) => sum + aswPerSpacing(st) * num(st.fywk), 0);
      const need = 0.08 * Math.sqrt(num((state.concrete || {}).fck)) * bw;
      if (!spacingBroken && force < need) {
        out.push(issue('asw_below_minimum', 'error',
          `Σ A_sw/s · f_ywk = ${force.toFixed(1)} N/mm er mindre enn minstekravet `
            + `0,08·√f_ck·b_w = ${need.toFixed(1)} N/mm etter EC2 9.2.2(5) (bøyleradene har ulik f_ywk).`,
          'shear.stirrups'));
      }
    } else if (!spacingBroken && aswS < aswSMin) {
      out.push(
        issue(
          'asw_below_minimum',
          'error',
          `A_sw/s = ${aswS.toFixed(4)} mm²/mm er mindre enn minstekravet ` +
            `${aswSMin.toFixed(4)} mm²/mm etter EC2 9.2.2(5).`,
          'shear.stirrups'
        )
      );
    }
  }

  // --- 4e. Forspenning (sak #84, review B3/F6) ---
  // f_ck(t₀) og alderen ved overføring er PÅKREVD når et lag er forspent. Et tomt felt
  // ble før stille f_ck (f_ctm(t₀) 3,80 i stedet for 2,72) og 28 døgn fra krypboksen
  // (11 % for lite tap). Tomt er nå en feil, ikke en standard.
  if (layers.some((l) => l && l.prestress && typeof l.prestress === 'object')) {
    const ps = state.prestress || {};
    if (!(num(ps.fck_t0) > 0)) {
      out.push(issue('prestress_fck_t0_missing', 'error',
        'f_ck(t₀) ved overføring må oppgis for et forspent snitt.', 'prestress.fck_t0'));
    }
    if (!(num(ps.t0_transfer) > 0)) {
      out.push(issue('prestress_t0_missing', 'error',
        'Betongens alder ved overføring t₀ (døgn) må oppgis for et forspent snitt.',
        'prestress.t0_transfer'));
    }
  }

  return out;
}

/** Sant når ingen melding har `severity: 'error'`. */
export function isValid(state) {
  return !validate(state).some((m) => m.severity === 'error');
}

/** Gjenbrukt av `payload.js` og UI-en — armering per lag, ferdig avledet. */
export function layerSummary(state = {}) {
  const h = sectionHeight(state);
  const theta = activeComboTheta(state);
  return (state.layers || []).map((layer) => ({
    id: layer.id,
    area: layerArea(layer),
    z: layerCentroidZ(layer, h),
    // Lagets EGEN dybde, ikke snittets `d_eff`. `layerDepth` direkte, slik at
    // dette tallet ikke påvirkes av strekk/trykk-utvelgelsen i `effectiveDepth`
    // — også et trykkarmeringslag skal vise sin faktiske avstand fra trykkanten.
    d: layerDepth(layer, h, theta),
    count: layerBarCount(layer),
  }));
}
