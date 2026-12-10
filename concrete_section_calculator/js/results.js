/**
 * results.js — resultatformatering og engelske statustekster.
 *
 * HVORFOR DENNE FILA FINNES
 * Motoren snakker maskin: koder, SI-enheter, `null` der et tall ikke finnes,
 * og engelsk pakketekst i `detail`. UI-et og rapporten er nå ALLE engelske
 * (endringsrunde 2, §1), og kN/kNm. Oversettelsen må skje ETT sted, ellers får
 * statuspillen og rapporten hver sin formulering av samme forhold — og da er
 * det ikke lenger mulig å se om de er uenige om ORDET eller om TALLET.
 *
 * TRE INVARIANTER SOM BESKYTTES HER
 *
 * 1. `detail` VISES ALDRI SOM HOVEDMELDING. `structuralcodes` sine advarsler er
 *    exceptions med engelsk pakketekst (plan §3.5), og de er skrevet for den
 *    som leser pakkens kildekode — ikke for en prosjekterende. Derfor er
 *    `CODE_MESSAGES` under den eneste kilden til hovedmeldingen, og en UKJENT
 *    kode gir en plassholder MED koden i, ikke pakkens egen `message`. Faller
 *    det tilbake til pakketeksten «ved et uhell», oppdages det aldri — det ser
 *    bare ut som en detaljert melding.
 *
 * 2. UTNYTTELSESTERSKLENE STÅR BARE HER (plan §7). Statuspillen i UI-et og
 *    resultatboksen i rapporten leser samme `UTILISATION_THRESHOLDS` og samme
 *    `utilisationStatus()`. Skrev rapporten sin egen `> 1.0 ? rød : grønn`,
 *    ville en senere justering av «nær grensa»-terskelen truffet ett av de to
 *    stedene, og skjermen og papiret ville sagt ulike ting om samme tall.
 *
 * 3. ALLE NUMERISKE FELT KAN VÆRE `null` (plan §5.4). `x` og `x_over_d` er
 *    `null` ved nær rent trykk, og `_num()` i `engine.py` gjør hvilket som
 *    helst ikke-endelig tall til `null` framfor å sende `Infinity`/`NaN` som
 *    `JSON.parse` uansett ville kastet på. Formatererne under returnerer
 *    tankestrek for det, aldri «NaN» og aldri «0».
 *
 * HOVEDTALLET OG SEKUNDÆRTALLET
 * `utilisation` i resultatet er ALLTID den vertikale, `M_Ed / M_Rd(N_Ed)`, og
 * er identisk i alle tre analysene (plan §5.2). Den radielle λ fra
 * `charts.js` er et SEKUNDÆRT lastveitall. De to merkes forskjellig her —
 * `HEADLINE_UTILISATION_LABEL` mot `RADIAL_UTILISATION_LABEL` — nettopp fordi
 * de ikke er utbyttbare, og fordi samme snitt og last ikke skal kunne vise to
 * ulike η i to faner.
 *
 * LASTKOMBINASJONER (endringsrunde 2, §4.3)
 * Hver analyseblokk bærer nå `combinations` (alle kombinasjonene som ble
 * regnet) og `governing` (id-en til den som styrer toppnivåfeltene, eller
 * `null` hvis ingen var innenfor [N_min, N_max]). `governingCombo()` og
 * `comboLabel()` slår opp DEN kombinasjonen, slik at rapporten kan si
 * uttrykkelig hvilken av flere lastkombinasjoner et tall gjelder — i stedet
 * for å late som om det bare fantes én.
 *
 * DOM-fri og ren (plan §2.3 punkt 2).
 */

import { CONCRETE_LAWS, STEEL_LAWS } from './materials.js';

/* ================================================================== *
 * Tall
 * ================================================================== */

/** Tankestreken som står der et tall ikke finnes. Én kilde, så tester kan låse den. */
export const DASH = '–';

/**
 * Trygg tallkonvertering. `null`, `undefined`, tom streng, `NaN` og
 * `±Infinity` blir alle `null` — ikke 0. Et manglende tall som blir 0 er den
 * verste varianten: det ser ut som et svar.
 */
export function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/**
 * Engelsk tallformat. Desimalpunktum, og tankestrek for alt som ikke er et
 * tall.
 *
 * `-0.0` lukes bort med vilje: en tøyning på −4·10⁻⁷ er null, og «−0.0 ‰» får
 * en leser til å lure på hvilken vei det går.
 */
export function fmtNumber(value, decimals = 2) {
  const x = toNum(value);
  if (x === null) return DASH;
  let s = x.toFixed(decimals);
  if (/^-0(\.0*)?$/.test(s)) s = s.slice(1);
  return s;
}

/**
 * Tallet slik det skal stå I ET INNDATAFELT: uten desimaler som ikke betyr noe.
 *
 * `fmtNumber(300, 1)` gir «300.0», og det er riktig for et REGNET tall — der sier
 * desimalen hvor nøyaktig svaret er. Men i et felt brukeren selv har skrevet er
 * den bare støy: ingen taster «Ø 12,0» eller «c/c 150,0», og en bredde på 300 er
 * 300, ikke 300,0.
 *
 * FLYTTALL AKSEPTERES FORTSATT — `maxDecimals` er et tak, ikke et krav. Skriver
 * noen 12,5, står det 12,5. Det som forsvinner er nullene ingen skrev.
 *
 * Skilt ut som egen funksjon og ikke løst med `Number.isInteger` på hvert
 * kallsted: regelen «slik ser et inndatafelt ut» skal stå ett sted, ellers
 * driver de fjorten feltene fra hverandre ved første rettelse.
 */
export function fmtInput(value, maxDecimals = 2) {
  const x = toNum(value);
  if (x === null) return '';
  const s = x.toFixed(maxDecimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Lengde [mm] slik motoren gir den. */
export function fmtLength(mm, decimals = 1) {
  return fmtNumber(mm, decimals);
}

/** Areal [mm²]. */
export function fmtArea(mm2, decimals = 0) {
  return fmtNumber(mm2, decimals);
}

/** Spenning [MPa]. */
export function fmtStress(mpa, decimals = 1) {
  return fmtNumber(mpa, decimals);
}

/** Kraft: motoren gir N, rapporten viser kN (plan §6). */
export function fmtForceKN(newton, decimals = 1) {
  const x = toNum(newton);
  return x === null ? DASH : fmtNumber(x / 1e3, decimals);
}

/** Moment: motoren gir Nmm, rapporten viser kNm. */
export function fmtMomentKNm(nmm, decimals = 1) {
  const x = toNum(nmm);
  return x === null ? DASH : fmtNumber(x / 1e6, decimals);
}

/**
 * Tøyning i promille. Rå tøyning gir merkelapper som `0.0035` som ingen leser
 * av et betongsnitt; ‰ er den enheten EC2 selv bruker i figurene.
 */
export function fmtStrainPermille(eps, decimals = 2) {
  const x = toNum(eps);
  return x === null ? DASH : fmtNumber(x * 1e3, decimals);
}

/** Krumning i 10⁻⁶/mm, samme akseenhet som `momentCurvatureSvg` bruker. */
export function fmtCurvature(chi, decimals = 2) {
  const x = toNum(chi);
  return x === null ? DASH : fmtNumber(x * 1e6, decimals);
}

/** Forholdstall uten enhet (x/d, ρ, η). */
export function fmtRatio(v, decimals = 3) {
  return fmtNumber(v, decimals);
}

/** Andel som prosent. `0.93` -> `93.0`. */
export function fmtPercent(v, decimals = 1) {
  const x = toNum(v);
  return x === null ? DASH : fmtNumber(x * 100, decimals);
}

/* ================================================================== *
 * Utnyttelse — tersklene, ETT sted (plan §7)
 * ================================================================== */

/**
 * Grensene mellom fargenivåene.
 *
 * `ok` er satt til 0,90 og ikke 1,00 med vilje: et snitt på 0,98 er formelt i
 * orden, men det er ikke et snitt man vil se en grønn pille på når lasten
 * senere justeres opp med to prosent. `over` er 1,00 eksakt — det er
 * bruddgrensetilstanden, ikke en smakssak, og det finnes ingen «nesten OK»
 * over den.
 */
export const UTILISATION_THRESHOLDS = Object.freeze({
  /** η ≤ ok  ⇒ 'ok' */
  ok: 0.9,
  /** ok < η ≤ over ⇒ 'high'; η > over ⇒ 'over' */
  over: 1.0,
});

/**
 * Nivåene, med både en hex-farge (papir, SVG, hva som helst) og et sett
 * Tailwind-klasser til den mørke statuspillen i UI-et. Begge ligger her fordi
 * fargen er en del av statusen, ikke av visningen: en grønn pille og en rød
 * rapportboks for samme η er en selvmotsigelse brukeren ikke kan løse.
 */
export const UTILISATION_LEVELS = Object.freeze({
  ok: Object.freeze({
    level: 'ok',
    label: 'OK',
    color: '#15803d',
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  }),
  high: Object.freeze({
    level: 'high',
    label: 'Near capacity limit',
    color: '#a16207',
    classes: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  }),
  over: Object.freeze({
    level: 'over',
    label: 'Capacity exceeded',
    color: '#b91c1c',
    classes: 'bg-red-500/15 text-red-300 border-red-500/40',
  }),
  unknown: Object.freeze({
    level: 'unknown',
    label: 'Not calculated',
    color: '#555555',
    classes: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
  }),
});

/**
 * Utnyttelse -> status. `null`/manglende tall gir `unknown`, ikke `ok` — et
 * ubesvart spørsmål er ikke et bestått spørsmål.
 *
 * @param {number|null|undefined} eta
 * @returns {{level:string, label:string, color:string, classes:string}}
 */
export function utilisationStatus(eta) {
  const x = toNum(eta);
  if (x === null) return UTILISATION_LEVELS.unknown;
  if (x > UTILISATION_THRESHOLDS.over) return UTILISATION_LEVELS.over;
  if (x > UTILISATION_THRESHOLDS.ok) return UTILISATION_LEVELS.high;
  return UTILISATION_LEVELS.ok;
}

/** Merkelappen på hovedtallet. Formelen står i den, så den ikke kan forveksles. */
export const HEADLINE_UTILISATION_LABEL = 'η = M_Ed / M_Rd(N_Ed)';

/**
 * Merkelappen på den radielle λ fra `charts.js`. Ordet «load path» står i den
 * fordi det er DET som skiller de to tallene: λ følger en proporsjonal økning
 * av både N og M, η holder N fast. De besvarer ulike spørsmål.
 */
export const RADIAL_UTILISATION_LABEL = 'λ (load path — secondary)';

/* ================================================================== *
 * Koder -> engelsk (plan §5.3, §1.3, §1.4)
 * ================================================================== */

/**
 * Minimumssettet fra plan §5.3. Står som egen liste slik at
 * `results.test.mjs` kan påstå at hver eneste av dem har en engelsk tekst —
 * det er den testen som fanger en ny motorkode som ellers ville dukket opp i
 * UI-et som «Unspecified message».
 */
export const ENGINE_CODES = Object.freeze([
  'no_convergence',
  'mc_truncated',
  'bar_in_compression_zone',
  'axial_out_of_range',
  'as_min_not_met',
  'as_max_exceeded',
  'ductility_limit',
  'bar_outside_section',
  // Lagt til etter at motoren begynte å sammenligne pakkas eget sistepunkt på
  // M–κ med M_Rd. Den utløses på STANDARDOPPSETTET (α_cc = 0,85), så uten en
  // tekst ville den vanligste kjøringen vist «Unspecified message».
  'mc_endpoint_mismatch',
  // Skjær, endringsrunde 4 (§4.1b, §4.2). `shear_asl_ambiguous` er `info` og
  // ventet (M_Ed = 0 har ingen strekkside fra momentet). `shear_not_evaluated`
  // er `warning` og kom av en ekte krasj VRdmax/Asw_max fanget under bølge 1 —
  // se `engine.py:_shear_result`.
  'shear_asl_ambiguous',
  'shear_not_evaluated',
  /* --- Runde 6 steg 1: treverdige kontroller (plan §1.1–§1.7) ---
   *
   * HVORFOR TEKSTENE MÅ LIGGE HER OG IKKE I MOTOREN: `describeWarning()`
   * under KASTER motorens egen `message` for enhver kode som står i
   * `CODE_MESSAGES`, og viser bare `detail` ved siden av tabellteksten. Det
   * betyr at den generiske forklaringen — den som sier hva forholdet ER —
   * bare kan komme herfra. Motorens `detail` er tallene i det konkrete
   * tilfellet, ikke forklaringen.
   *
   * Alvorlighetsgraden settes av motoren i `w.severity`; den er skrevet opp
   * her fordi den er en del av kontrakten og ellers bare finnes ett sted:
   *   error   `bending_capacity_exceeded`, `m_rd_below_m_cr`
   *   info    `ductility_not_applicable`, `as_min_not_applicable`
   *   warning `checks_not_evaluated`, `assessment_incomplete`
   *
   * De to `*_not_applicable` er `info` og ikke `warning` med vilje (plan
   * §1.7): «klausulen gjelder ikke denne tilstanden» er ikke et avvik, og en
   * gul trekant på den ville lært brukeren å overse gule trekanter. */
  'bending_capacity_exceeded',
  // Bjelke med skjaerkraft og ingen boeyler (EC2 9.2.2(5)). EGEN kode og ikke
  // `asw_below_minimum`, som gjelder en boeylerad som ER der men er for liten:
  // «for lite» og «ingenting i det hele tatt» er to ulike paastander.
  'asw_min_not_met',
  // Kapasiteten peker motsatt vei av lasten (runde 11). Egen kode og ikke en variant
  // av `bending_capacity_exceeded`, fordi det er en ANNEN påstand: der sier vi «for
  // lite», her sier vi «ingenting i det hele tatt, i den retningen».
  'capacity_opposite_direction',
  'm_rd_below_m_cr',
  // MÅLT, IKKE ANTATT: motoren i denne grenen sender sprøbruddet under navnet
  // `brittle_failure_risk` (`engine.py:1379`), ikke `m_rd_below_m_cr` som
  // kontrakten sier. Begge står her så lista er en sann beskrivelse av hva
  // lesesiden kan møte — ikke av hva den skulle ha møtt. Én av dem skal bort
  // når motoren og kontrakten er enige.
  'brittle_failure_risk',
  'ductility_not_applicable',
  'as_min_not_applicable',
  'checks_not_evaluated',
  'assessment_incomplete',
  // STEG 2 — lastkombinasjonstype (§E6). Ingen `uls`-rad i det hele tatt er en
  // ANNEN situasjon enn `axial_out_of_range` (som fortsatt betyr: det FANTES
  // uls-rader, men ingen av dem lå i [n_min, n_max]) — to ulike meldinger.
  'no_uls_combination',
  'mc_active_not_uls',
  /* --- SLS (spec §4) — de tre eneste nye VARSELKODENE, alle `warning`.
   * Grunnkodene PÅ ett SLS-felt (`state_reason`, `crack_reason`, …) er en
   * ANNEN tabell, `SLS_REASON_CODES`/`SLS_REASON_TEXT` under — se den
   * seksjonens hodekommentar for hvorfor de to ikke skal blandes. */
  'sls_incomplete',
  'sls_crack_width_exceeded',
  'crack_state_assumed',
  'sls_stress_limit_exceeded',
  // Fritt tverrsnitt (sak #83).
  'invalid_geometry',
  'sls_not_available_custom_section',
  'invalid_bw',
  'lateral_restraint_assumed',
  // Forspenning (sak #84).
  'invalid_prestress',
  'sls_not_available_prestress',
  'prestress_stages_missing',
  'prestress_above_limit',
  'prestress_cracked_at_transfer',
  // Review av #89.
  'prestress_long_term_not_available',
  'prestress_stress_beyond_linear',
  'prestress_shear_not_included',
  // Jerngrupper og flere bøylerader (v6, sak #102). Bare i «radmodus» (mer enn én
  // bøylerad, eller en rad med `kind`/`leg_y`) — gamle payloader gir dem aldri.
  // `asw_min_not_met` står over; i radmodus betyr den «under minimum», ikke «ingen».
  'stirrup_row_ignored_spacing',
  'stirrup_spacing_exceeded',
  'stirrup_transverse_spacing_exceeded',
  // Motorens egne sperrer for en bøylerad den ikke kan regne med (review av #102):
  // raden telles ikke, eller s_t kan ikke kontrolleres. Motorens `message` har tallene.
  'stirrup_row_invalid',
  'stirrup_row_spacing_invalid',
  'stirrup_row_no_fywk',
  'stirrup_row_leg_y_mismatch',
  'stirrup_no_outer_row',
  'stirrup_link_share_low',
]);

/** Kodene `section.js` sin `validate()` kan produsere. Samme tabell, ett oppslag. */
export const VALIDATION_CODES = Object.freeze([
  'invalid_height',
  'invalid_width',
  'no_reinforcement',
  'no_load',
  'invalid_alpha_cc',
  'invalid_gamma_c',
  'invalid_gamma_s',
  'invalid_k',
  'layer_too_wide',
  'layers_overlap',
  // EC2 8.2(2) fri avstand mellom lag (endringsrunde 2, §2.4).
  'insufficient_layer_spacing',
  // Skjærvalidering, endringsrunde 4 §4.4 — samme tabell, ett oppslag.
  'stirrup_spacing_exceeds_max',
  'stirrup_spacing_not_positive',
  'asw_below_minimum',
  'stirrup_legs_spacing_exceeds_max',
  'invalid_strut_angle',
  'stirrup_alpha_unsupported',
  // v6 (sak #102): sperrene `stirrup_mixed_fywk` og `stirrup_multiple_rows_unsupported`
  // er borte fra `section.js` — motoren summerer radene med egen f_ywd. Tekstene er
  // fjernet med dem; en kode ingen sender skal ikke stå som om noen gjorde det.
  'stirrup_no_outer',
  'stirrup_multiple_outer',
  'stirrup_kind_invalid',
  'stirrup_legs_invalid',
  'stirrup_leg_y_invalid',
  // f_ywk utenfor 400–600 MPa (EC2 3.2.2(3)) — advarsel, raden regnes likevel.
  'stirrup_fywk_out_of_range',
  // f_ywk over 600 MPa — FEIL (sluttrunden): usikker side.
  'stirrup_fywk_too_high',
  // `stirrup_row_spacing_ignored` (forhåndsvarsel om en rad som faller ut på s_l,max)
  // er ventet fra modellsida; teksten ligger klar så den aldri vises som «Unspecified».
  'stirrup_row_spacing_ignored',
  // Bøylebein for nære hverandre / uten jern å omfare (sluttrunden).
  'stirrup_legs_too_close',
  'stirrup_leg_without_bar',
  // Et `Ø c/c`-lag (per meter) i en bjelke (sluttrunden).
  'spacing_layer_in_beam',
  // Delt jernrad (`row_with`) og plassering i raden.
  'row_with_dangling',
  'row_with_cycle',
  'row_with_other_edge',
  'row_with_prestress',
  'row_with_mode_mismatch',
  'row_bars_too_close',
  'row_bars_outside_stirrup',
  // Fritt tverrsnitt (sak #83) — `polygon.js:polygonIssues` og lagkontrollene i `validate`.
  'polygon_missing',
  'polygon_outer_invalid',
  'polygon_hole_invalid',
  'polygon_hole_outside',
  'polygon_holes_overlap',
  'layer_span_ambiguous',
  'bar_outside_concrete',
  'bw_missing',
  // Review av #83.
  'bw_exceeds_section',
  'bw_exceeds_web',
  'polygon_too_small',
  'polygon_wall_too_thin',
  'polygon_too_large',
  // Forspenning (sak #84, review B3/F6).
  'prestress_fck_t0_missing',
  'prestress_t0_missing',
]);

/** Kodene som beskriver svikt i worker/runtime eller i et lastet dokument, ikke i tverrsnittet. */
export const RUNTIME_CODES = Object.freeze([
  'runtime_load_failed',
  'engine_error',
  'worker_error',
  'cancelled',
  'invalid_payload',
  'schema_mismatch',
  // Serialisering (endringsrunde 2, §5) — `fromDocument()` sine merknadskoder.
  'document_not_recognised',
  'document_field_ignored',
  'document_field_defaulted',
  // DELBAR LENKE (oppgave C). Begge gjelder BÅDE fil og lenke, og vises i
  // SAMME `#doc-load-notes`-liste — en lenke er et dokument som kom en annen
  // vei, ikke en egen visningsvei.
  //   `document_schema_newer`: `doc_schema` er STØRRE enn `DOCUMENT_SCHEMA`.
  //   `link_format_unsupported`: ukjent prefiks eller ødelagt base64 — ingen
  //   tilstand lastes i det hele tatt.
  'document_schema_newer',
  'link_format_unsupported',
  // Serialisering, endringsrunde 4 §2 — en lagret fil med `analysis: 'bending'`
  // og `N_Ed ≠ 0` normaliseres til `nm_domain` ved lasting.
  'analysis_forced_to_nm_domain',
  // «Kjør alle», endringsrunde 5 §D. Den hører hjemme HER og ikke blant
  // valideringskodene: den beskriver en KJØRING som falt ut, ikke noe galt
  // med tverrsnittet. `solver-client.js` eksporterer den som
  // `RUN_ALL_PARTIAL_CODE`.
  'run_all_partial',
  // STEG 2 — `serialize.js:fromDocument` sin note når en fil hadde et `type`-
  // felt `createCombo` måtte rette. En fil HELT UTEN `type` gir IKKE denne
  // noten (den er dekket av `document_field_defaulted`) — se serialize.js.
  'combo_type_unknown',
]);

/**
 * Kodetabellen. Meldingene er skrevet for en prosjekterende: hva som er
 * observert, og hva det betyr for resultatet. Ikke hvilken Python-funksjon som
 * kastet — det står i `detail`.
 */
/**
 * Sprøbruddteksten som EGEN konstant, fordi den må kunne stå under to nøkler
 * uten å bli to tekster. Se kommentaren ved `brittle_failure_risk` under.
 */
const M_RD_BELOW_M_CR_MESSAGE =
  'The bending resistance is smaller than the cracking moment, |M_Rd| < M_cr = ' +
  'W·(f_ctm − N_Ed/A_c). The section fails the instant the concrete cracks, without ' +
  'warning and without deflection to announce it. EC2 9.2.1.1(1) treats a section in ' +
  'this state as unreinforced, whatever reinforcement it holds elsewhere.';

export const CODE_MESSAGES = Object.freeze({
  /* --- motoren (plan §5.3) --- */
  no_convergence:
    'The calculation did not converge across the full strain range. The result shown ' +
    'is the last point found, and the capacity may be underestimated.',
  mc_truncated:
    'The moment–curvature curve is truncated: the engine stopped before the last ' +
    'planned curvature point. The curve is correct as far as it goes, but the failure ' +
    'point is missing.',
  mc_endpoint_mismatch:
    'The curve ends at the bending resistance M_Rd, which is the exact value. The ' +
    "package's own last curvature point lies slightly off, because the equilibrium " +
    'search at failure found a different strain plane than the curvature grid reached. ' +
    "The difference is information about the curve's endpoint, not about the capacity " +
    '— M_Rd is unchanged.',
  bar_in_compression_zone:
    'One or more reinforcement bars lie in the compression zone at failure. With ' +
    'subtract_bar_area = off, the concrete the bar displaces is counted twice, so the ' +
    'capacity ends up slightly on the unsafe side.',
  axial_out_of_range:
    "N_Ed is outside the section's axial capacity [N_min, N_max].",
  as_min_not_met:
    'The reinforcement area is less than the minimum reinforcement A_s,min per EC2 ' +
    '9.2.1.1. The section may fail in a brittle manner at cracking.',
  as_max_exceeded:
    'The reinforcement area exceeds A_s,max = 0.04·A_c per EC2 9.2.1.1(3). Also check ' +
    'the constructability.',
  ductility_limit:
    'The ductility requirement is not met: the tension reinforcement does not yield ' +
    'before the concrete crushes. The failure is brittle and without warning.',
  bar_outside_section:
    'A reinforcement layer lies wholly or partly outside the concrete cross-section. ' +
    'The bar is integrated without surrounding concrete, and the capacity becomes ' +
    'unreliable.',
  shear_asl_ambiguous:
    'M_Ed = 0 for this combination gives no tension side from the moment. The side ' +
    'with the least flexural tension reinforcement is used for A_sl and d — the more ' +
    'conservative of the two.',
  shear_not_evaluated:
    'The shear capacity could not be computed for this load combination: the axial ' +
    'force is too far outside the range the cross-section can carry for the ' +
    'compression strut check to apply. V_Rd is not available for this row.',

  /* --- runde 6 steg 1: treverdige kontroller (plan §1.1–§1.7) --- */
  bending_capacity_exceeded:
    'The design moment exceeds the bending resistance for at least one load ' +
    'combination: M_Ed > M_Rd(N_Ed). The section does not carry the applied moment. ' +
    'Everything else in this report describes a section that would already have failed.',
  capacity_opposite_direction:
    'The load acts in one direction while the computed resistance acts in the other: a ' +
    'sagging moment against a hogging resistance, or the reverse. The section has no ' +
    'bending resistance in the direction of this load — the tension face has no ' +
    'reinforcement. This happens with axial tension on a section reinforced on one face ' +
    'only. The utilisation shown for that combination compares two numbers that point ' +
    'opposite ways and does not mean what it looks like.',
  m_rd_below_m_cr: M_RD_BELOW_M_CR_MESSAGE,
  /**
   * PROVISORISK ALIAS. Motoren i denne grenen sender koden som
   * `brittle_failure_risk` (`engine.py:1379`), mens kontrakten for denne runden
   * sier `m_rd_below_m_cr`. Uten oppføringen her faller en `error`-advarsel om
   * sprøbrudd — den alvorligste beskjeden modulen kan gi — ned på
   * plassholderen «Unspecified message from the calculation engine», som
   * leseren tar for en programfeil og ikke for en tverrsnittsfeil.
   *
   * Det er SAMME strengkonstant, ikke en kopi: to skrivemåter av én kode er
   * ubehagelig, men to ULIKE tekster for samme forhold ville vært den feilen
   * hele denne fila finnes for å hindre. En test låser at de er identiske.
   * Fjernes når motoren og lesesiden er enige om ett navn.
   */
  brittle_failure_risk: M_RD_BELOW_M_CR_MESSAGE,
  ductility_not_applicable:
    'The ductility requirement was not assessed. No reinforcement lies in the tension ' +
    'zone at the failure strain plane, so there is no tension steel strain to hold ' +
    'against ε_yd. The requirement asks a question this state does not pose — it was ' +
    'neither met nor missed. Check the brittle-failure row instead.',
  as_min_not_applicable:
    'Minimum reinforcement A_s,min was not assessed. EC2 9.2.1.1 builds it from the ' +
    'effective depth d of the tension reinforcement, which does not exist when no ' +
    'layer lies in tension. The brittle-failure row |M_Rd| ≥ M_cr states the same ' +
    'physical requirement without needing d, so nothing is left unchecked.',
  checks_not_evaluated:
    'One or more checks could not be evaluated, because the state they ask about was ' +
    'never computed. Those rows read "–": unanswered, neither passed nor failed.',
  assessment_incomplete:
    'The overall assessment is inconclusive. At least one check could not be ' +
    'answered, so this section has not been vouched for. The technical detail names ' +
    'the rows that are open. Read "–" as a question still open, never as a pass.',
  /* --- STEG 2 — lastkombinasjonstype --- */
  mc_active_not_uls:
    'Moment–curvature traces the failure state of the ACTIVE load combination, and that '
    + 'row is not a ULS combination. Make a ULS row the active one.',
  no_uls_combination:
    'No load combination is of type ULS, so there is no resistance check to run. Any ' +
    'serviceability rows are still evaluated below, in their own section.',

  /* --- SLS (spec §4, §6.3) --- */
  sls_incomplete:
    'One or more serviceability checks under EC2 7.2 or 7.3.4 could not be answered, ' +
    'because a row state, a stress limit or a crack width was never resolved. The ' +
    'technical detail names which checks are open — read them as unanswered, never as ' +
    'passed.',
  sls_crack_width_exceeded:
    'The calculated crack width exceeds the limit w_max for at least one quasi-permanent ' +
    'load combination (EC2 7.3.4). The technical detail names the row and the two ' +
    'numbers compared.',
  sls_stress_limit_exceeded:
    'A stress limit under EC2 7.2 is exceeded for at least one serviceability load ' +
    'combination. The technical detail names which limit.',

  /* --- fritt tverrsnitt (sak #83) --- */
  invalid_geometry:
    'The custom cross-section is not a valid polygon, so nothing was calculated. The ' +
    'technical detail says what is wrong — a boundary that crosses itself, a hole outside ' +
    'the concrete, or holes that overlap.',
  sls_not_available_custom_section:
    'Serviceability checks (stresses and crack width, EC2 7.2/7.3) are not available for ' +
    'a custom cross-section. They are built on a rectangular section, and using the ' +
    'bounding box would count holes and voids as concrete. The characteristic and ' +
    'quasi-permanent combinations have NOT been checked.',
  /* --- forspenning (sak #84) --- */
  invalid_prestress:
    'A prestressed layer is not valid, so nothing was calculated. The technical detail ' +
    'says what is wrong — for example a prestress with the wrong sign (it must be a ' +
    'tensile stress, positive), a missing tendon area, or σ_p0 above f_p0,1k.',
  sls_not_available_prestress:
    'The serviceability checks (stress limits and crack width, EC2 7.2/7.3) are not ' +
    'available for a prestressed section. The concrete and tendon stresses for each ' +
    'characteristic and quasi-permanent combination are listed in the prestress stage ' +
    'table instead — as facts, not checked against a limit.',
  prestress_stages_missing:
    'No prestress stage data was given, so no losses were computed. The bending resistance ' +
    'uses the prestress before transfer, σ_p0, which overstates the long-term prestrain.',
  prestress_above_limit:
    'The prestress before transfer exceeds the recommended limit min(0.75·f_pk, ' +
    '0.85·f_p0,1k) of EC2 5.10.3(2). The calculation continues; check the value.',
  prestress_cracked_at_transfer:
    'The section cracks at transfer: the tensile stress exceeds f_ctm(t₀). The transfer ' +
    'stage is computed as cracked, with no concrete in tension, and the losses use that ' +
    'state. The long-term and loaded stages and the brittle-failure check are NOT given — ' +
    'the long-term model starts from an uncracked section.',
  prestress_long_term_not_available:
    'The long-term and loaded prestress stages are not available for this section: it has ' +
    'non-prestressed reinforcement together with the tendons, which over time takes up part ' +
    'of the creep and shrinkage. Without an age-adjusted analysis the long-term stresses ' +
    'and the decompression/cracking moments would be on the unsafe side, so they are not ' +
    'given. Transfer and the bending resistance are computed.',
  prestress_stress_beyond_linear:
    'In a prestress stage the concrete compression exceeds f_ck. The stage is computed with ' +
    'linear-elastic concrete, which is not valid at that stress — the numbers for the stage ' +
    'named in the detail are outside the model.',
  prestress_shear_not_included:
    'The shear resistance V_Rd,c does not include the compressive stress σ_cp from the ' +
    'prestress (on the safe side), and the shear-tension check of EC2 6.2.2(2) / EN 1168 ' +
    'for hollow-core elements is not carried out.',
  prestress_fck_t0_missing:
    'The concrete strength at transfer f_ck(t₀) must be given for a prestressed section.',
  prestress_t0_missing:
    'The age of the concrete at transfer t₀ (days) must be given for a prestressed section. ' +
    'It sets the creep coefficient and the shrinkage used for the losses.',
  polygon_missing:
    'No custom cross-section is loaded. Load a section file or paste one in section 1.',
  polygon_outer_invalid:
    'The outer boundary of the custom cross-section crosses itself or has no area.',
  polygon_hole_invalid:
    'A hole in the custom cross-section crosses itself or has no area. The technical ' +
    'detail says which.',
  polygon_hole_outside:
    'A hole is not strictly inside the outer boundary. A hole that touches or crosses the ' +
    'edge is a recess and belongs in the outer boundary. The technical detail says which.',
  polygon_holes_overlap:
    'Two holes overlap or touch. Merge them into one hole or move them apart. The ' +
    'technical detail says which.',
  layer_span_ambiguous:
    'A reinforcement layer lies at a height where the concrete is split into several ' +
    'parts — through the holes, or across two webs. The bars cannot be spread over one ' +
    'width. Move the layer, or use one layer per part.',
  bar_outside_concrete:
    'At least one bar lies outside the concrete — in a hole or beyond the edge. It would ' +
    'be integrated with full steel stress and no concrete around it.',
  bw_missing:
    'Shear is not calculated: a custom cross-section needs the web width b_w given ' +
    'explicitly. It cannot be read from the polygon — for a hollow-core element it is ' +
    'the sum of the webs, for a T-beam the web.',

  invalid_bw:
    'The web width b_w cannot be used: it is not a positive number, or it is wider than ' +
    'the cross-section itself. b_w is the web — for a hollow-core element the sum of the ' +
    'webs, for a T-beam the web — never the overall width. Nothing was calculated.',
  bw_exceeds_section:
    'The web width b_w is wider than the cross-section. It is the web — the sum of the ' +
    'webs in a hollow-core element — never the overall width. The engine rejects it.',
  bw_exceeds_web:
    'The web width b_w is larger than the narrowest concrete width where the shear acts ' +
    '(between the tension reinforcement and the compression zone). A shear capacity ' +
    'computed with it is on the unsafe side unless you have a reason. The technical ' +
    'detail gives the narrowest width.',
  lateral_restraint_assumed:
    'M_Rd assumes the member is restrained against sideways bending. The section is not ' +
    'symmetric about the vertical axis, and keeping the neutral axis horizontal needs a ' +
    'moment M_z about the vertical axis at the same time. Without lateral restraint the ' +
    'resistance in free bending is lower. Biaxial bending is not computed.',
  polygon_too_small:
    'The cross-section or one of its holes is less than 1 mm wide or high — drawing ' +
    'noise, not concrete or a void. The technical detail says which.',
  polygon_wall_too_thin:
    'A wall between a hole and the outer edge, or between two holes, is thinner than ' +
    '1 mm. The technical detail says where.',
  polygon_too_large:
    'A point of the cross-section lies more than 1 km from the origin, or is not a ' +
    'number. Check the units — the format is in millimetres.',

  /* --- validering (`section.js`) --- */
  invalid_height: 'Height h must be greater than 0.',
  invalid_width: 'Width b must be greater than 0.',
  no_load:
    'No load effect has been entered: every load combination has N_Ed = M_Ed = V_Ed = 0. '
    + 'The calculation still runs, but the utilisation is 0 and the result says nothing '
    + 'about the section. Enter the design moment in section 4.',
  no_reinforcement: 'The cross-section must have at least one reinforcement layer.',
  invalid_alpha_cc:
    'α_cc must be greater than 0. The package silently interprets 0 as 1.0, so the ' +
    'field cannot be left empty.',
  invalid_gamma_c:
    'γ_c must be greater than 0. The package silently interprets 0 as 1.5, so the ' +
    'field cannot be left empty.',
  invalid_gamma_s: 'γ_s must be greater than 0.',
  invalid_k: 'k = f_tk/f_yk must be at least 1.0.',
  layer_too_wide:
    'The reinforcement layer does not fit within the width given the clear distance ' +
    'requirement (EC2 8.2).',
  layers_overlap:
    'Reinforcement layers overlap. The calculation is still valid, but the input is ' +
    'almost certainly wrong.',
  insufficient_layer_spacing:
    'Clear distance between reinforcement layers is below the EC2 8.2(2) minimum.',
  stirrup_spacing_exceeds_max:
    'Stirrup spacing s exceeds s_l,max = 0.75·d (EC2 9.2.2(6)). Add stirrups or reduce ' +
    'the spacing.',
  crack_state_assumed:
    'The crack width is computed for an ASSUMED cracked section (state II). Under the ' +
    'quasi-permanent load the section does not reach its cracking moment, so this is ' +
    'what the crack width would be if it cracked anyway — from shrinkage or restraint, ' +
    'which M_Ed does not carry. Untick "assume cracked" for the computed state.',
  stirrup_spacing_not_positive:
    'Stirrup spacing must be greater than zero. A row with s = 0 is not a row of ' +
    'stirrups: the engine skips it, so the section would be analysed as if it had no ' +
    'shear reinforcement at all.',
  // Én kode, to tilfeller: en bjelke UTEN bøyler (den gamle veien), og i radmodus
  // (v6) bøyler UNDER minimum, kontrollert kraftekvivalent. Teksten må dekke begge,
  // for `describeWarning` kaster motorens egen melding for en kjent kode.
  asw_min_not_met:
    'The shear reinforcement of this beam is below the EC2 9.2.2(5) minimum rho_w,min — or ' +
    'there is none at all. The exemption in 6.2.1(4) covers slabs and members of minor ' +
    'importance, not beams. With several stirrup rows the check is Σ A_sw/s·f_ywk ≥ ' +
    '0.08·√f_ck·b_w, counting only rows counted in V_Rd,s; the technical detail gives the numbers.',
  asw_below_minimum:
    'The shear reinforcement ratio A_sw/s is below the EC2 9.2.2(5) minimum ' +
    'ρ_w,min·b_w. This applies only where stirrups are present at all — a section ' +
    'without shear reinforcement is not held to this minimum.',
  stirrup_legs_spacing_exceeds_max:
    'The largest spacing between neighbouring stirrup legs across the section exceeds ' +
    's_t,max = min(0.75·d, 600 mm) (EC2 9.2.2(8)). The concrete between legs this far ' +
    'apart is not held by the stirrups; add inner stirrups or links.',
  invalid_strut_angle:
    'The strut angle must be between 21.8° and 45° (EC2 6.2.3(2)).',
  stirrup_alpha_unsupported:
    'Only vertical stirrups (α = 90°) are supported by this module.',
  /* --- flere bøylerader (v6, sak #102) --- */
  stirrup_no_outer:
    'No stirrup row is set as the outer stirrup. Exactly one row must be "Outer" — the ' +
    'closed stirrup along the perimeter that the bars bear against and that sets the side cover.',
  stirrup_multiple_outer:
    'More than one stirrup row is set as the outer stirrup. Only one row can run along the ' +
    'perimeter; set the others to "Inner" or "Link".',
  stirrup_kind_invalid:
    'A stirrup row has an unknown type. The type must be Outer, Inner or Link.',
  stirrup_legs_invalid:
    'A stirrup row has a number of legs its type cannot have: an outer stirrup needs at least ' +
    '2, a closed inner stirrup an even number of at least 2, a link at least 1.',
  stirrup_leg_y_invalid:
    'The manual leg positions of a stirrup row cannot be used: they must be numbers inside the ' +
    'outer stirrup, one per leg.',
  stirrup_row_spacing_ignored:
    'A stirrup row has a spacing above s_l,max = 0.75·d (EC2 9.2.2(6)). A compression strut can ' +
    'pass between its stirrups, so the row will NOT be counted in V_Rd,s while another row ' +
    'meets the limit. Reduce its spacing to make it count.',
  stirrup_legs_too_close:
    'Two stirrup legs are closer than half the sum of their diameters plus the EC2 8.2(2) minimum ' +
    'clear distance. ' +
    'There are more legs than the width can take: use fewer legs, or a wider section.',
  stirrup_leg_without_bar:
    'A leg of an inner stirrup or link has no longitudinal bar to wrap. Links and stirrups must ' +
    'be anchored around longitudinal bars (EC2 9.2.2(3)). Use fewer legs, or more bars.',
  spacing_layer_in_beam:
    'A reinforcement layer in this beam is given as bars per metre (diameter c/c, a slab layer). Its ' +
    'area is counted per metre of width, whatever the beam width is. Convert it to a number of ' +
    'bars in the layer editor.',
  row_with_dangling:
    'A layer is set to share a row with a layer that does not exist. It is calculated as a ' +
    'row of its own. Pick the row again in the layer editor.',
  row_with_cycle:
    'Layers are set to share a row with each other in a loop (or a layer with itself), so no ' +
    'row can be formed. The layers concerned are calculated as rows of their own.',
  row_with_other_edge:
    'A layer is set to share a row with a layer on the opposite edge. Only layers measured ' +
    'from the same edge can share a row; the layer is calculated as a row of its own.',
  row_with_prestress:
    'A prestressed layer cannot share a row with other layers in this version. It is ' +
    'calculated as a row of its own.',
  row_with_mode_mismatch:
    'A layer given as a number of bars and a layer given as a spacing c/c cannot share a row. ' +
    'The layer is calculated as a row of its own.',
  row_bars_too_close:
    'Two neighbouring bars in a shared row are closer than the EC2 8.2(2) minimum clear ' +
    'distance. The larger of the two diameters sets the requirement. Use fewer bars, a ' +
    'larger c/c, or move a group with the offset.',
  row_bars_outside_stirrup:
    'An outer bar of a row lies outside the inside face of the outer stirrup. Reduce the c/c ' +
    'or the offset of the group, or the number of bars.',
  stirrup_row_ignored_spacing:
    'A stirrup row has a spacing above s_l,max = 0.75·d (EC2 9.2.2(6)). A compression strut can ' +
    'pass between its stirrups, so the row is NOT counted in V_Rd,s. The technical detail names ' +
    'the row; reduce its spacing to make it count.',
  stirrup_spacing_exceeded:
    'No stirrup row meets the maximum longitudinal spacing s_l,max = 0.75·d (EC2 9.2.2(6)). All ' +
    'rows are counted in V_Rd,s so the capacity can be compared, but the detailing is not ' +
    'acceptable.',
  stirrup_transverse_spacing_exceeded:
    'The largest transverse distance between neighbouring stirrup legs exceeds s_t,max = ' +
    'min(0.75·d, 600 mm) (EC2 9.2.2(8)). Add inner stirrups or links. The span is always ' +
    'measured between the outer stirrup’s two legs; rows with a larger c/c than the densest row ' +
    'are not in every series of links and do not close the gap.',
  stirrup_row_invalid:
    'A stirrup row has a diameter or a number of legs that is not positive. The row is NOT ' +
    'counted as shear reinforcement. The technical detail names the row.',
  stirrup_row_spacing_invalid:
    'A stirrup row has a spacing that is not positive. The row is NOT counted as shear ' +
    'reinforcement. The technical detail names the row.',
  stirrup_row_no_fywk:
    'A stirrup row has no positive yield strength f_ywk. The row is NOT counted as shear ' +
    'reinforcement. The technical detail names the row.',
  stirrup_row_leg_y_mismatch:
    'A stirrup row gives a different number of leg positions than it has legs. The positions ' +
    'are ignored, so the transverse leg spacing s_t (EC2 9.2.2(8)) cannot be checked.',
  stirrup_no_outer_row:
    'No stirrup row is a closed outer stirrup. Its legs mark the web faces, so the transverse ' +
    'leg spacing s_t (EC2 9.2.2(8)) cannot be checked.',
  stirrup_fywk_out_of_range:
    'A stirrup row has f_ywk below 400 MPa, outside the range 400–600 MPa that EC2 3.2.2(3) covers. ' +
    'The row is still counted with the value given (on the safe side); check that it is the steel you mean.',
  stirrup_fywk_too_high:
    'A stirrup row has f_ywk above 600 MPa, the upper end of the range EC2 3.2.2(3) covers. V_Rd,s ' +
    'grows with f_ywd, so the shear resistance would be on the unsafe side. Nothing is calculated ' +
    'until the value is corrected.',
  stirrup_link_share_low:
    'Closed stirrups (outer and inner rows) carry less than β3·V_Ed (EC2 9.2.2(4), β3 = 0.5 ' +
    'recommended). At least this share of the shear reinforcement must be links enclosing the ' +
    'tension reinforcement; single-leg links do not count towards it.',

  /* --- kjøretid og dokument --- */
  runtime_load_failed:
    'The calculation engine could not be loaded. Check the network connection, or ' +
    'whether a filter blocks cdn.jsdelivr.net, and try again.',
  engine_error:
    'The calculation engine stopped with an internal error. The numbers from this run ' +
    'cannot be used.',
  worker_error:
    'The calculation thread did not respond as expected. Reload the page and try again.',
  cancelled: 'The calculation was cancelled.',
  invalid_payload:
    'The input sent to the engine was incomplete. Check the geometry, materials and ' +
    'reinforcement.',
  schema_mismatch:
    'The engine and the interface use different versions of the data contract. Clear ' +
    'the browser cache and reload the page.',
  document_not_recognised: 'This is not a concrete section calculator file.',
  document_field_ignored: 'An unknown field in the file was ignored.',
  document_field_defaulted: 'A missing field in the file was filled with its default.',
  document_schema_newer:
    'This was saved by a newer version of the calculator. Everything this version ' +
    'recognises has been loaded, but any field the newer version added is missing — ' +
    'check the input before you trust a number.',
  link_format_unsupported:
    'This link could not be read. It is either truncated — links break when an email ' +
    'client wraps them across two lines — or it was made by a different version of the ' +
    'link format. Nothing was loaded; ask for the link again, or for the saved file.',
  run_all_partial:
    'One of the analyses in "Run all" did not complete. The results shown are from the ' +
    'analyses that did — the technical detail says which one is missing and why. ' +
    'Anything that analysis alone would have shown is absent from the result and from ' +
    'the report.',
  analysis_forced_to_nm_domain:
    'The file requested bending resistance with a non-zero axial force. A resistance ' +
    'quoted at a single axial force is one point on a curve, so the analysis was ' +
    'changed to the N–M interaction domain on load.',
  combo_type_unknown:
    'A load combination in the file had an unrecognised combination type. It has ' +
    'been treated as ULS.',
});

/**
 * Engelsk melding for en kode.
 *
 * Ukjent kode gir en plassholder MED koden i — ikke `detail`, og ikke
 * motorens egen `message`. Det er poenget: en kode ingen har oversatt skal
 * være synlig som nettopp det, ikke gjemme seg bak rå pakketekst som ser ut
 * som en grundig melding.
 */
export function messageForCode(code, fallback) {
  const key = String(code || '').trim();
  if (Object.prototype.hasOwnProperty.call(CODE_MESSAGES, key)) return CODE_MESSAGES[key];
  if (fallback) return fallback;
  return `Unspecified message from the calculation engine (code: "${key || 'unknown'}"). ` +
         'The details are raw package text.';
}

/** Alvorlighetsgradene, engelsk. `info` finnes i kontrakten og skal ikke se ut som en feil. */
export const SEVERITY_LABELS = Object.freeze({
  info: 'Note',
  warning: 'Warning',
  error: 'Error',
});

export function severityLabel(severity) {
  return SEVERITY_LABELS[severity] || SEVERITY_LABELS.warning;
}

/**
 * En advarsel fra motoren eller valideringen -> visningsklar form.
 *
 * `detail` samler ALL rå tekst: både `w.detail` og en eventuell `w.message`
 * som ikke kom fra kodetabellen. Dermed går ingenting tapt for den som vil
 * grave, samtidig som hovedmeldingen garantert er den oversatte teksten.
 *
 * `combo`/`combo_name` (endringsrunde 2, §4.4): en `axial_out_of_range`-
 * advarsel er merket med HVILKEN lastkombinasjon den gjelder, fordi
 * `messageForCode` kaster motorens egen `message` for kjente koder — uten
 * dette feltet ville kombinasjonsnavnet forsvunnet bak kodetabellen. Er
 * feltet satt, settes navnet (eller id-en, hvis navnet er tomt) foran
 * hovedmeldingen.
 *
 * @param {{code?:string, severity?:string, message?:string, detail?:string,
 *          combo?:string, combo_name?:string}} w
 */
export function describeWarning(w = {}) {
  const code = String(w.code || '').trim();
  const known = Object.prototype.hasOwnProperty.call(CODE_MESSAGES, code);
  const raw = [];
  // Motorens egen `message` er bare rå tekst NÅR koden er ukjent; er koden
  // kjent, er tabellteksten den autoritative og `message` en dublett.
  if (!known && w.message) raw.push(String(w.message));
  if (w.detail) raw.push(String(w.detail));
  const base = messageForCode(code);
  const comboLabelText = String(w.combo_name || w.combo || '').trim();
  const message = comboLabelText ? `${comboLabelText}: ${base}` : base;
  return {
    code: code || 'unknown',
    severity: w.severity || 'warning',
    severityLabel: severityLabel(w.severity),
    message,
    combo: w.combo ?? null,
    combo_name: w.combo_name ?? null,
    detail: raw.length ? raw.join(' · ') : '',
    hasDetail: raw.length > 0,
  };
}

/** Hele `result.warnings`-lista, i samme rekkefølge motoren ga den. */
export function describeWarnings(warnings) {
  return (Array.isArray(warnings) ? warnings : []).map(describeWarning);
}

/** `{ok:false}`-svaret (plan §5.2). Samme regel: oversatt melding, rå tekst i detail. */
export function describeError(error = {}) {
  return describeWarning({ ...error, severity: 'error' });
}

/* ================================================================== *
 * Bruddform, kontroller og øvrige merkelapper
 * ================================================================== */

/**
 * `failure_mode`-verdiene (plan §5.2, utvidet i runde 6 §1.5). `note` sier hva
 * bruddformen betyr for duktiliteten — som er hele grunnen til at man leser
 * feltet.
 */
export const FAILURE_MODES = Object.freeze({
  concrete_crushing: Object.freeze({
    label: 'Concrete crushing',
    note:
      'The concrete reaches ε_cu while the tension reinforcement has yielded. This is ' +
      'the normal, warned failure for an under-reinforced section.',
  }),
  steel_rupture: Object.freeze({
    label: 'Steel rupture',
    note:
      'The reinforcement reaches ε_ud before the concrete crushes. The section is ' +
      'under-reinforced; the failure is signalled by large deflections and cracking.',
  }),
  over_reinforced: Object.freeze({
    label: 'Over-reinforced — steel does not yield',
    note:
      'The concrete crushes before the tension reinforcement reaches the yield ' +
      'strain. The failure is brittle and without warning.',
  }),
  compression_no_tension: Object.freeze({
    label: 'Compression only — no tension zone',
    note:
      'The entire cross-section is in compression at failure. The bending resistance ' +
      'is governed by the axial force, not by the reinforcement in tension.',
  }),
  /**
   * Runde 6 steg 1 (plan §1.5). Utløses av |M_Rd| < M_cr og står FORAN
   * `steel_rupture` i motorens `_classify`.
   *
   * HVORFOR EN EGEN BRUDDFORM OG IKKE `over_reinforced`: tøyningstilstanden i
   * det målte hogging-tilfellet ER at betongen knuses før jernet flyter, så
   * `over_reinforced` er ikke galt som tilstandsbeskrivelse. Men den er galt
   * som FORKLARING — den sier «du har for mye armering» til en som har for
   * lite på den siden som står i strekk, og den handlingen brukeren utleder
   * (fjerne jern) gjør snittet verre. Navnet må peke på tiltaket.
   *
   * Uten denne oppføringen skriver `failureModeLabel` «Unknown failure mode
   * ("unreinforced_tension_zone")» rett ut i rapporten.
   */
  unreinforced_tension_zone: Object.freeze({
    label: 'Unreinforced tension zone — fails at cracking',
    note:
      'The bending resistance is below the cracking moment M_cr, so the section fails ' +
      'in the same instant the concrete cracks: there is no reserve between first crack ' +
      'and collapse, and no deflection to warn anyone. EC2 9.2.1.1(1) treats a section ' +
      'in this state as unreinforced. The remedy is reinforcement on the face that ' +
      'carries tension, not less reinforcement elsewhere.',
  }),
});

export function failureModeLabel(mode) {
  return FAILURE_MODES[mode]?.label || (mode ? `Unknown failure mode ("${mode}")` : DASH);
}

export function failureModeNote(mode) {
  return FAILURE_MODES[mode]?.note || '';
}

/**
 * `checks`-blokka (plan §5.2). Rekkefølgen er fast slik at kontrolltabellen i
 * rapporten ikke stokker om seg når motoren endrer nøkkelrekkefølge —
 * `Object.keys` gir ingen garanti man kan trykke på papir.
 */
export const CHECK_ORDER = Object.freeze([
  'geometry_ok',
  'axial_ok',
  'as_min_ok',
  // Runde 6 §1.5 — RETT ETTER `as_min_ok`, fordi de to svarer på samme
  // klausul: A_s,min er EC2 9.2.1.1 sitt forenklede surrogat for nettopp
  // |M_Rd| ≥ M_cr. Står de ved siden av hverandre, ser leseren umiddelbart
  // når surrogatet og det fysiske kriteriet er uenige — og det er akkurat der
  // `d` har degenerert, altså der A_s,min ikke lenger gjelder.
  'brittle_ok',
  'as_max_ok',
  'ductility_ok',
  // Runde 6 §1.2 — RETT FØR `shear_ok`: de to er lastvirkning-mot-kapasitet-
  // kontrollene og er symmetriske (η = M_Ed/M_Rd mot η_V = V_Ed/V_Rd). Sto
  // bøyekontrollen lenger opp, ville den blitt lest som en armeringsregel.
  'bending_ok',
  // Skjær, endringsrunde 4 §4.3 — FØR `all_ok`, som fortsatt skal stå sist:
  // uten disse tre her emitterer `checkRows()` dem aldri, og de tre nye
  // kontrollene ville vært stille fraværende fra rapporten (plan §10 punkt 2).
  'shear_ok',
  'asw_min_ok',
  'stirrup_spacing_ok',
  // v6 (sak #102): s_t,max fra de faktiske beinposisjonene. Bare i radmodus, og
  // derfor valgfri (se `OPTIONAL_CHECKS`) — et gammelt svar skal ikke få en ny «–»-rad.
  'stirrup_transverse_spacing_ok',
  // EC2 9.2.2(4): lukkede bøyler bærer minst β3·V_Ed. Bare i radmodus — valgfri.
  'stirrup_link_share_ok',
  // Fritt tverrsnitt med bruksgrenserader (sak #83): motoren svarer `sls_ok: null` —
  // bruksgrensen er ikke tilgjengelig — og raden SKAL synes, ellers ser «Overall
  // assessment: –» uforklart ut. Se `OPTIONAL_CHECKS`.
  'sls_ok',
  'all_ok',
]);

/**
 * Rader som bare vises når motoren faktisk sendte nøkkelen. Alle de andre vises
 * ALLTID, og en manglende nøkkel er «–» (ubesvart) — det er riktig for dem, men
 * `sls_ok` finnes bare for et fritt tverrsnitt med bruksgrenserader, og en «–»-rad på
 * hvert eneste rektangel ville vært en påstand om noe ingen spurte om.
 */
export const OPTIONAL_CHECKS = Object.freeze(['sls_ok', 'stirrup_transverse_spacing_ok', 'stirrup_link_share_ok']);

export const CHECK_LABELS = Object.freeze({
  geometry_ok: 'Geometry and reinforcement placement',
  axial_ok: 'N_Ed within [N_min, N_max]',
  as_min_ok: 'Minimum reinforcement A_s,min (EC2 9.2.1.1)',
  brittle_ok: 'Brittle failure — M_Rd ≥ M_cr (EC2 9.2.1.1(1))',
  as_max_ok: 'Maximum reinforcement A_s,max = 0.04·A_c',
  ductility_ok: 'Ductility — tension reinforcement yields at failure',
  // Ordlyden speiler `shear_ok` med vilje: samme setningsform for samme slags
  // kontroll, så en leser ser at de to hører sammen uten å bli fortalt det.
  bending_ok: 'Bending capacity M_Ed ≤ M_Rd(N_Ed), all combinations',
  shear_ok: 'Shear capacity V_Ed ≤ V_Rd, all combinations (EC2 6.2)',
  asw_min_ok: 'Minimum shear reinforcement A_sw/s ≥ A_sw/s,min (EC2 9.2.2(5))',
  stirrup_spacing_ok: 'Stirrup spacing s ≤ s_l,max (EC2 9.2.2(6))',
  stirrup_transverse_spacing_ok:
    'Transverse leg spacing s_t ≤ s_t,max (EC2 9.2.2(8); densest c/c series plus the outer stirrup’s legs — rows at a larger c/c are not counted)',
  stirrup_link_share_ok: 'Closed stirrups carry ≥ 0.5·V_Ed (EC2 9.2.2(4))',
  sls_ok: 'Serviceability (EC2 7.2/7.3) — not available for a custom section',
  all_ok: 'Overall assessment',
});

/**
 * HVOR `eps_a` GJELDER. Motoren rapporterer tøyningen i payloadens origo, som er
 * MIDTHØYDEN av (det omskrevne rektangelet til) snittet. For rektangel og plate er det
 * også tyngdepunktet; for et fritt tverrsnitt er det ikke — rapporten sa «at the
 * centroid» og trykket 3,870 ‰ for en T der tyngdepunktet har 2,244 ‰ (review av #83).
 * Siden sa «at the origin». ÉN tekst, brukt begge steder, og en test holder dem i takt.
 */
export const EPS_A_LABEL = 'ε_a at mid-height h/2';

export const CHECK_PASS_TEXT = 'OK';
export const CHECK_FAIL_TEXT = 'Not OK';
/** En kontroll motoren ikke rapporterte er UBESVART, ikke bestått. */
export const CHECK_UNKNOWN_TEXT = DASH;

export function checkText(ok) {
  if (ok === true) return CHECK_PASS_TEXT;
  if (ok === false) return CHECK_FAIL_TEXT;
  return CHECK_UNKNOWN_TEXT;
}

/** Kontrolltabellen, ferdig sortert og oversatt. */
export function checkRows(checks = {}, labels = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(checks || {}, key);
  return CHECK_ORDER.filter((key) => !OPTIONAL_CHECKS.includes(key) || has(key)).map((key) => {
    const ok = Object.prototype.hasOwnProperty.call(checks || {}, key) ? checks[key] : null;
    return { key, label: (labels && labels[key]) || CHECK_LABELS[key], ok, text: checkText(ok) };
  });
}

/** Etiketten for s_t-linja i det enkle oppsettet — ÉN rad, så ingen tale om serier. */
export const SINGLE_ROW_ST_LABEL = 'Transverse leg spacing s_t ≤ s_t,max (EC2 9.2.2(8))';

/**
 * Kontrollene som VISES: motorens, pluss s_t-linja for ett enkelt bøyleoppsett når
 * motoren ikke sendte den (`singleRowStCheck` i `section.js`, sluttrunden punkt 7).
 *
 * Den samlede vurderingen følger samme regel som motorens `_three_valued_and`: én
 * `false` gjør `all_ok` usann. Uten det ville eksempel 4 stått med «s_t: Not OK» rett
 * over «Overall assessment: OK» — og i flerradstilfellet er det motoren selv som setter
 * `all_ok` usann for det samme bruddet.
 *
 * @param {object} checks  `result.checks`
 * @param {{st_actual:number, st_max:number, ok:boolean}|null} st
 * @returns {{checks: object, labels: object}}
 */
export function checksWithSingleRowSt(checks = {}, st = null) {
  const base = checks || {};
  if (!st || Object.prototype.hasOwnProperty.call(base, 'stirrup_transverse_spacing_ok')) {
    return { checks: base, labels: {} };
  }
  const out = { ...base, stirrup_transverse_spacing_ok: st.ok };
  if (st.ok === false && Object.prototype.hasOwnProperty.call(base, 'all_ok')) out.all_ok = false;
  const label = `${SINGLE_ROW_ST_LABEL}: ${fmtNumber(st.st_actual, 0)} mm / ${fmtNumber(st.st_max, 0)} mm`;
  return { checks: out, labels: { stirrup_transverse_spacing_ok: label } };
}

/**
 * Etiketten for 9.2.2(4)-linja MED tallene (sluttrunden): «Closed stirrups carry ≥
 * 0.5·V_Ed» alene sier ikke hvor nær grensa snittet er. Samme tall som
 * `shearDetailingRows` (`V_Rd_s_closed` og `0,5·V_Ed`, kN). `{}` når kontrollen ikke
 * finnes eller tallene mangler — da står den faste etiketten.
 */
export function linkShareCheckLabels(result) {
  const sh = shearGoverningCombo(result)?.shear;
  if (!result?.checks || !Object.prototype.hasOwnProperty.call(result.checks, 'stirrup_link_share_ok')) return {};
  const closed = toNum(sh?.V_Rd_s_closed);
  const vEd = toNum(sh?.V_Ed);
  if (closed === null || vEd === null) return {};
  return {
    stirrup_link_share_ok: `${CHECK_LABELS.stirrup_link_share_ok}: V_Rd,s,closed ${fmtForceKN(closed)} kN / `
      + `0.5·V_Ed ${fmtForceKN(0.5 * vEd)} kN`,
  };
}

/** s_t,max fra motorens skjærsvar (skjær-dimensjonerende kombinasjon), eller `null`. */
export function resultStMax(result) {
  return toNum(shearGoverningCombo(result)?.shear?.st_max);
}

/** Retningen, med hvilken kant som er i trykk — det er dét man må vite. */
export const DIRECTION_LABELS = Object.freeze({
  sagging: 'Sagging — compression at the top face (θ = 0)',
  hogging: 'Hogging — compression at the bottom face (θ = π)',
});

export function directionLabel(direction) {
  return DIRECTION_LABELS[direction] || DASH;
}

/**
 * Retningen en KOMBINASJON selv bærer, avledet fra dens `theta` (plan §4.1,
 * §4.3 — kombinasjonene lagres med `theta`, ikke med `direction`-strengen).
 * `null` for et ikke-tall, slik at kallere kan skille «ukjent» fra «sagging».
 */
export function directionFromTheta(theta) {
  const t = toNum(theta);
  if (t === null) return null;
  return Math.abs(t) > Math.PI / 2 ? 'hogging' : 'sagging';
}

/**
 * «Kjør alle» (endringsrunde 5 §D). Verdien er den SAMME strengen som
 * `store.js` eksporterer som `RUN_ALL`, men den er skrevet av her i stedet for
 * importert: `results.js` er ren og avhenger bare av `materials.js` (jf.
 * hodekommentaren), mens `store.js` drar med seg `rebar.js` og `section.js` —
 * hele tilstandslaget inn i en formateringsfil. Duplikatet er i stedet låst av
 * en test som importerer BEGGE og påstår at de er like, slik at de ikke kan
 * drive fra hverandre uten at testen faller.
 */
export const RUN_ALL_ANALYSIS = 'all';

/**
 * Rekkefølgen `analysisBlock()` leter i når et «kjør alle»-resultat MANGLER
 * `primary` (eller peker på en analyse som falt ut). Bøying står først med
 * vilje: `solver-client.js` sin `runAllPlan` tar bare bøying med når INGEN
 * kombinasjon har aksialkraft, så finnes blokka i det hele tatt, ER den
 * kapasitetsanalysen. `moment_curvature` står sist fordi den ikke bærer noe
 * bruddplan — den er en kurve, ikke en kapasitetsberegning.
 */
export const RUN_ALL_BLOCK_ORDER = Object.freeze(['bending', 'nm_domain', 'moment_curvature']);

export const ANALYSIS_LABELS = Object.freeze({
  bending: 'Bending resistance',
  moment_curvature: 'Moment–curvature',
  nm_domain: 'N–M interaction domain',
  // Samme ordlyd som chippen i `ui.js` har i dag, slik at den lokale
  // `RUN_ALL_LABEL` der kan slettes uten at teksten på skjermen endrer seg.
  [RUN_ALL_ANALYSIS]: 'Run all',
});

export function analysisLabel(analysis) {
  return ANALYSIS_LABELS[analysis] || DASH;
}

export const SECTION_TYPE_LABELS = Object.freeze({
  beam: 'Beam',
  slab: 'Slab (per metre width)',
  custom: 'Custom section (polygon with holes)',
});

export function sectionTypeLabel(type) {
  return SECTION_TYPE_LABELS[type] || DASH;
}

/**
 * Arbeidsdiagramnavnene hentes fra `materials.js` sine lister i stedet for å
 * skrives av. To lister ville kunnet si ulike ting om samme `law`-verdi, og
 * rapporten er akkurat stedet der det ville stått uimotsagt.
 */
const LAW_LABELS = Object.freeze({
  ...Object.fromEntries(CONCRETE_LAWS.map((l) => [l.value, l.label])),
  ...Object.fromEntries(STEEL_LAWS.map((l) => [l.value, l.label])),
});

export function lawLabel(value) {
  return LAW_LABELS[value] || (value ? String(value) : DASH);
}

/**
 * Hvilken KANT som er i trykk for den analyserte retningen.
 *
 * Dette er ikke pynt: `bending.eps_c_top` er tøyningen ved TRYKKANTEN for den
 * analyserte retningen (plan §5.2), og for støttemoment (θ = π) er det
 * UNDERKANTEN. Skriver rapporten «top face» ukritisk, står det feil kant ved
 * riktig tall — den typen feil ingen oppdager fordi tallet stemmer.
 */
export function compressionEdgeLabel(theta) {
  const t = toNum(theta);
  if (t === null) return DASH;
  return Math.abs(Math.cos(t)) < 1e-9 ? 'compression face' : Math.cos(t) >= 0 ? 'top face' : 'bottom face';
}

/** Motsatt kant av `compressionEdgeLabel`. */
export function tensionEdgeLabel(theta) {
  const c = compressionEdgeLabel(theta);
  if (c === 'top face') return 'bottom face';
  if (c === 'bottom face') return 'top face';
  return c;
}

/* ================================================================== *
 * Oppslag i resultatet
 * ================================================================== */

/**
 * Analysens egen blokk (`bending` | `moment_curvature` | `nm_domain`).
 *
 * «KJØR ALLE» HAR INGEN EGEN BLOKK (endringsrunde 5 §D). `analysis: 'all'` er
 * en KLIENTSIDE-analyse: `solver-client.js` kjører de lovlige analysene etter
 * hverandre og legger hver motorblokk under sitt eget navn, med `primary` som
 * peker på KAPASITETSanalysen (`nm_domain` når en kombinasjon har aksialkraft,
 * ellers `bending`). `result.all` finnes altså ikke, og uten denne grenen
 * ville funksjonen returnert `null` — og hele resultatpanelet og rapporten
 * ville vist tankestrek for en kjøring som faktisk har alle tallene.
 *
 * REGELEN STÅR BARE HER (plan §D). `headlineUtilisation`, `momentCapacity`,
 * `failureState`, `allCombinations`, `governingCombo` og
 * `shearGoverningCombo` går alle gjennom denne ene funksjonen og arver den.
 * Skrives regelen av ett sted til, er det det stedet som blir stående igjen
 * når «kjør alle» en dag får en fjerde blokk.
 *
 * EN BLOKK KAN MANGLE: feiler én analyse, leverer klienten de andre og setter
 * en `run_all_partial`-advarsel. Da kan `result[result.primary]` være
 * `undefined`, og vi faller tilbake på `RUN_ALL_BLOCK_ORDER` i stedet for å
 * kaste eller å svare `null` mens det fortsatt finnes tall å vise.
 */
export function analysisBlock(result) {
  if (!result || !result.analysis) return null;
  if (result.analysis === RUN_ALL_ANALYSIS) {
    for (const key of [result.primary, ...RUN_ALL_BLOCK_ORDER]) {
      if (key && result[key]) return result[key];
    }
    return null;
  }
  return result[result.analysis] || null;
}

/** Verdien av `state.resultView` som betyr «verste av alle kombinasjoner». */
export const RESULT_VIEW_ENVELOPE = 'envelope';

/**
 * SEKSJON 6 SETT GJENNOM ÉN LASTKOMBINASJON I STEDET FOR GJENNOM ENVELOPEN.
 *
 * Seksjonen har alltid vært en envelope, og per grensetilstand hver for seg:
 * MÅLT med tre rader der den aktive var den minste (C1 η 0,29) kom bøyningen
 * fra C2 (η 0,92) og skjæret fra C3 (η 0,87). Det er riktig som standardsvar —
 * det er slik man ser med én gang om snittet holder — men man må også kunne gå
 * inn i én rad og se den alene.
 *
 * INGEN NY BEREGNING. Hvert toppnivåfelt i analyseblokka finnes allerede per
 * rad: `M_Rd`, `x`, `x_over_d`, `failure_mode`, `eps_a`, `eps_c_top`,
 * `eps_s_max`, `chi_y`, `utilisation`, `layers` og `shear`. Toppnivået ER en
 * kopi av den dimensjonerende raden. Å bytte visning er derfor et OPPSLAG i et
 * svar vi allerede har, ikke en ny kjøring — og derfor skal det heller aldri gå
 * gjennom `invalidate()`: ingenting resultatet ble regnet for har endret seg.
 *
 * DOMMEN KOMMER FRA MOTOREN, OGSÅ PER RAD. `bending_ok`/`shear_ok` ligger på
 * raden fordi terskelen (η ≤ 1,0 uten toleranse) og definisjonsmengden er valg
 * med en historie i `engine.py`. Å gjenta dem her ville vært to kilder til den
 * samme dommen.
 *
 * Returnerer resultatet UENDRET når visningen er envelopen, eller når raden
 * ikke finnes — en slettet rad skal gi envelopen, ikke en tom seksjon.
 *
 * @param {object} result motorens svar
 * @param {string} view `RESULT_VIEW_ENVELOPE` eller en kombinasjons-id
 */
export function withResultView(result, view) {
  if (!result || !view || view === RESULT_VIEW_ENVELOPE) return result;
  const block = analysisBlock(result);
  if (!block || !Array.isArray(block.combinations)) return result;
  const row = block.combinations.find((c) => c.id === view);
  if (!row) return result;

  // Feltene toppnivået har som en kopi av den dimensjonerende raden. Listet
  // eksplisitt og ikke spredt med `...row`: raden har også felt som IKKE hører
  // hjemme på toppnivå (`id`, `name`, `type`, `checked`, `theta`), og et
  // toppnivå som plutselig bærer en `id` ville sett ut som noe annet enn det er.
  const projected = { ...block, governing: row.id, shear_governing: row.id };
  for (const key of [
    'M_Ed', 'M_Rd', 'N_Ed', 'x', 'x_over_d', 'failure_mode',
    'eps_a', 'eps_c_top', 'eps_s_max', 'chi_y', 'utilisation', 'layers',
  ]) {
    if (row[key] !== undefined) projected[key] = row[key];
  }

  const out = { ...result, [analysisKey(result)]: projected };
  if (result.bending && result.bending === block) out.bending = projected;

  // Dommen: radens egen, fra motoren. `undefined` (en eldre fixtur uten
  // per-rad-verdikt) lar envelopens stå — bedre en dom som gjelder for mye enn
  // ingen dom i det hele tatt.
  out.checks = { ...(result.checks || {}) };
  if (row.bending_ok !== undefined) out.checks.bending_ok = row.bending_ok;
  if (row.shear_ok !== undefined) out.checks.shear_ok = row.shear_ok;

  // BRUKSGRENSEN: bare raden selv, og bare hvis den ER en bruksgrenserad. En
  // ULS-rad har ingen rissvidde, og da skal rissviddelinja være borte — ikke
  // stå igjen med envelopens tall under et radnavn den ikke gjelder for.
  if (result.sls && Array.isArray(result.sls.rows)) {
    const slsRow = result.sls.rows.find((r) => r.id === view);
    out.sls = {
      ...result.sls,
      rows: slsRow ? [slsRow] : [],
      checks: slsRow ? slsRowChecks(slsRow) : {},
    };
  }
  return out;
}

/** Nøkkelen analysens blokk ligger under (`bending`, `moment_curvature`, …). */
function analysisKey(result) {
  if (result.analysis === RUN_ALL_ANALYSIS) {
    for (const key of [result.primary, ...RUN_ALL_BLOCK_ORDER]) {
      if (key && result[key]) return key;
    }
  }
  return result.analysis;
}

/**
 * `sls.checks` for ÉN rad, bygget av radens EGNE `ok`-felt.
 *
 * Ikke utledet av tall: `crack.ok`, `stress.sigma_c_ok` og `stress.sigma_s_ok`
 * er motorens egne treverdige svar for nettopp denne raden. Her flyttes de bare
 * dit `slsCheckRows()` leter.
 */
function slsRowChecks(row) {
  const st = row.stress || {};
  const out = {};
  if (st.sigma_c_ok !== undefined) {
    out[row.type === 'quasi_permanent' ? 'sigma_c_qp_ok' : 'sigma_c_char_ok'] = st.sigma_c_ok;
  }
  if (st.sigma_s_ok !== undefined && row.type !== 'quasi_permanent') {
    out.sigma_s_char_ok = st.sigma_s_ok;
  }
  if (row.crack && row.crack.ok !== undefined) out.crack_width_ok = row.crack.ok;
  return out;
}

/**
 * Hovedtallet: den VERTIKALE utnyttelsen, `M_Ed / M_Rd(N_Ed)`. Identisk i alle
 * tre analysene (plan §5.2), og derfor hentet fra analysens egen blokk uten
 * noen omregning.
 */
export function headlineUtilisation(result) {
  return toNum(analysisBlock(result)?.utilisation);
}

/**
 * Blokka som bærer BRUDDTILSTANDEN: `eps_a`, `chi_y`, `x`, `x_over_d`,
 * `eps_c_top`, `eps_s_max`, `failure_mode` og `layers`.
 *
 * HVORFOR DETTE IKKE ER `result.bending`
 * `nm_domain` bærer nå de samme åtte feltene, med NØYAKTIG samme nøkkelnavn,
 * for tilstanden ved `N_Ed`. Slo rapporten opp i `result.bending` direkte,
 * ville hele tøyningsplanet forsvunnet fra M–N-rapporten uten at noe feilet —
 * kapittel 5 ville bare vært kortere. `failure_mode` brukes som markør fordi
 * det er feltet som finnes hvis og bare hvis blokka faktisk beskriver et
 * bruddplan.
 *
 * MERK at feltene i `nm_domain` gjelder tilstanden ved `N_Ed`, ikke et
 * vilkårlig punkt på omhyllingen. Se `failureStateIsAtNEd()` — rapporten skal
 * si det der tallene vises, ellers er de misvisende.
 */
export function failureState(result) {
  const blk = analysisBlock(result);
  if (blk && blk.failure_mode !== undefined) return blk;
  if (result?.bending?.failure_mode !== undefined) return result.bending;
  return null;
}

/**
 * Sant når bruddtilstanden hører til en omhylling og derfor MÅ merkes med at
 * den gjelder ved `N_Ed`. For `bending` er det selvsagt og trenger ingen
 * påminnelse; for `nm_domain` er det tvert imot det leseren lett tar feil av,
 * fordi resten av blokka beskriver 69 andre punkter.
 */
export function failureStateIsAtNEd(result) {
  // MARKEREN ER BLOKKA, IKKE ANALYSENAVNET (endringsrunde 5 §D). Med
  // `analysis: 'all'` er navnet 'all' selv om tallene kommer fra
  // `nm_domain`-blokka, og en test mot analysenavnet ville droppet nettopp
  // den merknaden som sier at tallene gjelder ett punkt og ikke hele
  // omhyllingen — riktige tall uten forbeholdet de trenger.
  const fs = failureState(result);
  return fs !== null && fs === result?.nm_domain;
}

/**
 * Momentkapasiteten, uansett analyse. `nm_domain` bærer den som `M_Rd_at_N`
 * fordi den kommer fra et eget bøyekall ved `N_Ed` — samme tall, annet navn.
 */
export function momentCapacity(result) {
  const b = analysisBlock(result);
  if (!b) return null;
  return toNum(b.M_Rd !== undefined ? b.M_Rd : b.M_Rd_at_N);
}

/** Dimensjonerende moment slik analysen så det (Nmm, størrelse). */
export function designMoment(result) {
  return toNum(analysisBlock(result)?.M_Ed);
}

/**
 * ALLE lastkombinasjonene analysen ble kjørt mot (endringsrunde 2, §4.3), i
 * den rekkefølgen motoren ga dem. Tom array når blokka ikke bærer feltet
 * (eldre fixtur, eller en test som bevisst strippet det).
 */
export function allCombinations(result) {
  const blk = analysisBlock(result);
  return Array.isArray(blk?.combinations) ? blk.combinations : [];
}

/**
 * Kombinasjonen som STYRER toppnivåfeltene i analyseblokka (plan §4.3).
 * `null` når blokka ikke har `governing` (eldre fixtur) eller når INGEN
 * kombinasjon var innenfor [N_min, N_max] — da er toppnivåfeltene hentet fra
 * den FØRSTE kombinasjonen i stedet, men ingen er «governing».
 */
export function governingCombo(result) {
  const blk = analysisBlock(result);
  const id = blk?.governing;
  if (id === undefined || id === null) return null;
  return allCombinations(result).find((c) => c.id === id) || null;
}

/**
 * Visningsnavnet for en kombinasjon: navnet hvis satt, ellers id-en. Samme
 * regel som `charts.js` sin `nmDomainSvg` bruker på lastpunktene (plan §7) —
 * én kilde til «hva kaller vi denne raden», ikke to formuleringer av det.
 */
export function comboLabel(combo) {
  if (!combo) return DASH;
  const name = String(combo.name || '').trim();
  return name || String(combo.id || '') || DASH;
}

/**
 * Kombinasjonen som styrer SKJÆR (`<analyse>.shear_governing`, plan §4.3) —
 * et EGET, uavhengig valg fra `governing`: en rad med stor `V_Ed` og lite
 * `M_Ed` kan styre skjær uten i nærheten av å styre bøying. `null` når ingen
 * kombinasjon fikk `shear.evaluated: true` (eldre fixtur uten
 * `section.shear` i payloaden, eller alle utenfor trykkstavens gyldige
 * aksialintervall).
 */
export function shearGoverningCombo(result) {
  const blk = analysisBlock(result);
  const id = blk?.shear_governing;
  if (id === undefined || id === null) return null;
  return allCombinations(result).find((c) => c.id === id) || null;
}

/** η_V for den skjær-dimensjonerende kombinasjonen, eller `null`. */
export function shearHeadlineUtilisation(result) {
  return toNum(shearGoverningCombo(result)?.shear?.utilisation);
}

/**
 * Merkelappen på skjærmerket. STÅR ALENE, ved siden av `HEADLINE_UTILISATION_LABEL`
 * — de to slås ALDRI sammen til ett tall (plan §4.3): samme snitt skal aldri
 * vise to ulike η under samme navn.
 */
export const SHEAR_UTILISATION_LABEL = 'η_V = V_Ed / V_Rd';

/** `governing_mode` fra skjærresultatet (plan §4.2), engelsk. */
export const SHEAR_GOVERNING_MODE_LABELS = Object.freeze({
  no_stirrups: 'No stirrups — V_Rd = V_Rd,c',
  stirrups: 'Stirrups govern — V_Rd = V_Rd,s',
  strut_crushing: 'Strut crushing governs — V_Rd = V_Rd,max',
});

export function shearGoverningModeLabel(mode) {
  return SHEAR_GOVERNING_MODE_LABELS[mode] || (mode ? `Unknown mode ("${mode}")` : DASH);
}

/* ------------------------------------------------------------------ *
 * Flere bøylerader (v6, sak #102)
 *
 * Motoren sender `shear.rows` BARE i radmodus (mer enn én bøylerad, eller en rad
 * med `kind`/`leg_y`). Alt under spør derfor først `shearRowsMode`, og et gammelt
 * svar går den gamle veien uten en eneste ny linje — skjermen og papiret for et
 * enkelt snitt skal se ut akkurat som før.
 * ------------------------------------------------------------------ */

/** Har skjærsvaret rad-for-rad-tall? */
export function shearRowsMode(sh) {
  return Array.isArray(sh?.rows);
}

/** Bøyletypene, engelsk. Ett sted, så skjema, figur, panel og rapport bruker samme ord. */
export const STIRRUP_KIND_LABELS = Object.freeze({
  outer: 'Outer',
  inner: 'Inner',
  link: 'Link',
});

export function stirrupKindLabel(kind) {
  return STIRRUP_KIND_LABELS[kind] || (kind ? String(kind) : DASH);
}

/**
 * Én linje per bøylerad: radens bidrag til V_Rd,s og om den telles.
 *
 * Ø og antall bein kommer fra TILSTANDEN (`stirrups`, slått opp på id) — motoren
 * sender dem ikke tilbake, og raden er ellers uleselig for den som skal kontrollere
 * A_sw/s for hånd. Mangler raden i tilstanden (resultatet er eldre enn skjemaet),
 * står det tankestrek, ikke et gjettet tall.
 *
 * `status`: `'counted'`, `'not_counted'` (s > s_l,max mens en annen rad holder —
 * raden er holdt utenfor) eller `'counted_over_sl'` (ingen rad holder s_l,max, alle
 * telles og kontrollen feiler).
 */
export function shearRowLines(sh, stirrups = []) {
  if (!shearRowsMode(sh)) return [];
  const byId = new Map((stirrups || []).map((st) => [st && st.id, st]));
  return sh.rows.map((row) => {
    const st = byId.get(row.id) || null;
    const counted = row.counted === true;
    const status = !counted ? 'not_counted' : row.sl_ok === false ? 'counted_over_sl' : 'counted';
    return {
      id: String(row.id ?? ''),
      kind: row.kind || null,
      kindLabel: stirrupKindLabel(row.kind),
      dia: toNum(st?.dia),
      legs: toNum(st?.legs),
      spacing: toNum(row.spacing),
      fywk: toNum(st?.fywk),
      fywd: toNum(row.fywd),
      asw_s: toNum(row.asw_s),
      V_Rd_s: toNum(row.V_Rd_s),
      counted,
      sl_ok: row.sl_ok === true,
      status,
      statusText: status === 'not_counted'
        ? 'not counted (s > s_l,max)'
        : status === 'counted_over_sl' ? 'counted, s > s_l,max' : 'counted',
    };
  });
}

/**
 * Kolonnene i bøyleradtabellen — ÉN definisjon for skjermen og papiret.
 *
 * Før hadde skjermen «Ø16 c/c 150 · 2 legs» i én celle, A_sw/s med tre desimaler,
 * f_ywd uten desimal og statusen bare når raden IKKE telles, mens rapporten hadde
 * egne kolonner, fire desimaler, f_ywd med én desimal og «(not counted)» to steder.
 * Samme rad ga altså «435» på skjermen og «434.8» på papiret. Nå bygger begge
 * tabellene av `SHEAR_ROW_COLUMNS` og `shearRowCells`, og kan ikke gli fra hverandre.
 *
 * `label` er ren tekst (rapporten), `html` er overskriften med senket skrift
 * (skjermen). `num` sier at kolonnen er et tall og høyrestilles.
 */
export const SHEAR_ROW_COLUMNS = Object.freeze([
  { key: 'id', label: 'Row', html: 'Row', num: false },
  { key: 'kind', label: 'Type', html: 'Type', num: false },
  { key: 'dia', label: 'Ø', html: 'Ø', num: false },
  { key: 'spacing', label: 'c/c [mm]', html: 'c/c [mm]', num: true },
  { key: 'legs', label: 'Legs', html: 'Legs', num: true },
  { key: 'asw_s', label: 'A_sw/s [mm²/mm]', html: 'A<sub>sw</sub>/s [mm²/mm]', num: true },
  { key: 'fywd', label: 'f_ywd [MPa]', html: 'f<sub>ywd</sub> [MPa]', num: true },
  { key: 'V_Rd_s', label: 'V_Rd,s,i [kN]', html: 'V<sub>Rd,s,i</sub> [kN]', num: true },
  { key: 'status', label: 'In V_Rd,s', html: 'In V<sub>Rd,s</sub>', num: false },
]);

/**
 * Cellene til én linje fra `shearRowLines`, i `SHEAR_ROW_COLUMNS`-rekkefølge, som REN
 * TEKST (kalleren escaper). Statusen står alltid — også «counted» — så en leser ser at
 * raden er vurdert, ikke bare at den mangler en merknad.
 */
export function shearRowCells(l) {
  return [
    l.id,
    l.kindLabel,
    l.dia === null ? DASH : `Ø${fmtNumber(l.dia, 0)}`,
    fmtNumber(l.spacing, 0),
    l.legs === null ? DASH : fmtNumber(l.legs, 0),
    fmtNumber(l.asw_s, 3),
    fmtNumber(l.fywd, 1),
    fmtForceKN(l.V_Rd_s),
    l.statusText,
  ];
}

/**
 * Hva `s` (jernavstanden i EC2 7.3.4(3)) bygger på når en delt platerad har flere
 * striper (`crack.bar_spacing_basis`, v6). Tom streng for alt annet — et gammelt svar
 * får ingen ny linje. Fletting er en ANTAKELSE motoren gjør; den skal stå der s står.
 */
export function crackSpacingNote(c = {}) {
  switch (c && c.bar_spacing_basis) {
    case 'staggered_equal':
      return 's = c/c ÷ 2 — assumes the two groups (same c/c) are perfectly staggered.';
    case 'min_unequal':
      return 's = the smaller c/c of the two groups — with unequal c/c the stagger is unknown.';
    case 'bounds': {
      const lo = toNum(c.bar_spacing_lower);
      return `s lies between ${lo === null ? DASH : fmtNumber(lo, 1)} (evenly staggered) and ${fmtNumber(c.bar_spacing, 1)} mm; `
        + (c.sr_max_branch_from_bounds
          ? 'the bounds straddle 5(c+φ/2), so the larger s_r,max is used.'
          : 'both bounds give the same s_r,max branch.');
    }
    default:
      return '';
  }
}

/** Har radene ULIK f_ywd? Da er minimumskontrollen kraftekvivalent og skal vises slik. */
export function shearMixedFywk(sh) {
  if (!shearRowsMode(sh)) return false;
  const vals = sh.rows.map((r) => toNum(r.fywd)).filter((v) => v !== null);
  return vals.some((v) => Math.abs(v - vals[0]) > 1e-9);
}

/**
 * Detaljeringskontrollene radmodus legger til, som `{key, label, left, right, unit, ok}`:
 *
 *  - `st`: største tverravstand mellom nabobein mot `s_t,max` (EC2 9.2.2(8)).
 *  - `asw_force`: minimumsarmeringen i kraftform, `Σ A_sw/s·f_ywk ≥ 0,08·√f_ck·b_w`
 *    [N/mm] — BARE når f_ywk er blandet. Med én stålkvalitet er den den samme
 *    kontrollen som `A_sw/s ≥ A_sw/s,min`, og to linjer for én påstand er én for mye.
 *
 * `ok` er `null` når et av tallene mangler — ubesvart, ikke bestått.
 */
export function shearDetailingRows(sh) {
  if (!shearRowsMode(sh)) return [];
  const cmp = (a, b, le) => (a === null || b === null ? null : le ? a <= b + 1e-9 : a >= b - 1e-9);
  const out = [];
  const st = toNum(sh.st_actual);
  const stMax = toNum(sh.st_max);
  out.push({
    // Motoren måler s_t i den TETTESTE bøyleserien (`_stirrup_st_actual`): beina til
    // rader med større c/c står ikke i hvert snitt og tetter ikke gapet. Uten merknaden
    // ser det ut som en binder c300 «burde» ha hjulpet på s_t for en ytre bøyle c150.
    // s_t (EC2 9.2.2(8)) som motoren og `section.js: stirrupStActual` måler den: den tetteste
    // serien (minst c/c blant radene som teller) pluss ALLTID den ytre bøylens to ytterbein.
    key: 'st', label: 's_t, largest leg spacing ≤ s_t,max (densest c/c series plus the outer stirrup’s legs; rows at a larger c/c are not counted)',
    left: st, right: stMax, unit: 'mm',
    decimals: 0, ok: cmp(st, stMax, true),
  });
  if (shearMixedFywk(sh)) {
    // BLANDET f_ywk: rå Σ A_sw/s kan ikke sammenliknes med A_sw/s,min (den er regnet
    // med én f_ywk). `asw_s_equiv` er summen omregnet til laveste f_ywk — DEN kan
    // sammenliknes, og kontrollen er den samme som kraftformen under.
    const eq = toNum(sh.asw_s_equiv);
    const min = toNum(sh.asw_s_min);
    if (eq !== null) {
      out.push({
        key: 'asw_equiv', label: 'A_sw/s,equiv = Σ A_sw/s·f_ywk / f_ywk,min ≥ A_sw/s,min (mixed f_ywk)',
        left: eq, right: min, unit: 'mm²/mm', decimals: 3, ok: cmp(eq, min, false),
      });
    }
    const f = toNum(sh.asw_s_fywk);
    const fMin = toNum(sh.asw_s_fywk_min);
    out.push({
      key: 'asw_force', label: 'Σ A_sw/s·f_ywk ≥ 0.08·√f_ck·b_w (mixed f_ywk)', left: f, right: fMin,
      unit: 'N/mm', decimals: 1, ok: cmp(f, fMin, false),
    });
  }
  // EC2 9.2.2(4): lukkede bøyler skal bære minst β3·V_Ed (β3 = 0,5). Bare når en
  // binder TELLER — uten bindere er all skjærarmering lukket, og raden ville bare
  // gjentatt V_Rd,s. Samme regel som motorens `_link_share_check`: kravet gjelder når
  // V_Ed > V_Rd,c; ellers er det oppfylt.
  const closed = toNum(sh.V_Rd_s_closed);
  const hasLink = (sh.rows || []).some((r) => r && r.counted && r.kind === 'link');
  if (hasLink && closed !== null) {
    const vEd = toNum(sh.V_Ed);
    const vRdc = toNum(sh.V_Rd_c);
    const need = vEd === null ? null : 0.5 * vEd;
    const notRequired = vEd !== null && vRdc !== null && vEd <= vRdc;
    out.push({
      key: 'closed_share',
      label: `Closed stirrups V_Rd,s,closed ≥ 0.5·V_Ed (EC2 9.2.2(4))${notRequired ? ' — not required, V_Ed ≤ V_Rd,c' : ''}`,
      left: closed / 1e3, right: need === null ? null : need / 1e3, unit: 'kN', decimals: 1,
      ok: notRequired ? true : cmp(closed / 1e3, need === null ? null : need / 1e3, false),
    });
  }
  return out;
}

/**
 * Er resultatet brukbart? `ok: false` sendes som et gyldig `result` fra
 * workeren (plan §3.3) — `axial_out_of_range` er et svar brukeren skal se, og
 * skal derfor ikke behandles som en krasj her heller.
 */
export function isUsable(result) {
  return Boolean(result && result.ok);
}

/* ================================================================== *
 * SLS — EC2 7.2 (spenningsbegrensning) og 7.3.4 (rissvidde)
 * global-devspecs/concrete_section_calculator-sls.md §4, §6, §14
 *
 * HVORFOR EN EGEN SEKSJON HER OG IKKE I `CODE_MESSAGES`
 * `result.sls.rows[i].state_reason`/`crack_reason` og `crack.ok_reason` er
 * IKKE motorens `warnings`-koder (`ENGINE_CODES` over) — de er grunnkoder på
 * ETT FELT i én rad, aldri en hendelse i `result.warnings`. Blander vi de to
 * tabellene, kan en rissvidde-grunnkode ved et uhell slå ut som «Unspecified
 * message from the calculation engine» i STEDET for varselteksten, eller
 * omvendt. Én tabell, én betydning.
 *
 * INGEN PROSA FRA EC2 ER GJENGITT (spec §14). Etikettene og forklaringene
 * under er formulert av oss; punktreferansen er en HENVISNING (fakta), ikke
 * et sitat.
 * ================================================================== */

/** Radtypene SLS faktisk bærer (spec §1.5). `uls`-rader kommer aldri hit. */
export const SLS_ROW_TYPE_LABELS = Object.freeze({
  characteristic: 'Characteristic',
  quasi_permanent: 'Quasi-permanent',
});

export function slsRowTypeLabel(type) {
  return SLS_ROW_TYPE_LABELS[type] || DASH;
}

/**
 * `sls.checks`-nøklene, i den rekkefølgen spec §4 lister dem — betong under
 * karakteristisk last, stål under karakteristisk last, betong VED PÅFØRING
 * under tilnærmet permanent last, rissvidde. Etikettene er de spec §4 selv
 * gir (våre egne ord, med punktreferanse — ikke standardens tekst).
 */
export const SLS_CHECK_ORDER = Object.freeze([
  'sigma_c_char_ok',
  'sigma_s_char_ok',
  'sigma_c_qp_ok',
  'crack_width_ok',
]);

export const SLS_CHECK_LABELS = Object.freeze({
  sigma_c_char_ok: 'Concrete stress under characteristic load ≤ k·f_ck (EC2 7.2(2))',
  sigma_s_char_ok: 'Reinforcement stress under characteristic load ≤ k·f_yk (EC2 7.2(5))',
  sigma_c_qp_ok:
    'Concrete stress at first loading under quasi-permanent load ≤ k·f_ck — the ' +
    'condition for treating creep as linear (EC2 7.2(3))',
  crack_width_ok: 'Crack width w_k ≤ w_max (EC2 7.3.4)',
});

/**
 * `sls.checks`/`sls.not_applicable` → én radliste, ferdig sortert.
 *
 * IKKE `checkRows()` (over). Den gjør en MANGLENDE nøkkel til `null` —
 * riktig for `result.checks`, der en nøkkel alltid gjelder. I `sls.checks`
 * betyr en manglende nøkkel derimot «gjelder ikke for disse radene», og
 * grunnen står i `sls.not_applicable` (spec §4). Kjørte denne gjennom
 * `checkRows()`, ville hver `not_applicable`-linje vist en tankestrek som om
 * den var ubesvart — nøyaktig den forvekslingen §2.1 i spec-en advarer mot
 * for `sigma_c_char_ok = null` mot `not_applicable`.
 *
 * @param {object} sls  `result.sls`
 * @returns {Array<{key, label, ok, text, applicable, reason}>}
 */
export function slsCheckRows(sls = {}) {
  const checks = sls.checks || {};
  const notApplicable = sls.not_applicable || {};
  const out = [];
  for (const key of SLS_CHECK_ORDER) {
    if (Object.prototype.hasOwnProperty.call(checks, key)) {
      const ok = checks[key];
      out.push({ key, label: SLS_CHECK_LABELS[key], ok, text: checkText(ok), applicable: true, reason: '' });
    } else if (Object.prototype.hasOwnProperty.call(notApplicable, key)) {
      out.push({
        key, label: SLS_CHECK_LABELS[key], ok: null, text: '', applicable: false,
        reason: String(notApplicable[key] || ''),
      });
    }
  }
  return out;
}

/**
 * ÉN LINJE PER GRENSETILSTAND SOM FAKTISK BLE KONTROLLERT.
 *
 * Toppkortet viste før alt om hverandre i én brytende rad — η, M_Rd, bruddform,
 * skjærmerke, status — og rissvidden lå 1 285 px lenger ned i et eget kapittel.
 * Et snitt har flere grenser, og de er sidestilte: bøyning, skjær, rissvidde,
 * spenning. Hver av dem er ETT spørsmål med ETT svar, og da skal de stå som
 * like linjer under hverandre.
 *
 * DEN SOM IKKE GJELDER, VISES IKKE. Ingen skjærkraft ⇒ ingen skjærlinje; ingen
 * bruksgrenserad ⇒ ingen rissviddelinje. En tom rad med tankestreker er støy
 * som ser ut som et svar som mangler.
 *
 * Bygget HER og ikke i `ui.js`, fordi rapporten trenger nøyaktig den samme
 * lista. Skjærtabellen i denne modulen er allerede bygget to steder med 16 mot
 * 17 rader og ulike desimaler — den feilen skal ikke gjentas for denne.
 *
 * @returns {{key, label, left, right, unit, eta, ok}[]}
 */
export function limitStateRows(result = {}) {
  const block = analysisBlock(result) || {};
  const bending = result.bending || block;
  const rows = [];

  /**
   * HVILKEN RAD GAV DETTE TALLET.
   *
   * Linjene ER en envelope, og per grensetilstand hver for seg. MÅLT med tre
   * rader der den aktive var den minste (C1 η 0,29): bøyningslinja kom fra C2
   * (η 0,92) og skjærlinja fra C3 (η 0,87) — to ulike rader, ingen av dem den
   * aktive. Uten navnet kan leseren verken se at det er en envelope, eller
   * hvilken kombinasjon hen skal gå tilbake til for å se nærmere på det verste.
   */
  const comboRef = (id) => {
    if (id === null || id === undefined) return null;
    const c = allCombinations(result).find((x) => x.id === id);
    return { id, name: c?.name || id };
  };

  const mRd = toNum(bending.M_Rd);
  if (mRd !== null) {
    // `M_Ed` fra den DIMENSJONERENDE raden, ikke fra blokka: blokkas eget felt er
    // 0 i et M–N-svar, og et «M_Ed = 0» ved siden av en kapasitet er et tall som
    // ikke svarer på noe.
    const govRow = allCombinations(result).find((c) => c.id === bending.governing);
    rows.push({
      key: 'bending',
      label: 'Bending',
      left: 'M_Ed', leftValue: toNum(govRow?.M_Ed ?? bending.M_Ed),
      right: 'M_Rd', rightValue: mRd,
      unit: 'kNm', scale: 1e6, decimals: 1,
      eta: toNum(bending.utilisation),
      ok: result.checks ? result.checks.bending_ok : null,
      combo: comboRef(bending.governing ?? null),
    });
  }

  // `V_Ed > 0` og ikke bare «det finnes en V_Rd»: kapasiteten regnes uansett, men
  // uten en skjærkraft er det ingenting å kontrollere, og en linje med η = 0 ser
  // ut som et svar på et spørsmål ingen stilte.
  const shear = shearGoverningCombo(result)?.shear;
  if (shear && toNum(shear.V_Rd) !== null && toNum(shear.V_Ed) > 0) {
    rows.push({
      key: 'shear',
      label: 'Shear',
      left: 'V_Ed', leftValue: toNum(shear.V_Ed),
      right: 'V_Rd', rightValue: toNum(shear.V_Rd),
      unit: 'kN', scale: 1e3, decimals: 1,
      eta: toNum(shear.utilisation),
      ok: result.checks ? result.checks.shear_ok : null,
      combo: comboRef(shearGoverningCombo(result)?.id ?? null),
    });
  }

  // GATER PAA `w_k`, IKKE PAA `w_max`. En eksponeringsklasse uten anbefalt grense
  // (XD3 i tabellen modulen bruker) ga `w_max = null`, og da forsvant hele linja
  // -- samtidig som «Overall assessment» sto paa `null` fordi `crack_width_ok`
  // var ubesvart. MAALT paa XD3-plata: `w_k = 0,13886 mm` regnet og vist
  // ingensteds, med fire groenne linjer over en samlet vurdering uten grunn.
  //
  // «Den som ikke gjelder, vises ikke» var kravet, og en REGNET rissvidde
  // gjelder. Det er grensa som mangler, og da staar det en tankestrek der
  // grensa skulle vaert -- samme sprak som `slsSummarySuffix` allerede bruker.
  const worst = slsHeadlineCrack(result);
  if (worst && toNum(worst.w_k) !== null) {
    rows.push({
      key: 'crack',
      label: 'Crack width',
      left: 'w_k', leftValue: toNum(worst.w_k),
      right: 'w_max', rightValue: toNum(worst.w_max),
      unit: 'mm', scale: 1, decimals: 3, rightDecimals: 2,
      eta: toNum(worst.utilisation),
      ok: result.sls ? result.sls.checks?.crack_width_ok ?? null : null,
      combo: worst.id === null ? null : { id: worst.id, name: worst.name },
    });
  }

  const stress = worstStressRow(result);
  if (stress) rows.push(stress);
  return rows;
}

/** Den SLS-raden som har den største spenningsutnyttelsen, eller `null`. */
function worstStressRow(result) {
  const sls = result.sls;
  if (!sls || !Array.isArray(sls.rows)) return null;
  let best = null;
  for (const row of sls.rows) {
    const st = row.stress;
    if (!st) continue;
    for (const [which, util, val, lim, ok] of [
      ['σ_c', st.sigma_c_util, st.sigma_c, st.sigma_c_limit, st.sigma_c_ok],
      ['σ_s', st.sigma_s_util, st.sigma_s, st.sigma_s_limit, st.sigma_s_ok],
    ]) {
      const u = toNum(util);
      if (u === null || typeof ok !== 'boolean') continue;
      if (!best || u > best.eta) {
        best = {
          key: 'stress', label: 'Stress (EC2 7.2)',
          combo: { id: row.id ?? null, name: row.name || row.id || '' },
          left: which, leftValue: Math.abs(toNum(val)),
          right: 'limit', rightValue: Math.abs(toNum(lim)),
          unit: 'MPa', scale: 1, decimals: 1, eta: u, ok,
        };
      }
    }
  }
  return best;
}

/**
 * Grunnkodene motoren kan sette på ETT SLS-felt (spec §3.5, §11) — IKKE
 * varselkoder. To kilder samlet i én tabell: `state_reason`/`crack_reason`
 * (spec §1.2/§3.5, ni koder) og `w_max_reason`/`crack.ok_reason` (spec §2.1/
 * §3.5, to koder til). Rekkefølgen har ingen betydning; testen under påstår
 * at listen er UTTØMMENDE for det motoren faktisk emitterer (spec §4: «Den
 * engelske teksten bor i results.js ... en test skal påstå at hver kode
 * motoren kan emittere ... har en tekst, og at ingen tekst finnes uten en
 * kode»).
 */
export const SLS_REASON_CODES = Object.freeze([
  'uncracked',
  'not_quasi_permanent',
  'fully_in_tension',
  'no_equilibrium_cracked',
  'stresses_outside_elastic_range',
  'no_tension_reinforcement',
  'no_bonded_bars_in_effective_area',
  'no_tensile_stress_in_effective_area',
  'no_bar_spacing',
  'no_exposure_class',
  'no_crack_width_limit',
  'sigma_c_char_not_required',
  'sigma_s_limit_characteristic_only',
  // Kryp-avvisningene (materials.js:creepCoefficient). De er FOEDT I JS, ikke i
  // motoren, men de havner i nøyaktig de samme feltene og leses av den samme
  // `slsReasonText()` — så de hører hjemme i den samme tabellen. Uten dem skrev
  // skjermen «Unspecified reason from the calculation engine (code: …)», som er
  // galt to ganger: koden kom ikke fra motoren, og den ga ingen grunn.
  'creep_invalid_fck',
  'creep_invalid_h0',
  'creep_invalid_rh',
  'creep_invalid_t0',
  'creep_invalid_cement',
  'creep_life_not_after_loading',
]);

export const SLS_REASON_TEXT = Object.freeze({
  uncracked:
    'The section is uncracked: the tensile stress in the uncracked, transformed section ' +
    'does not exceed f_ct,eff (EC2 7.1(2)). There is no crack to size.',
  not_quasi_permanent:
    'Crack width is only assessed for a quasi-permanent load combination — a ' +
    'characteristic row answers the two stress limits instead.',
  fully_in_tension:
    'Both concrete faces are in tension in the uncracked state. A cross-section ' +
    'entirely in tension needs an effective tension zone per face rather than the ' +
    'single zone this assessment builds, and is outside its scope for now.',
  no_equilibrium_cracked:
    'No equilibrium was found for the cracked section with this reinforcement under ' +
    'this load. The linear cracked-section state cannot be answered for this row.',
  stresses_outside_elastic_range:
    'The linear-elastic model no longer holds: the reinforcement or the concrete has ' +
    'reached its strength in this state. A section already yielded or crushed under a ' +
    'service load cannot be described by a linear stress plane.',
  no_tension_reinforcement:
    'No reinforcement layer is in tension at this load, so there is no crack to size.',
  no_bonded_bars_in_effective_area:
    'No tension layer has its centroid inside the effective tension area A_c,eff, so no ' +
    'bar can be tied to the crack.',
  no_tensile_stress_in_effective_area:
    'The layers inside the effective tension area A_c,eff carry no tensile stress at ' +
    'this load.',
  no_bar_spacing:
    'None of the layers inside the effective tension area has a bar spacing to report ' +
    '— a layer with a single bar has no neighbour to measure to — so the crack spacing ' +
    'cannot be derived.',
  no_exposure_class:
    'No exposure class is selected, so no recommended crack width limit applies, and it ' +
    'is not known whether EC2 7.2(2) applies to the concrete stress either.',
  no_crack_width_limit:
    'The selected exposure class has no recommended crack width limit, and no manual ' +
    'value has been entered in its place.',
  sigma_c_char_not_required:
    'EC2 7.2(2) limits the concrete compressive stress under the characteristic ' +
    'combination only for the exposure classes where longitudinal cracking matters — ' +
    'XD, XF and XS. The stress is reported for this row, but no limit is imposed on it.',
  sigma_s_limit_characteristic_only:
    'EC2 7.2(5) limits the reinforcement stress under the characteristic combination, ' +
    'not the quasi-permanent one. The stress is reported here because it is what drives ' +
    'the crack width in EC2 eq. 7.9 — but no limit is imposed on it for this row.',
  creep_invalid_fck:
    'The creep coefficient needs a concrete strength to start from, and f_ck is not a ' +
    'positive number.',
  creep_invalid_h0:
    'The notional size h0 = 2·Ac/u could not be derived from the geometry, and no ' +
    'manual value was entered. Check the width and height of the section.',
  creep_invalid_rh:
    'The relative humidity must lie strictly between 0 and 100 %. At 100 % the ' +
    'humidity term of EC2 Annex B vanishes, and concrete under water creeps by a ' +
    'different model than the one in that annex.',
  creep_invalid_t0:
    'The age of the concrete at loading must be a positive number of days.',
  creep_invalid_cement:
    'The cement class must be S, N or R — EC2 (B.9) has an exponent for each of them ' +
    'and for nothing else.',
  creep_life_not_after_loading:
    'The service life must be LATER than the age at loading. At t = t0 the creep ' +
    'development factor is zero, so the answer would be a quasi-permanent check with ' +
    'no creep at all — almost always a typo rather than an intention.',
});

/**
 * Engelsk tekst for en SLS-grunnkode. Ukjent kode gir en plassholder MED
 * koden i — samme regel som `messageForCode()`, og for samme grunn: en kode
 * ingen har oversatt skal være synlig som nettopp det.
 */
export function slsReasonText(code) {
  const key = String(code || '').trim();
  if (Object.prototype.hasOwnProperty.call(SLS_REASON_TEXT, key)) return SLS_REASON_TEXT[key];
  return key ? `Unspecified reason from the calculation engine (code: "${key}").` : DASH;
}

/**
 * Den STYRENDE utnyttelsen for ÉN SLS-rad — den STØRSTE av utnyttelsene som
 * FAKTISK ble regnet for raden (betongtrykk, stålstrekk, rissvidde). `null`
 * når INGEN av dem kunne regnes — en rad uten et eneste svar skal ikke vises
 * som en rad med margin (samme regel som `utilisationStatus(null)`).
 *
 * Dette er en SEKUNDÆR, avledet størrelse for den ene sammendragslinja per
 * rad (spec §6.2: «type · M_Ed · σ_c · σ_s · w_k · w_max · η»). Den siterer
 * ALDRI et tall som ikke står i raden selv — den velger bare den største av
 * de tallene som allerede er der.
 */
export function slsRowUtilisation(row = {}) {
  const vals = [];
  // RETTET i runde 10 (K5): en utnyttelse teller BARE når den tilhørende
  // kontrollen faktisk felte en dom. σ_c/0,6·f_ck er et tall også for en
  // XC-klasse, men EC2 7.2(2) gjelder ikke der, og η er «den styrende
  // utnyttelsen av det som ble kontrollert». Uten denne regelen kunne radens
  // η være drevet av nøyaktig den grensa kontrollisten over den sier ikke
  // gjelder — samme tall, to svar.
  const push = (v, ok) => {
    if (typeof ok !== 'boolean') return;
    const n = toNum(v);
    if (n !== null) vals.push(n);
  };
  push(row.stress?.sigma_c_util, row.stress?.sigma_c_ok);
  push(row.stress?.sigma_s_util, row.stress?.sigma_s_ok);
  push(row.crack?.utilisation, row.crack?.ok);
  return vals.length ? Math.max(...vals) : null;
}

/**
 * Rissvidden som skal stå bakerst i `#res-summary` (spec §6.2): den STØRSTE
 * `w_k` blant SLS-radene som faktisk fikk en regnet rissvidde. `null` når
 * INGEN rad har en — da skal sammendraget ikke få noe ekstra i det hele
 * tatt («Er ingen rissvidde regnet, står det ingenting. Ikke mer.»).
 */
export function slsHeadlineCrack(result) {
  const rows = Array.isArray(result?.sls?.rows) ? result.sls.rows : [];
  let worst = null;
  for (const row of rows) {
    const wk = toNum(row?.crack?.w_k);
    if (wk === null) continue;
    // `utilisation` er med fordi grensetilstandslinja trenger den, og fordi den
    // er MOTORENS egen -- ikke `w_k/w_max` regnet om igjen her. To steder som
    // deler samme brøk er én for mye.
    if (worst === null || wk > worst.w_k) {
      // `id`/`name` er med fordi grensetilstandslinja skal kunne si HVILKEN rad
      // som gav den verste rissvidden. Uten det er envelopen usynlig: leseren
      // ser ett tall og kan ikke vite at det kom fra en annen rad enn den over.
      worst = {
        id: row.id ?? null,
        name: row.name || row.id || '',
        w_k: wk,
        w_max: toNum(row.crack.w_max),
        utilisation: toNum(row.crack.utilisation),
      };
    }
  }
  return worst;
}

/* ================================================================== *
 * Forspenning: stegtabellen (sak #84)
 * ================================================================== */

/** Stegnavnene slik de står i tabellen og rapporten. */
export const PRESTRESS_STAGE_LABELS = Object.freeze({
  transfer: 'Transfer t₀',
  long_term: 'Long term t∞',
  loaded: 'Loaded t∞',
});

/** Tapsleddene i EC2 5.10.6 lign. (5.46), i rekkefølgen tabellen viser dem. */
export const PRESTRESS_LOSS_TERMS = Object.freeze([
  ['d_sigma_el', 'Elastic shortening at transfer'],
  ['term_shrinkage', 'Shrinkage ε_cs·E_p / D'],
  ['term_creep', 'Creep α·φ·σ_c,QP / D'],
  ['term_relaxation', 'Relaxation 0.8·Δσ_pr / D'],
]);

/**
 * Stegtabellen som RENE DATA, ferdig formatert. ÉN kilde for både resultatkortet
 * (`ui.js:prestressSection`) og rapporten (`report.js`): tallene skal ikke kunne bli
 * avrundet forskjellig de to stedene.
 *
 * `[]` uten `result.prestress.stages` — kalleren viser da ingenting.
 * σ_p er per spennlag; med flere lag står de etter hverandre.
 *
 * @param {object|null} result
 * @returns {Array<{stage:string, label:string, M:string, dM:string, top:string,
 *   bottom:string, sigma_p:string, chi:string, state:string, uncracked:boolean,
 *   M_dec:string, M_cr:string, f_ct:string}>}
 */
export function prestressStageRows(result) {
  const stages = result?.prestress?.stages;
  if (!Array.isArray(stages)) return [];
  return stages.map((st) => {
    const base = PRESTRESS_STAGE_LABELS[st.stage] || st.stage;
    const label = st.stage === 'loaded'
      ? `${base} · ${st.combo_name || st.combo || ''}`.trim()
      : base;
    if (st.available === false) {
      // Review B2/F3: steget er IKKE regnet. Ingen tall — bare grunnen.
      return {
        stage: st.stage, label, available: false,
        M: fmtMomentKNm(st.M), dM: DASH, top: DASH, bottom: DASH, sigma_p: DASH, chi: DASH,
        uncracked: false, state: 'not available', f_ct: DASH, M_dec: DASH, M_cr: DASH,
        fibre: '', reason: st.reason_text || st.reason || '',
      };
    }
    return {
      available: true,
      reason: '',
      fibre: st.fibre || '',
      stage: st.stage,
      label,
      M: fmtMomentKNm(st.M),
      dM: st.stage === 'loaded' ? fmtMomentKNm(st.dM) : DASH,
      top: fmtStress(st.sigma_c_top, 2),
      bottom: fmtStress(st.sigma_c_bottom, 2),
      sigma_p: (st.tendons || []).map((t) => fmtStress(t.sigma_p, 1)).join(' / ') || DASH,
      chi: fmtCurvature(st.chi, 3),
      uncracked: st.uncracked === true,
      state: st.uncracked === true ? 'uncracked' : 'cracked',
      f_ct: fmtStress(st.f_ct, 2),
      M_dec: fmtMomentKNm(st.M_dec),
      M_cr: fmtMomentKNm(st.M_cr),
    };
  });
}

/**
 * Tapene per spennlag som rene data. `source: 'override'` gir bare totalen.
 * @returns {Array<{id:string, source:string, rows:Array<[string,string]>,
 *   total:string, sigma_p0:string, sigma_p_inf:string, note:string}>}
 */
export function prestressLossRows(result) {
  const losses = result?.prestress?.losses;
  if (!Array.isArray(losses)) return [];
  return losses.map((l) => {
    if (l.source === 'override') {
      return {
        id: l.id, source: l.source, rows: [],
        total: fmtStress(l.d_sigma_total, 1),
        sigma_p0: fmtStress(l.sigma_p0, 1), sigma_p_inf: fmtStress(l.sigma_p_inf, 1),
        note: 'σ_p after losses given directly (override); no loss terms computed.',
      };
    }
    return {
      id: l.id, source: l.source,
      rows: PRESTRESS_LOSS_TERMS.map(([k, name]) => [name, fmtStress(l[k], 1)]),
      total: fmtStress(l.d_sigma_total, 1),
      sigma_p0: fmtStress(l.sigma_p0, 1), sigma_p_inf: fmtStress(l.sigma_p_inf, 1),
      phi: fmtNumber(l.phi, 3),
      note: `EC2 5.10.6 (5.46): φ(t∞, t₀) = ${fmtNumber(l.phi, 3)} `
        + `(${l.phi_source === 'manual' ? 'entered' : 'derived'}, t₀ = ${fmtNumber(l.inputs?.t0, 1)} d), ε_cs = ${fmtStrainPermille(l.eps_cs, 3)} ‰, `
        + `Δσ_pr = ${fmtStress(l.d_sigma_pr, 1)} MPa (class ${l.relaxation_class}, ρ₁₀₀₀ = `
        + `${fmtNumber(l.rho_1000, 1)} %, μ = ${fmtNumber(l.mu, 3)}), σ_c,QP = `
        + `${fmtStress(l.sigma_c_qp, 2)} MPa, D = ${fmtNumber(l.denominator, 4)}.`,
    };
  });
}
