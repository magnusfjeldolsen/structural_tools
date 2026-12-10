/**
 * ui.js — DOM-bindingen for arbeidsarket.
 *
 * HVORFOR ARBEIDSARKET OG IKKE TO-PANELS-OPPSETTET
 * UX-porten valgte mockup A (`docs/mockups/a-arbeidsark.html`): ett rullende
 * ark, materiale → geometri → armering → last → analyse → beregn → resultat,
 * med «Beregn» i en fast bunnlinje som er i rekkevidde fra hver seksjon. Den
 * koster null museklikk for det som gjentas mest — å legge inn
 * armeringslag — og den har samme dokumentform som A4-rapporten i §8, slik at
 * skjerm og papir deler mental modell.
 *
 * TRE TING ER HENTET FRA DEN FORKASTEDE MOCKUP B, FORDI A ER SVAKERE DER:
 * 1. **🔒 på `d_c`.** A regnet auto-`d_c` uten å vise at den var avledet.
 *    Hengelåsen holder `layer.dc_auto` og gjør regelen synlig — flagget lever
 *    i TILSTANDEN (`rebar.js`/`store.js`, endringsrunde 2 §3.1), ikke i en
 *    lokal Map her, nettopp for at det skal overleve lagre/laste (§5).
 * 2. **Inspeksjonsstripa i bunnlinja.** A-ens eneste alvorlige svakhet var at
 *    man måtte rulle ned for å se hva en endring gjorde. η, M_Rd, x, x/d og
 *    bruddform står nå ved siden av ΣA_s og d, alltid synlig.
 * 3. **Ø-brikkeraden i RADEDITOREN** — ikke i innleggingslinja. Korthånden
 *    forblir hovedveien; brikkene er utveien for den som ikke vil lære den.
 *
 * DET ENE SOM IKKE ER HENTET FRA B: fane-som-analysevalg. Et klikk på en fane
 * ville blitt et motorkall brukeren ikke ba om. Analysevalget er derfor en
 * uttrykkelig kontroll i sitt eget steg (§6, endringsrunde 2), ikke en fane.
 *
 * KORTHÅNDEN ER EN SNARVEI, ALDRI EN FORUTSETNING
 * `3Ø20 b 50` er den raske veien inn. Men HVERT felt er også redigerbart i
 * radeditoren uten å kjenne grammatikken — antall, Ø, kant og `d_c` har hver
 * sin kontroll. En bruker som aldri leser plassholderen skal kunne gjøre alt.
 *
 * ARBEIDSDELING
 * Denne fila eier DOM-en og ingenting annet. Tall, regler og tekster kommer fra
 * `section.js`, `rebar.js`, `materials.js`, `serialize.js` og `results.js`;
 * figurene fra `section-draw.js` og `charts.js`. Blir noe her regnet på nytt,
 * er det en feil — da kan tegningen bli uenig med tallet uten at en test merker
 * det.
 *
 * ETTER EN KJØRING GJELDER `result.section_props`, ALDRI JS-ESTIMATET.
 * `section.derived()` merker seg selv med `d_eff_source: 'geometric-estimate'`
 * nettopp for at de to ikke skal kunne forveksles (plan §5.2).
 *
 * KOMBINASJONER (endringsrunde 2 §4) ERSTATTER DEN ENE LASTVIRKNINGEN
 * `state.loads.N_Ed`/`M_Ed` finnes ikke lenger. `state.combos` er en liste,
 * `state.activeCombo` styrer hvilken moment–krumning regner på. Motoren
 * speiler den GOVERNING kombinasjonen i alle toppnivåfelt (§4.3), så
 * `renderResult()` under leser dem uendret — den vet ikke, og trenger ikke
 * vite, at det finnes flere rader bak tallet.
 *
 * SKJÆR ER FØRSTEKLASSES (endringsrunde 5 §B/§C)
 * Bøylene legges inn i geometriseksjonen, rett under «Stirrup Ø» — det er
 * SAMME fysiske bøyle, og raden er eneste kilde (`rebar.js:stirrupCoverDia`) —
 * troverdig hvis de to feltene kan ses i samme blikk. Skjærresultatet vises
 * med et EGET η_V-merke ved siden av η, aldri slått sammen med det: bøying og
 * skjær kan styres av helt ulike lastkombinasjoner, og et snitt skal aldri
 * vise to ulike η under samme navn. Alt skjærinnhold leses gjennom
 * `analysisBlock`, så det står der uansett hvilken analyse som ble kjørt.
 *
 * `markLoadChange()`-HEURISTIKKEN ER BORTE (§4.7)
 * Før var `M_Ed` det eneste feltet som IKKE kastet resultatet. Med
 * kombinasjoner holder ikke det: `governing` kan bytte rad når en `M_Ed`
 * endres, og da er toppnivåfeltene og plottet regnet for feil last. Enhver
 * endring i `combos` (og `activeCombo`, av samme grunn for moment–krumning)
 * går derfor gjennom `invalidate()`, uten unntak.
 */

import { BAR_DIAMETERS, CEMENT_CLASSES, CONCRETE_GRADES, CONCRETE_LAWS, EXPOSURE_CLASSES,
  STEEL_GRADES, STEEL_LAWS, derivedMaterials, matchConcreteGrade, matchSteelGrade,
  notionalSize, resolveCreep, slsLimits, PRESTRESS_STEEL_DEFAULTS, isPrestressedLayer,
  prestressCreep } from './materials.js';
import { prestressMoments } from './payload.js';
import { bindNumericInput, evaluate } from './numeric-input.js';
import { aswPerSpacing, hasSlsCombo, layerArea, layerBarCount, layerDepth, recomputeAutoDc,
  stackedDc, suggestedDc, totalArea, totalAswPerSpacing,
  barPlacementOpts, barPositions, layerRows, layerSpan, minClearBetween, resolveRows, rowLinkProblem, sharedRowId,
  stirrupCoverDia, stirrupKind, STIRRUP_KINDS, barsFitAtSpacing, spacingLayerToBars, legsForKind } from './rebar.js';
import { activeComboTheta, allowedAnalyses, axialForcesPresent, barGeometry, derived, minShearChord, sectionHeight, sectionPolygon, sectionWidth,
  singleRowStCheck, thetaFor, validate } from './section.js';
import { parseSectionDocument, polygonProps, rectanglePolygon, toSectionDocument } from './polygon.js';
import { drawSection } from './section-draw.js';
import { createCadOverlay } from './cad-overlay.js';
import { momentCurvatureSvg, nmDomainSvg, radialUtilisation } from './charts.js';
import { attachChartTips } from './chart-tips.js';
import { attachHints } from './hints.js';
import { isCancellable, phaseLabel, TOTAL_DOWNLOAD_BYTES } from './solver-client.js';
import { RUN_ALL, createStore, defaultState } from './store.js';
import { fromDocument, toDocument } from './serialize.js';
import { toLink } from './share-link.js';
import {
  DASH, EPS_A_LABEL, analysisBlock, analysisLabel, checkRows, checkText, comboLabel, compressionEdgeLabel, describeWarnings, fmtInput, limitStateRows,
  designMoment, directionFromTheta, directionLabel, failureModeLabel, failureModeNote, failureState,
  fmtArea,
  fmtCurvature, fmtForceKN, fmtLength, fmtMomentKNm, fmtNumber, fmtPercent, fmtRatio,
  fmtStrainPermille, fmtStress, governingCombo, headlineUtilisation, lawLabel, messageForCode,
  momentCapacity, sectionTypeLabel, shearGoverningCombo, shearGoverningModeLabel,
  shearHeadlineUtilisation, toNum, utilisationStatus, HEADLINE_UTILISATION_LABEL,
  RADIAL_UTILISATION_LABEL, SHEAR_UTILISATION_LABEL,
  slsCheckRows, slsHeadlineCrack, slsReasonText, slsRowTypeLabel, slsRowUtilisation,
  allCombinations,
  withResultView,
  RESULT_VIEW_ENVELOPE,
  prestressStageRows, prestressLossRows,
  shearRowsMode, shearRowLines, shearDetailingRows, stirrupKindLabel, SHEAR_ROW_COLUMNS, shearRowCells,
  shearMixedFywk, crackSpacingNote, checksWithSingleRowSt, resultStMax, linkShareCheckLabels,
} from './results.js';

/* ================================================================== *
 * Småting
 * ================================================================== */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/** Rå motortekst kan inneholde `<` og `&`. Den skal vises, ikke tolkes. */
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** MB til statuslinja. */
function mb(bytes) {
  return fmtNumber((Number(bytes) || 0) / 1e6, 1);
}

/**
 * Tegneflata til geometrifiguren i seksjon 2, i `drawSection`s egne enheter.
 *
 * Tallene er IKKE skjermpiksler. `.svg-fit > svg { width: 100% }` strekker
 * figuren til kolonnebredden uansett, så det eneste disse to gjør er å sette
 * SIDEFORHOLDET på viewBox-en — og dermed hvor mye av flata tverrsnittet får.
 *
 * HØYDEN MÅ SENDES. Uten den arver skjermen `DEFAULT_MAX_HEIGHT = 110`
 * rapport-mm fra `section-draw.js`, som er en A4-regel: den finnes for at en høy
 * bjelke ikke skal sprenge en utskrevet side. Målt band den bjelken til
 * `scale = min(0,795 ; 0,256)` — betongen ble 75 × 150 px og fylte 25,6 % av
 * figurbredden. Skjermen har ingen sidebrytning å ta hensyn til, og skal derfor
 * ikke betale for den.
 *
 * HVORFOR NØYAKTIG 300 × 300: en KVADRATISK tegneflate er den nøytrale
 * løsningen når den samme boksen må bære både et stående og et liggende snitt.
 * Bjelken 300×600 er 1:2 og plata 1000×200 er 5:1; ingen boks kan fylles av
 * begge, så valget står mellom å favorisere den ene eller ingen. Kvadratet
 * favoriserer ingen: det stående snittet fyller høyden, det liggende fyller
 * bredden. Regelen «figuren blir aldri høyere enn den er bred» er dessuten en
 * grense man kan lese, ikke et tall som er skrudd til på ett tverrsnitt.
 *
 * Marginene spiser av flata, så bjelken lander på 44 % av bredden og plata på
 * 77 % — plata er breddebundet og rører ikke høyden i det hele tatt.
 */
const GEO_DRAW_WIDTH = 300;
const GEO_DRAW_HEIGHT = 300;

/**
 * REGISTERET BAK SPØRSMÅLSTEGNENE (runde 8 §4).
 *
 * Nøkkelen står i markupen som `data-hint="…"`, verdien er teksten boblen
 * viser. `js/hints.js` kjenner ingen av dem — den slår bare opp.
 *
 * HVORFOR TEKSTEN BLE FLYTTET HIT OG IKKE SLETTET
 * Hver av disse sto som permanent brødtekst i et kapittel, og hver av dem er
 * ofte den eneste forklaringen av hvorfor et tall er som det er. Det som
 * forsvant er PLASSEN de tok, ikke opplysningen. Spørsmålstegnet er samtidig
 * et skritt videre enn de 17 `title`-attributtene runde 6 flyttet tekst til:
 * et `title` har ingen synlig affordans, så den som ikke alt vet at det finnes
 * noe å peke på, får aldri vite det.
 *
 * ÉN NØKKEL, ÉN TEKST, FLERE MERKER. Skal den samme forklaringen stå to
 * steder, peker BEGGE merkene på den samme nøkkelen. En tekst som er skrevet
 * av to ganger begynner å avvike fra seg selv ved første rettelse — og det er
 * nøyaktig den feilformen som hadde satt «samme fysiske bøyle»-setningen i to
 * litt ulike utgaver før denne runden.
 *
 * Teksten er brukervendt og derfor ENGELSK, som resten av grensesnittet.
 */
export const HINTS = {
  // Sto som `<p>` nederst i seksjon 4. Den handler om ALLE radene og kunne
  // derfor ikke bli en `title` på én av dem — men den leses én gang og huskes,
  // og trengte ikke stå framme etterpå.
  loads:
    'Every combination is checked; the one with the highest utilisation within '
    + '[N<sub>min</sub>, N<sub>max</sub>] governs the headline numbers and the drawing.',

  // Sto i `#ana-active-combo`, sammen med NAVNET på den aktive kombinasjonen.
  // Navnet er levende og blir stående; regelen bak det er statisk og flyttet
  // hit. Delingen er poenget: et tall som endrer seg skal være synlig, en
  // regel som aldri endrer seg trenger ikke være det.
  analysis:
    'Moment–curvature is a single curve and therefore runs for the active combination alone. '
    + 'Bending resistance and the N–M domain run every combination and report the governing one.',

  // TRE UTGAVER BLE ÉN. Den samme opplysningen sto som en linje under den
  // første bøyleraden, som `title` på bøyleradens Ø, og som `title` på
  // geometrifeltet — tre litt ulike setninger om ett faktum, altså nøyaktig
  // den feilformen som har bitt modulen hver runde. Teksten er skrevet om så
  // den leses riktig fra BEGGE ender: `stirrup-dia` har to merker, ett hvert
  // sted, og de peker på denne ene strengen.
  'stirrup-dia':
    'The stirrup diameter lives only here. It sets the shear capacity AND the cover the '
    + 'longitudinal bars sit inside, so changing it moves every layer whose d<sub>c</sub> is '
    + 'derived. With several rows the largest diameter governs the cover — the conservative '
    + 'reading, since the bar nearest the surface is the one that decides.',

  // Kryptallet er den ene SLS-inndataen som ikke er et VALG, men en
  // beregning — med fire inndata ingen husker utenat. Teksten sier hvilken vei
  // hver av dem drar, for det er det man trenger når man justerer.
  creep:
    'The creep coefficient is derived from EC2 Annex B: relative humidity, the age of the '
    + 'concrete when the load is applied, the service life, the cement class, and the notional '
    + 'size h<sub>0</sub> = 2A<sub>c</sub>/u from the geometry. Drier air, earlier loading and a '
    + 'thinner member all increase it. Creep enters the quasi-permanent rows only, through '
    + 'E<sub>c,eff</sub> = E<sub>cm</sub>/(1 + φ<sub>ef</sub>): it lowers the neutral axis, '
    + 'raises the steel stress and widens the crack. Enter your own φ<sub>ef</sub> to override '
    + 'the derivation — a project specification often fixes it.',

  // Bruksgrenseboksen har ingen brødtekst i det hele tatt — hele forklaringen
  // av hva klassen gjør, og hva den IKKE gjør, står her. Poenget den må bære:
  // klassen setter én ting, rissviddegrensen, og et tomt valg er et ærlig
  // «vet ikke», ikke en mangel.
  'sls-exposure':
    'The exposure class sets the recommended crack width limit w<sub>max</sub> (EC2 7.3.1) and '
    + 'decides whether the concrete stress limit of EC2 7.2(2) applies at all — it applies to the '
    + 'XD, XF and XS classes. With no class selected both are left unanswered rather than assumed. '
    + 'Serviceability is only assessed for load combinations marked characteristic or '
    + 'quasi-permanent: stresses for the first, stresses and crack width for the second.',

  // Haken er den ENE inngangen brukeren har til en forutsetning i stedet for en
  // verdi, og teksten må derfor si både hva den gjør OG når man vil ha den.
  'sls-assume-cracked':
    'Normally the crack width is only computed when the quasi-permanent load takes the '
    + 'section past its cracking moment. Tick this to compute w<sub>k</sub> as if the '
    + 'section were cracked (state II) even when it is not — the case for cracking from '
    + 'shrinkage, restraint or temperature, none of which M<sub>Ed</sub> carries. The '
    + 'assumption is conservative, and the result is labelled as assumed so it is never '
    + 'read as the computed state.',

  // De tre siste sto som `<p>` nederst i hver sin avdekkingsboks, altså bak et
  // klikk allerede — men de gjorde boksen lengre hver eneste gang den var åpen.
  'material-factors':
    'α<sub>cc</sub>, γ<sub>c</sub> and γ<sub>s</sub> cannot be 0: the calculation engine silently '
    + 'treats 0 as 1.0 / 1.5 / 1.15, and the result would then not match what the report prints.',

  'strut-angle':
    'The variable strut inclination method, EC2 6.2.3(2): cot θ between 1.0 and 2.5, that is θ '
    + 'between 45° and 21.8°. A flatter strut (θ → 21.8°) raises V<sub>Rd,s</sub> and lowers '
    + 'V<sub>Rd,max</sub>. The lever arm is taken as z = z<sub>factor</sub>·d with '
    + 'z<sub>factor</sub> = 0.9 as the usual approximation. Both apply to every stirrup row.',

  'bar-spacing':
    'Minimum clear distance between parallel bars or horizontal layers, EC2 8.2(2): the greatest '
    + 'of k<sub>1</sub>·Ø, (d<sub>g</sub> + k<sub>2</sub>) and 20 mm. Recommended k<sub>1</sub> = 1, '
    + 'k<sub>2</sub> = 5. Applies both to bar spacing within a layer and between stacked layers. '
    + 'The side cover is what the same check measures the bars in from each edge.',
};

/** Beskrivelsene av de tre analysene. Kostnaden står i teksten med vilje —
 *  de MÅLTE tidene fra hovedplan §3.7, ikke anslag (endringsrunde 2 §6). */
const ANALYSES = [
  ['bending', 'M_Rd for every load combination. About 55 ms per combination.'],
  ['moment_curvature', 'M(κ) for the active load combination only. 20 points, about 1.8 s.'],
  ['nm_domain', 'Full capacity envelope with every load combination plotted. About 125 ms plus 55 ms per combination.'],
  // «Kjør alle» (§D) er en KLIENTSIDE-analyse: `solver-client.js` kjører de
  // lovlige analysene etter hverandre og fletter blokkene til ett resultat.
  // Motoren kjenner den ikke, og tasten `4` velger den som de tre andre.
  [RUN_ALL, 'Runs every analysis that is available and keeps all of them — three phases, one after the other. The report then prints both plots.'],
];

/**
 * Merkelappen på «Kjør alle»-chippen. Står HER og ikke i `results.js` sin
 * `ANALYSIS_LABELS` fordi den fila eies av en annen arbeidsstrøm denne runden
 * — når `'all'` kommer inn der, skal DEN være kilden, og denne konstanten skal
 * bort. Fram til da ville `analysisLabel('all')` gitt «–» på chippen.
 */
const RUN_ALL_LABEL = 'Run all';

/**
 * «Beregn»-knappen sier hva den kjører (endringsrunde 2 §6).
 *
 * TO LENGDER, ÉN OPPFØRING. Den lange teksten var skrevet for den brede
 * knappen i den gamle seksjon 6; i bunnlinja — som nå er den ENESTE knappen —
 * dyttet «Calculate N–M interaction domain» inspeksjonsstripa ut av linja.
 * `short` står i knappen og `long` i `title`, så det lange svaret fortsatt er
 * ett sekunds peking unna. De to ligger i SAMME oppføring med vilje: to
 * parallelle objekter er to lister som kan komme i utakt når en femte analyse
 * dukker opp.
 */
/** Bøyletypene i nedtrekkslista (v6 §5) — lengre enn `stirrupKindLabel`, fordi lista er
 *  der brukeren VELGER og trenger å vite hva valget betyr. */
const STIRRUP_KIND_OPTION = Object.freeze({
  outer: 'Outer — closed stirrup along the perimeter',
  inner: 'Inner — closed stirrup(s) inside',
  link: 'Link — single legs / S-hooks',
});

/** Hjelpeteksten under en bøylerad, per type (v6 §5): hva «legs» teller. */
export const STIRRUP_LEGS_HELP = Object.freeze({
  inner: '2 legs per closed stirrup — 4 legs = two stirrups',
  link: '1 leg per link',
});

/**
 * Kvitteringen etter «Calculate as wide beam», fra storens svar: hvert lag (antall
 * jern, arealendring, c/c beholdt eller automatisk og hvorfor) og bøylen som ble lagt
 * til. Avrundingen til hele jern endrer arealet — det skal stå, ikke skje i det stille.
 */
export function wideBeamSummary(res = {}) {
  if (!res.converted) return '';
  const why = { shared_row: 'shared row → auto-interleaved', does_not_fit: 'c/c does not fit inside the stirrup → auto spacing' };
  const parts = (res.layers || []).map((l) => {
    const pct = l.area_before > 0 ? ((l.area_after - l.area_before) / l.area_before) * 100 : 0;
    const area = Math.abs(pct) < 0.05 ? 'same area' : `A_s ${pct > 0 ? '+' : '−'}${fmtNumber(Math.abs(pct), 0)} %`;
    const place = l.placement === 'cc' ? `at c/c ${fmtNumber(l.spacing_before, 0)}` : (why[l.auto_reason] || 'auto spacing');
    return `${l.id}: Ø${fmtNumber(l.dia, 0)} c/c ${fmtNumber(l.spacing_before, 0)} → ${barsText(l.count)} (${area}, ${place})`;
  });
  const st = res.stirrup;
  // Hvorfor bøyla ble som den ble (sluttrunden): c/c fra s_l,max, Ø fra ρ_w,min.
  let stWhy = '';
  if (st && st.sl_max) {
    const cc = st.spacing >= 200 && st.sl_max >= 200
      ? `c/c ${fmtNumber(st.spacing, 0)} is the maximum used (s_l,max = 0.75·d = ${fmtNumber(st.sl_max, 0)} mm)`
      : `c/c ${fmtNumber(st.spacing, 0)} = s_l,max = 0.75·d = ${fmtNumber(st.sl_max, 0)} mm rounded down to 25 mm`;
    const asw = Number.isFinite(st.asw_s) && Number.isFinite(st.asw_s_min)
      ? `A_sw/s ${fmtNumber(st.asw_s, 3)} ≥ ρ_w,min·b_w ${fmtNumber(st.asw_s_min, 3)} mm²/mm` : '';
    const dia = st.dia_reason === 'rho_w_min'
      ? `Ø${fmtNumber(st.dia, 0)} because Ø${fmtNumber(st.default_dia, 0)} at that c/c is below ρ_w,min (EC2 9.2.2(5))${asw ? `; ${asw}` : ''}`
      : `Ø${fmtNumber(st.dia, 0)} is the default stirrup${asw ? ` and meets ρ_w,min (${asw})` : ''}`;
    stWhy = ` (${cc}; ${dia})`;
  }
  const stirrup = st ? `outer stirrup Ø${fmtNumber(st.dia, 0)} c/c ${fmtNumber(st.spacing, 0)}${stWhy}` : '';
  return `Converted to a 1000 mm wide beam${res.replacedParkedBeam ? ' (replaced the earlier beam)' : ''}: `
    + [...parts, stirrup].filter(Boolean).join('; ')
    + '. Inner stirrups are not added — see the s_t check. Switch to Slab to get the slab back.';
}

/** «1 bar» / «5 bars». */
export function barsText(n) {
  return `${n} bar${Number(n) === 1 ? '' : 's'}`;
}

/** «A_sw/s 0.524 mm²/mm» for én rad — samme tekst ved bygging og ved redigering. */
function aswText(st) {
  return `A<sub>sw</sub>/s ${fmtNumber(aswPerSpacing(st), 3)} mm²/mm`;
}

/**
 * Antall bein for flere bøylerader, uten å legge sammen bein med ULIK c/c: «4 legs»
 * når alle radene har samme c/c, ellers «2 legs c/c 150 + 1 leg c/c 300». Bein med
 * ulik senteravstand er ikke like mange per meter, så summen ville vært feil tall.
 */
export function stirrupLegsText(list = []) {
  const legs = (n) => `${n} leg${n === 1 ? '' : 's'}`;
  const by = new Map();
  for (const st of list) {
    const key = Number(st.spacing);
    by.set(key, (by.get(key) || 0) + (Number(st.legs) || 0));
  }
  if (by.size <= 1) return legs([...by.values()][0] || 0);
  return [...by].map(([s, n]) => `${legs(n)} c/c ${fmtNumber(s, 0)}`).join(' + ');
}

const CALC_VERB = {
  bending: { short: 'Calculate M_Rd', long: 'Calculate bending resistance' },
  moment_curvature: { short: 'Calculate M–κ', long: 'Calculate moment–curvature' },
  nm_domain: { short: 'Calculate N–M', long: 'Calculate N–M interaction domain' },
  [RUN_ALL]: { short: 'Run all', long: 'Run all analyses' },
};

/* ================================================================== *
 * Korthånd
 * ================================================================== */

/**
 * Tolker korthåndslinja. Grammatikken (det samme står i `?`-hjelpen):
 *
 *   `3Ø20 b 50`       3 stk Ø20, underkant, d_c = 50
 *   `2x25 t`          2 stk Ø25, overkant, d_c avledet
 *   `Ø12 c113 b 31`   Ø12 c/c 113 (platelag), underkant, d_c = 31
 *   `Ø10/150`         Ø10 c/c 150, underkant, d_c avledet
 *
 * v6 (sak #102) — jerngrupper i samme rad:
 *
 *   `+ 3Ø12 b`               samme rad som SIST tilføyde lag på samme kant
 *   `+L1 3Ø12 b`             samme rad som L1 (formen `shorthandOf` skriver, så den runder)
 *   `5Ø16 c200 b`            bjelke: 5 jern med c/c 200 (i stedet for automatisk fordeling)
 *   `4Ø12 c200 o100`         … og forskjøvet 100 mm sideveis
 *   `5Ø16 c200 + 4Ø12 c200 b` to grupper i SAMME nye rad; kant og d_c gjelder raden
 *
 * `s200` betyr det samme som `c200` (begge skrivemåtene brukes på tegninger).
 * `dc50`/`d_c 50` er en eksplisitt d_c; et løst tall gjør det samme, som før.
 *
 * ALT SOM IKKE FORSTÅS, ER EN FEIL — med en melding som sier hva. Parseren før
 * v6-rettingen tok hvert ukjent tall som d_c og hoppet stille over ukjent tekst:
 * `5Ø16 c200 + 4Ø12 c200 b` ble ETT lag med d_c 4, og `Ø16 o100` ble d_c 100.
 * Alle linjer den gamle parseren ga et fornuftig lag av, gir fortsatt nøyaktig
 * det samme (differensialkorpuset i `v6-ui.test.mjs`); det som avvises nå, er
 * linjer der den gamle tolkningen var en gjetning brukeren ikke kunne se.
 *
 * `c200` i en BJELKE betyr c/c-gruppe bare når et antall står foran (`5Ø16 c200`).
 * Uten antall (`Ø12 c113`) er det platelaget det alltid har vært.
 *
 * `o<tall>` er sideforskyvning og gjelder BARE en bjelkegruppe med c/c. Uten c/c
 * avvises den med en forklaring i stedet for å bli d_c, slik den ble før.
 *
 * `b`/`bottom` og `t`/`top` er de engelske kantordene; de gamle norske
 * (`uk`/`underkant`/`bunn`, `ok`/`overkant`/`topp`) godtas FORTSATT.
 *
 * `dcGiven` sier om brukeren SKREV `d_c`. Selve innleggingen går gjennom
 * `applyShorthand`, som både forhåndsvisningen og «Add» bruker.
 *
 * @returns {null|{error:string}|{mode:string, dia:number, count?:number, spacing?:number,
 *            y_offset?:number, row_with?:string, rowRequested?:boolean, groups?:Array<object>,
 *            edge:string, dc:number, dcGiven:boolean}}
 *          `null` for en tom linje, `{error}` for en linje som ikke kan legges inn.
 *          Én gruppe gir den flate formen fra før; flere grupper legger i tillegg
 *          alle i `groups` (den første står også flatt).
 */
export function parseShorthand(raw, state = {}) {
  const src = String(raw ?? '').trim();
  if (!src) return null;
  // Samme lengde etter `toLowerCase` for alt vi godtar (ASCII og Ø/ø), så indekser
  // fra `src` gjelder i `t` også — id-en må leses med sin egen store/små bokstav.
  let t = src.toLowerCase().replace(/,/g, '.');
  let srcRest = src;
  const layers = Array.isArray(state.layers) ? state.layers.filter(Boolean) : [];

  // `+` FØRST: `+l2` ville ellers latt `l2` bli stående som ukjent tekst.
  let rowRequested = false;
  let target = null;
  const lead = src.match(/^\+\s*/);
  if (lead) {
    rowRequested = true;
    t = t.slice(lead[0].length);
    srcRest = srcRest.slice(lead[0].length);
    const tok = (srcRest.match(/^\S+/) || [''])[0];
    // Først en id som FINNES (uansett form — en lastet fil kan ha `UK1` eller `A`),
    // deretter noe som ser ut som en id, så meldingen kan si at den mangler.
    const exact = layers.find((l) => String(l.id) === tok)
      || layers.find((l) => String(l.id).toLowerCase() === tok.toLowerCase());
    if (tok && exact && !EDGE_WORD.test(` ${tok.toLowerCase()} `)) {
      target = exact;
    } else if (/^[a-z_][\w.-]*$/i.test(tok) && !EDGE_WORD.test(` ${tok.toLowerCase()} `)
               && !/^(dc|d_c|o|c|s|cc)\d/i.test(tok)) {
      return { error: `${tok} does not exist — layers here: ${layers.map((l) => l.id).join(', ') || 'none'}.` };
    }
    if (target) {
      t = t.slice(tok.length);
      srcRest = srcRest.slice(tok.length);
    }
  }

  // «mm» etter et tall er bare enheten (`c200mm`).
  t = ` ${t.replace(/(\d)\s*mm\b/g, '$1')} `;
  // Kantord limt til et tall (`3Ø20b`, `b50`, `t50`) skilles ut. Den gamle parseren
  // godtok `b50`/`3Ø20b` (kanten var uansett «bottom»), men leste `t50` og `3Ø20t`
  // stille som UNDERKANT — `\b` ser ingen ordgrense mellom `t` og et siffer.
  t = t.replace(/(\d)(ok|uk|t|b)(?![a-zø])/g, '$1 $2').replace(/(?<![a-zø])(ok|uk|t|b)(?=\d)/g, '$1 ');
  if (/\+\s*\+/.test(t) || /\+\s*$/.test(t) || /^\s*\+/.test(t)) {
    return { error: 'Empty group between “+” signs.' };
  }

  const isSlab = state.sectionType === 'slab';
  const segments = t.split('+');
  const groups = [];
  const edges = new Set();
  const dcs = [];
  for (let k = 0; k < segments.length; k++) {
    const g = parseGroup(segments[k], isSlab);
    if (g.error) return { error: segments.length > 1 ? `Group ${k + 1}: ${g.error}` : g.error };
    g.edges.forEach((e) => edges.add(e));
    dcs.push(...g.dcs);
    groups.push(g.group);
  }

  if (edges.size > 1) return { error: 'Both top and bottom given — use one of t / b.' };
  if (dcs.length > 1) {
    return { error: `Two d_c values (${dcs.join(' and ')}) — give d_c once for the row, or leave it out.` };
  }
  const modes = new Set(groups.map((g) => g.mode));
  if (modes.size > 1) {
    return { error: `${MODE_MIX_TEXT} — write every group as nØd (count) or every group as Ød c… (per metre).` };
  }

  let edge = edges.size ? [...edges][0] : 'bottom';
  if (target) {
    if (edges.size && target.edge !== edge) {
      return { error: `${target.id} is on the ${target.edge} edge — write ${target.edge === 'top' ? 't' : 'b'}, or leave out +${target.id}.` };
    }
    edge = target.edge === 'top' ? 'top' : 'bottom';
  } else if (rowRequested) {
    // «Sist tilføyde lag på samme kant» = det siste i `layers` på kanten: storen
    // legger nye lag til bakerst, og duplikater rett etter kilden.
    target = layers.filter((l) => l.edge === edge).pop() || null;
  }
  if (target) {
    const problem = rowLinkProblem({ ...groups[0], id: '__new__', edge, row_with: target.id }, layers);
    if (problem === 'row_with_mode_mismatch') {
      return { error: `${MODE_MIX_TEXT}: ${target.id} is ${target.mode === 'spacing' ? 'per metre' : 'a bar count'}.` };
    }
    if (problem) return { error: `Cannot share a row with ${target.id}: ${ROW_PROBLEM_TEXT[problem] || problem}.` };
  }

  const dcGiven = dcs.length > 0;
  const out = { ...groups[0], edge, dc: dcGiven ? dcs[0] : suggestedDc(state, groups[0].dia), dcGiven };
  if (rowRequested) {
    out.rowRequested = true;
    if (target) out.row_with = target.id;
  }
  if (groups.length > 1) out.groups = groups;
  return out;
}

/**
 * Laget tilbake til korthånd — brukes i hjelpeteksten og ved duplisering.
 *
 * Runder med `parseShorthand`: en delt rad skrives `+L1 …` (eksplisitt mål, ikke
 * bare `+`, som ville betydd «siste lag på kanten» og kunne pekt et annet sted),
 * bjelkens c/c som `c200` og forskyvningen som `o100`. Id-en skrives som den er
 * (`+UK1`), og parseren slår den opp slik. Et lag uten de nye feltene gir nøyaktig
 * den gamle strengen.
 */
export function shorthandOf(layer = {}) {
  const e = layer.edge === 'top' ? 't' : 'b';
  const row = layer.row_with ? `+${layer.row_with} ` : '';
  if (layer.mode === 'spacing') {
    return `${row}Ø${layer.dia} c${fmtNumber(layer.spacing, 0)} ${e} ${fmtNumber(layer.dc, 0)}`;
  }
  const cc = Number(layer.spacing) > 0 ? ` c${fmtInput(layer.spacing, 1)}` : '';
  const off = cc && Number(layer.y_offset) ? ` o${fmtInput(layer.y_offset, 1)}` : '';
  return `${row}${layer.count}Ø${layer.dia}${cc}${off} ${e} ${fmtNumber(layer.dc, 0)}`;
}

/**
 * Korthånden i `?`-hjelpen. Hvert eksempel er en linje parseren GODTAR (testet i
 * `v6-ui.test.mjs`), så hjelpen kan ikke love noe parseren har sluttet å forstå.
 */
export const SHORTHAND_HELP = Object.freeze([
  { line: '4Ø16 b', help: '4 bars Ø16 at the bottom; d_c is derived (next in the EC2 8.2 stack). Also 4x16, 4ø16.' },
  { line: '5Ø12 t 45', help: 't = top, b = bottom (default). A plain number is d_c in mm — or write dc45.' },
  { line: '+ 3Ø12 b', help: '+ first: same row as the last layer on that edge; the bars are interleaved.' },
  { line: '+L1 2Ø20 b', help: 'Same row as layer L1 (any layer id). The row decides d_c.' },
  { line: '5Ø16 c200 b', help: 'Beam: 5 bars at c/c 200 (s200 also works), centred.' },
  { line: '4Ø12 c200 o100 b', help: 'o100 shifts a c/c group 100 mm sideways — needs a count and a c/c.' },
  { line: '5Ø16 c200 + 4Ø12 c200 b', help: 'Two groups in one new row. Same c/c on top of each other is offset s/2 automatically.' },
  { line: 'Ø12 c150 b', help: 'Slab (or per metre): Ø12 at c/c 150. Also Ø12/150.' },
]);

/** Kantordene, som hele ord (`\b` uten `u`-flagg, som parseren alltid har brukt). */
const EDGE_WORD = /\b(ok|overkant|topp|top|t|uk|underkant|bunn|bottom|b)\b/;
const TOP_WORDS = new Set(['ok', 'overkant', 'topp', 'top', 't']);

/** Antall mot per meter. Den gamle teksten («bars and c/c cannot be mixed») var feil:
 *  en bjelkegruppe MED c/c (`4Ø12 c200`) kan godt dele rad med auto-jern. */
const MODE_MIX_TEXT = 'A row cannot mix a bar count (e.g. 4Ø12) with bars per metre (e.g. Ø12 c150)';

/**
 * Én gruppe (`5Ø16 c200 o100`) pluss de kant-/d_c-ordene som står i samme bit.
 * Rekkefølgen på mønstrene er den gamle parserens (kant → c/c → antall×Ø → Ø),
 * så alt den godtok, leses likt; nytt er at resten MÅ være tomt.
 */
function parseGroup(seg, isSlab) {
  let t = ` ${seg} `;
  const edges = [];
  const dcs = [];
  t = t.replace(new RegExp(EDGE_WORD.source, 'g'), (w) => {
    edges.push(TOP_WORDS.has(w) ? 'top' : 'bottom');
    return ' ';
  });
  t = t.replace(/(?<![a-zø])d_?c\s*[=:]?\s*(\d+(?:\.\d+)?)/g, (_, v) => { dcs.push(Number(v)); return ' '; });

  const spacings = [];
  t = t.replace(/(?<![a-zø])(?:c\/?c|c|s|\/)\s*(\d+(?:\.\d+)?)/g, (_, v) => { spacings.push(Number(v)); return ' '; });
  if (spacings.length > 1) return { error: `Two spacings (${spacings.join(' and ')}) in one group.` };
  const spacing = spacings.length ? spacings[0] : null;

  let count = null;
  let dia = null;
  const take = (re, withCount) => {
    if (dia !== null) return;
    const m = t.match(re);
    if (!m) return;
    if (withCount) { count = Number(m[1]); dia = Number(m[2]); } else dia = Number(m[1]);
    t = t.replace(m[0], ' ');
  };
  take(/(\d+)\s*[x×*]\s*(?:ø|o)?\s*(\d+(?:\.\d+)?)/, true);
  take(/(\d+)\s*ø\s*(\d+(?:\.\d+)?)/, true);
  take(/ø\s*(\d+(?:\.\d+)?)/, false);
  if (dia === null) return { error: 'No bar size — write e.g. 4Ø16, 2x25 or Ø12 c150.' };
  if (!(dia > 0)) return { error: `Bar size Ø${dia} is not a diameter.` };
  if (/ø\s*\d|\d\s*[x×*]\s*\d/.test(t)) return { error: 'Two bar sizes in one group — separate groups with “+”, e.g. 4Ø16 + 3Ø12 b.' };
  if (count !== null && !(Number.isInteger(count) && count >= 1)) return { error: `Bar count ${count} — needs at least 1.` };

  // Sideforskyvning (`o100`, `o-50`). ETTER Ø-mønstrene: `2xo25` bruker `o` som Ø.
  let yOffset = null;
  t = t.replace(/(?<![a-zø])o\s*(-?\d+(?:\.\d+)?)/g, (_, v) => { yOffset = Number(v); return ' '; });

  // Resten: løse tall er d_c (som før); alt annet er ukjent og stopper linja.
  for (const tok of t.trim().split(/\s+/).filter(Boolean)) {
    if (/^\d+(?:\.\d+)?$/.test(tok)) dcs.push(Number(tok));
    else return { error: `Don’t understand “${tok}”. Press ? for the shorthand.` };
  }

  const beamSpacing = !isSlab && spacing !== null && count !== null;
  // c/c UTEN antall i en bjelke (sluttrunden, punkt 1): så mange jern som får plass
  // (`barsFitAtSpacing`), ikke et platelag per meter. Antallet finnes først når laget
  // står i snittet, så `applyShorthand` regner det ut; `fit` sier at det skal skje.
  const beamFit = !isSlab && spacing !== null && count === null;
  if (yOffset !== null && !beamSpacing) {
    return {
      error: isSlab
        ? `Offset o${yOffset} is for beam groups at c/c — slab rows interleave by themselves.`
        : `Offset o${yOffset} needs a bar count and a c/c, e.g. 4Ø12 c200 o${yOffset}.`,
    };
  }
  let group;
  if (beamFit) {
    if (!(spacing > 0)) return { error: 'The c/c must be larger than 0.' };
    group = { mode: 'bars', dia, count: 1, spacing, fit: true };
  } else if (spacing !== null && !beamSpacing) {
    if (!(spacing > 0)) return { error: 'The c/c must be larger than 0.' };
    group = { mode: 'spacing', dia, spacing };
  } else {
    group = { mode: 'bars', dia, count: count === null ? 1 : count };
    if (beamSpacing) {
      if (!(spacing > 0)) return { error: 'The c/c must be larger than 0.' };
      group.spacing = spacing;
    }
    // Forskyvningen gjelder bare en gruppe med egen c/c (spec §1.1).
    if (beamSpacing && yOffset !== null && yOffset !== 0) group.y_offset = yOffset;
  }
  return { group, edges, dcs };
}

/** Gruppene i en tolket linje — `groups` når det er flere, ellers den flate formen. */
function shorthandGroups(p) {
  if (Array.isArray(p.groups) && p.groups.length) return p.groups;
  const { mode, dia, count, spacing, y_offset, fit } = p;
  const g = { mode, dia };
  if (mode === 'spacing') g.spacing = spacing;
  else {
    g.count = count;
    if (Number(spacing) > 0) g.spacing = spacing;
    if (Number(y_offset)) g.y_offset = y_offset;
    if (fit) g.fit = true;
  }
  return [g];
}

/**
 * Legger en tolket linje inn i `store` — ÉN vei, brukt både av «Add» (den ekte
 * storen) og av forhåndsvisningen (en kopi, `planShorthand`). Det er det som gjør
 * at forhåndsvisningen ikke kan si noe annet enn det som blir lagt inn: før gikk
 * de to hver sin vei, og `4Ø16 b` ble vist på d_c 53 og lagt inn stablet på 90.
 *
 * `store.addLayer` stabler ALLTID det nye laget med `dc_auto: true` (§3.4); en
 * d_c brukeren skrev, ettersendes som `updateLayer`, for DET er handlingen som
 * låser laget (§3.1). Den låser den FØRSTE gruppen — de andre i samme rad legger
 * seg an mot samme flate (`recomputeAutoDc`).
 *
 * @returns {string[]} id-ene til lagene som ble lagt inn
 */
export function applyShorthand(store, p) {
  const ids = [];
  const groups = shorthandGroups(p);
  groups.forEach((g, k) => {
    const rowWith = k === 0 ? p.row_with : ids[0];
    const { fit: _fit, ...fields } = g;
    const layer = store.addLayer({ ...fields, edge: p.edge, ...(rowWith ? { row_with: rowWith } : {}) });
    ids.push(layer.id);
  });
  if (p.dcGiven && !p.row_with) store.updateLayer(ids[0], { dc: p.dc });
  // c/c uten antall i en bjelke: antallet som får plass, regnet når laget står i
  // raden (med sin d_c og sine naboer) — i rekkefølge, så en gruppe nr. 2 med samme
  // c/c flettes inn mellom jernene til nr. 1 (`barsFitAtSpacing`).
  groups.forEach((g, k) => {
    if (!g.fit) return;
    const st = store.getState();
    const layer = st.layers.find((l) => l.id === ids[k]);
    const fit = barsFitAtSpacing(layer, barGeometry(st), st);
    store.updateLayer(ids[k], { count: fit.count, ...(fit.y_offset ? { y_offset: fit.y_offset } : {}) });
  });
  return ids;
}

/**
 * Jernene i raden laget ligger i, og radens verste nabopar og overheng — samme
 * regnestykke som `rowSpacingIssues` i section.js (barPositions + minClearBetween
 * + bøylas innerside), men med lagene som OBJEKTER, så teksten kan si hvilke to
 * grupper som kolliderer. Brukes av forhåndsvisningen og av valideringsmeldingene.
 *
 * @returns {{row:object, worst:null|{a:object,b:object,free:number,need:number}, failing:number,
 *            outside:null|{bar:object, over:number}}|null}
 */
export function rowClearance(state, layerId) {
  const layers = state.layers || [];
  const row = layerRows(layers).find((r) => r.layers.some((l) => l.id === layerId));
  if (!row) return null;
  const geometry = barGeometry(state);
  const opts = barPlacementOpts(state);
  const bars = [];
  for (const l of row.layers) for (const p of barPositions(l, geometry, opts) || []) bars.push({ ...p, layer: l });
  bars.sort((a, b) => a.y - b.y);
  let worst = null;
  let failing = 0;
  for (let k = 0; k + 1 < bars.length; k++) {
    const a = bars[k];
    const b = bars[k + 1];
    const free = (b.y - a.y) - (Number(a.dia) + Number(b.dia)) / 2;
    const need = minClearBetween(a.dia, b.dia, state.spacing);
    if (free < need - 1e-9) {
      failing += 1;
      if (!worst || need - free > worst.need - worst.free) worst = { a, b, free, need };
    }
  }
  let outside = null;
  if (row.layers[0].mode !== 'spacing' && bars.length) {
    const span = layerSpan(row.layers[0], geometry);
    if (!(geometry.polygon && !span)) {
      const yc = span ? (span[0] + span[1]) / 2 : 0;
      const inner = (span ? (span[1] - span[0]) / 2 : Number(geometry.b) / 2)
        - (Number(state.cover_side) || 0) - (Number(opts.stirrup_dia) || 0);
      const first = bars[0];
      const last = bars[bars.length - 1];
      const overL = (yc - inner) - (first.y - first.dia / 2);
      const overR = (last.y + last.dia / 2) - (yc + inner);
      if (Math.max(overL, overR) > 1e-6) outside = overL >= overR ? { bar: first, over: overL } : { bar: last, over: overR };
    }
  }
  return { row, worst, failing, outside };
}

/** «Ø16 (L1)» — jernet med laget det hører til, for meldinger. */
function barName(bar) {
  return `Ø${fmtNumber(bar.dia, 0)} (${bar.layer.id})`;
}

/** Fri avstand-meldingen på engelsk med tall, felles for forhåndsvisning og validering. */
function clearanceText(worst, failing) {
  // Negativ fri avstand er overlapp — «-9 mm clear» leses som en trykkfeil.
  const gap = worst.free < 0 ? `overlap by ${fmtNumber(-worst.free, 1)} mm` : `have ${fmtNumber(worst.free, 1)} mm clear`;
  return `${barName(worst.a)} and ${barName(worst.b)} ${gap}, `
    + `EC2 8.2(2) needs ${fmtNumber(worst.need, 1)} mm`
    + (failing > 1 ? ` (${failing} neighbouring pairs too close)` : '');
}

/**
 * Det linja VIL gjøre: tilstanden etter at den er lagt inn (regnet med `applyShorthand`
 * på en kopi av storen) og det som er galt med den.
 *
 * `errors` stopper «Add»; `notes` er opplysninger (automatisk forskyvning, at det
 * ikke fantes noe lag å dele rad med). `parsed` er linja slik den SKAL legges inn —
 * med en eventuell automatisk forskyvning — og er det «Add» sender til storen.
 *
 * AUTOMATISK FORSKYVNING: `Ø16 c200 + Ø12 c200` betyr for en ingeniør «flettet», ikke
 * «oppå hverandre». Har en ny c/c-gruppe ingen `o` og kolliderer med en gruppe med
 * SAMME c/c i raden, forskyves den s/2 — men bare når det faktisk løser kollisjonen.
 * Ellers står kollisjonen som feil med forslaget.
 */
export function planShorthand(p, state = {}) {
  if (!p) return null;
  if (p.error) return { errors: [esc(p.error)], notes: [], parsed: p };
  const simulate = (q) => {
    const st = createStore(state);
    const ids = applyShorthand(st, q);
    return { ids, next: st.getState() };
  };
  const collisionOf = (sim) => {
    for (const id of sim.ids) {
      const c = rowClearance(sim.next, id);
      if (c && c.worst && (sim.ids.includes(c.worst.a.layer.id) || sim.ids.includes(c.worst.b.layer.id))) return c;
    }
    return null;
  };

  let parsed = p;
  let sim = simulate(parsed);
  const notes = [];
  const errors = [];

  let hit = collisionOf(sim);
  // Forskyvningen ville løst kollisjonen, men lagt jern utenfor bøylen: da skal
  // forslaget ikke være «o100» (som ville gitt en ny feil).
  let offsetOutside = false;
  if (hit) {
    const groups = shorthandGroups(parsed).map((g) => ({ ...g }));
    let fixed = null;
    const outsideOf = (s) => s.ids.some((id) => {
      const c = rowClearance(s.next, id);
      return c && c.outside;
    });
    // Bakfra: i `Ø16 c200 + Ø12 c200` er det Ø12 som skal flyttes, ikke gruppen
    // brukeren skrev først (og som de andre forholder seg til).
    groups.map((g, k) => [g, k]).reverse().forEach(([g, k]) => {
      if (fixed || !(Number(g.spacing) > 0) || g.y_offset || g.mode !== 'bars') return;
      const mine = sim.ids[k];
      const other = [hit.worst.a.layer, hit.worst.b.layer].find((l) => l.id !== mine);
      const meInPair = hit.worst.a.layer.id === mine || hit.worst.b.layer.id === mine;
      if (!meInPair || !other || Number(other.spacing) !== Number(g.spacing)) return;
      const trial = groups.map((x) => ({ ...x }));
      trial[k].y_offset = (Number(other.y_offset) || 0) + Number(g.spacing) / 2;
      const q = trial.length > 1 ? { ...parsed, ...trial[0], groups: trial } : { ...parsed, ...trial[0] };
      const s2 = simulate(q);
      if (!collisionOf(s2)) {
        if (!outsideOf(s2)) fixed = { q, s2, off: trial[k].y_offset };
        else offsetOutside = true;
      }
    });
    if (fixed) {
      parsed = fixed.q;
      sim = fixed.s2;
      hit = null;
      notes.push(`offset ${fmtNumber(fixed.off, 0)} mm (auto), interleaved`);
    }
  }
  if (hit && hit.worst.a.layer.id === hit.worst.b.layer.id) {
    // Jern i SAMME gruppe for nære hverandre: gruppen får ikke plass. MÅLT før: «+ 20Ø20 b»
    // ga «collides with the other group: Ø20 (L10) and Ø20 (L10) …» — en gruppe som
    // kolliderte med seg selv, under en id som ikke fantes ennå.
    const w = hit.worst;
    const n = Number(w.a.layer.count) || barsText(layerBarCount(w.a.layer));
    const gap = w.free < 0 ? `the bars overlap by ${fmtNumber(-w.free, 1)} mm` : `clear distance ${fmtNumber(w.free, 1)} mm`;
    errors.push(`${esc(String(n))} bars do not fit: ${gap} &lt; ${fmtNumber(w.need, 1)} mm (EC2 8.2(2)) — use fewer bars, a larger c/c or a separate row`);
  } else if (hit) {
    const other = sim.ids.includes(hit.worst.a.layer.id) ? hit.worst.b : hit.worst.a;
    const mine = other === hit.worst.a ? hit.worst.b : hit.worst.a;
    const step = Number(mine.layer.spacing) > 0 ? Number(mine.layer.spacing) / 2 : 100;
    const who = sim.ids.includes(other.layer.id) ? 'the other new group' : other.layer.id;
    // Et lag som ennå ikke er lagt inn, heter «new», ikke id-en kopien fikk.
    const name = (bar) => `Ø${fmtNumber(bar.dia, 0)} (${sim.ids.includes(bar.layer.id) ? 'new' : bar.layer.id})`;
    const gap = hit.worst.free < 0 ? `overlap by ${fmtNumber(-hit.worst.free, 1)} mm` : `have ${fmtNumber(hit.worst.free, 1)} mm clear`;
    const text = `${name(hit.worst.a)} and ${name(hit.worst.b)} ${gap}, EC2 8.2(2) needs ${fmtNumber(hit.worst.need, 1)} mm`
      + (hit.failing > 1 ? ` (${hit.failing} neighbouring pairs too close)` : '');
    errors.push(`collides with ${esc(who)}: ${esc(text)} — `
      + (offsetOutside
        ? `an offset of ${fmtNumber(step, 0)} would put bars outside the stirrup — use fewer bars or a separate row`
        : Number(mine.layer.spacing) > 0 ? `add an offset, e.g. o${fmtNumber(step, 0)}` : 'use fewer bars or a separate row'));
  }

  const added = sim.ids.map((id) => sim.next.layers.find((l) => l.id === id)).filter(Boolean);
  // Utenfor bøylen — sideveis (raden er for bred) og loddrett (d_c for liten).
  for (const id of sim.ids) {
    const c = rowClearance(sim.next, id);
    if (c && c.outside && sim.ids.includes(c.outside.bar.layer.id)) {
      errors.push(`the outer ${esc(barName(c.outside.bar))} is ${fmtNumber(c.outside.over, 1)} mm outside the stirrup — fewer bars or a smaller c/c`);
      break;
    }
  }
  if (parsed.dcGiven && !parsed.row_with) {
    const l = added[0];
    const need = suggestedDc(sim.next, l.dia);
    if (Number(l.dc) < need - 1e-6) {
      const st = stirrupCoverDia(sim.next);
      errors.push(`d<sub>c</sub> ${fmtNumber(l.dc, 1)} puts Ø${fmtNumber(l.dia, 0)} outside the stirrup — needs ≥ `
        + `cover ${fmtNumber(sim.next.cover, 0)}${st > 0 ? ` + stirrup Ø${fmtNumber(st, 0)}` : ''} + Ø${fmtNumber(l.dia, 0)}/2 = ${fmtNumber(need, 1)} mm`);
    }
  }
  if (parsed.dcGiven && parsed.row_with) {
    // Raden bestemmer d_c for et lag som blir med i en eksisterende rad. Samme tall
    // (det `shorthandOf` skriver) er greit; et annet ville flyttet hele raden.
    const l = added[0];
    if (Math.abs(Number(l.dc) - Number(parsed.dc)) > 0.5) {
      errors.push(`the row of ${esc(parsed.row_with)} puts Ø${fmtNumber(l.dia, 0)} at d<sub>c</sub> ${fmtNumber(l.dc, 1)} — leave out d<sub>c</sub>`);
    }
  }
  if (parsed.rowRequested && !parsed.row_with) {
    notes.push(`no layer on the ${parsed.edge} edge to share a row with — own row`);
  }
  return { errors, notes, parsed, ids: sim.ids, added, next: sim.next };
}

/**
 * Hva linja BLIR, i ord, før brukeren trykker Enter (v6 §5). Regnet på tilstanden
 * `planShorthand` gir — den samme `applyShorthand` som «Add» bruker.
 *
 * Et vanlig lag uten merknader gir NØYAKTIG den gamle linja.
 *
 * @param {object|null} p svaret fra `parseShorthand`
 * @param {object} state
 * @returns {string} HTML
 */
export function shorthandPreview(p, state = {}) {
  if (!p) return '';
  const plan = planShorthand(p, state);
  if (p.error) return `<span class="text-rose-400">✕ ${plan.errors[0]}</span>`;
  const q = plan.parsed;
  // Gruppene slik de BLIR lagt inn: et antall som regnes ut (`fit`) står først i
  // lagene `planShorthand` la inn på kopien, ikke i den tolkede linja.
  const added = plan.added;
  const groups = shorthandGroups(q).map((g, k) => (g.fit && added[k]
    ? { ...g, count: added[k].count, ...(Number(added[k].y_offset) ? { y_offset: added[k].y_offset } : {}) }
    : g));
  const fitText = (g, k) => {
    if (!g.fit || !added[k]) return '';
    const f = barsFitAtSpacing(added[k], barGeometry(plan.next), plan.next);
    return ` (fits ${f.count} in ${fmtNumber(f.inner_width, 0)} mm${f.interleaved_with ? `, interleaved with ${esc(f.interleaved_with)}` : ''})`;
  };
  const dcText = (l) => fmtNumber(l.dc, 1);
  const dcPart = `d<sub>c</sub> ${[...new Set(added.map(dcText))].join(' / ')}${q.dcGiven ? '' : ' (derived 🔒)'}`;
  const area = groups.reduce((sum, g) => sum + layerArea(g), 0);
  const tail = (plan.errors.length ? ` · <span class="text-rose-400">✕ ${plan.errors.join('; ')}</span>` : '')
    + (plan.notes.length ? ` · <span class="text-amber-300">${plan.notes.join('; ')}</span>` : '');

  const plain = groups.length === 1 && !q.rowRequested && !(Number(groups[0].spacing) > 0 && groups[0].mode === 'bars');
  if (plain) {
    const g = groups[0];
    return `→ ${g.mode === 'bars' ? `${g.count} × Ø${g.dia}` : `Ø${g.dia} c/c ${fmtNumber(g.spacing, 0)}`} · `
      + `${q.edge === 'bottom' ? 'Bottom' : 'Top'} · ${dcPart} · A<sub>s</sub> ${fmtArea(area)} mm²${tail}`;
  }

  const parts = [groups.map((g, k) => (g.mode === 'bars'
    ? `${g.count} × Ø${g.dia}${Number(g.spacing) > 0 ? ` c/c ${fmtNumber(g.spacing, 0)}` : ''}${Number(g.y_offset) ? ` o${fmtNumber(g.y_offset, 0)}` : ''}${fitText(g, k)}`
    : `Ø${g.dia} c/c ${fmtNumber(g.spacing, 0)}`)).join(' + ')];
  parts.push(q.edge === 'bottom' ? 'Bottom' : 'Top');
  if (q.row_with) parts.push(`same row as ${esc(q.row_with)}`);
  else if (groups.length > 1) parts.push('one new row');
  // Mønsteret bare når raden faktisk går opp — «interleaved» om jern som ligger
  // oppå hverandre ville vært nettopp den stille løgnen vi retter.
  if (!plan.errors.length && added.length) {
    const row = layerRows(plan.next.layers).find((r) => r.layers.some((l) => l.id === added[0].id));
    if (row && row.layers.length > 1 && q.mode === 'bars') parts.push(rowPatternText(row, plan.next));
  }
  parts.push(dcPart);
  parts.push(`A<sub>s</sub> ${fmtArea(area)} mm²`);
  return `→ ${parts.join(' · ')}${tail}`;
}

/**
 * Kodene fra v6 (sak #102) som peker på ETT lag eller ÉN bøylerad. `validate()` gir
 * dem en norsk melding med navnet i; den engelske teksten fra `CODE_MESSAGES` er
 * generell, så hvilket lag det gjelder legges til her — lest av feltstien
 * (`layers.2.count`, `shear.stirrups.1.legs`), ikke av den norske teksten.
 *
 * Bare for de nye kodene: de gamle meldingene skal se ut som før.
 */
const V6_LOCATED_CODES = new Set([
  'row_with_dangling', 'row_with_cycle', 'row_with_other_edge', 'row_with_prestress',
  'row_with_mode_mismatch', 'row_bars_too_close', 'row_bars_outside_stirrup',
  'stirrup_kind_invalid', 'stirrup_legs_invalid', 'stirrup_leg_y_invalid',
  'stirrup_row_spacing_ignored', 'stirrup_legs_too_close', 'stirrup_leg_without_bar',
  'spacing_layer_in_beam', 'stirrup_fywk_too_high', 'stirrup_fywk_out_of_range',
]);

/** « (layer L2)» / « (stirrup row S2)» for en v6-kode, ellers tom streng. HTML-escapet. */
export function validationWhere(issue, state = {}) {
  if (!issue) return '';
  const path = String(issue.field || '');
  // De gamle bøylekodene peker også på én rad; med FLERE rader må meldingen si hvilken,
  // ellers står samme tekst to ganger uten at noen kan se hvorfor. Med én rad: som før.
  const manyRows = ((state.shear || {}).stirrups || []).length > 1 && /^shear\.stirrups\.\d/.test(path);
  if (!V6_LOCATED_CODES.has(issue.code) && !manyRows) return '';
  let m = path.match(/^layers\.(\d+)\b/);
  if (m) {
    const l = (state.layers || [])[Number(m[1])];
    return l ? ` <span class="opacity-75">(layer ${esc(l.id)})</span>` : '';
  }
  m = path.match(/^shear\.stirrups\.(\d+)\b/);
  if (m) {
    const st = ((state.shear || {}).stirrups || [])[Number(m[1])];
    return st ? ` <span class="opacity-75">(stirrup row ${esc(st.id)})</span>` : '';
  }
  return '';
}

/**
 * Hvilket lag / hvilken bøylerad en valideringsmelding gjelder, lest av feltstien
 * (`layers.2.count` → laget, `shear.stirrups.1.legs` → bøyleraden, `shear.stirrups`
 * → bøyleboksen). `null` når meldingen ikke peker på noe i armeringen.
 */
export function issueTarget(issue, state = {}) {
  const path = String(issue?.field || '');
  let m = path.match(/^layers\.(\d+)\b/);
  if (m) {
    const l = (state.layers || [])[Number(m[1])];
    return l ? { kind: 'layer', id: l.id } : null;
  }
  m = path.match(/^shear\.stirrups\.(\d+)\b/);
  if (m) {
    const st = ((state.shear || {}).stirrups || [])[Number(m[1])];
    return st ? { kind: 'stirrup', id: st.id } : null;
  }
  if (path === 'shear.stirrups') return { kind: 'shear', id: '' };
  return null;
}

/**
 * Tallene bak en valideringsmelding, på engelsk: «Ø12 (L3) and Ø16 (L2) have 14.0 mm
 * clear, EC2 8.2(2) needs 21.0 mm», «A_sw/s 0.524 < minimum 0.600 mm²/mm» osv.
 *
 * `CODE_MESSAGES` er generell («bars in a row are too close»), og `validate()` svarer
 * på norsk — men MED tallene. For radkodene regnes tallene på nytt med de samme
 * modellfunksjonene (`rowClearance`, som `rowSpacingIssues` i section.js); for
 * bøylekodene leses de ut av modellens melding, fordi den er eneste kilde til
 * s_l,max og s_t,max uten å regne d på nytt her. Finnes ikke tallene, er svaret tomt
 * og meldingen er den generelle, som før.
 */
export function validationDetail(issue, state = {}) {
  if (!issue) return '';
  const msg = String(issue.message || '');
  const nums = (re) => [...msg.matchAll(re)].map((x) => Number(x[1])).filter(Number.isFinite);
  const t = issueTarget(issue, state);
  switch (issue.code) {
    case 'row_bars_too_close': {
      const c = t && t.kind === 'layer' ? rowClearance(state, t.id) : null;
      return c && c.worst ? clearanceText(c.worst, c.failing) : '';
    }
    case 'row_bars_outside_stirrup': {
      const c = t && t.kind === 'layer' ? rowClearance(state, t.id) : null;
      return c && c.outside ? `the outer ${barName(c.outside.bar)} is ${fmtNumber(c.outside.over, 1)} mm outside the stirrup's inner face` : '';
    }
    case 'asw_below_minimum': {
      if (/N\/mm/.test(msg) && !/mm²/.test(msg)) {
        const v = nums(/(\d+(?:\.\d+)?) N\/mm/g);
        return v.length >= 2 ? `Σ A_sw/s·f_ywk = ${fmtNumber(v[0], 1)} N/mm, minimum 0.08·√f_ck·b_w = ${fmtNumber(v[1], 1)} N/mm (EC2 9.2.2(5))` : '';
      }
      const v = nums(/(\d+(?:\.\d+)?) mm²\/mm/g);
      return v.length >= 2 ? `A_sw/s = ${fmtNumber(v[0], 3)} mm²/mm, minimum ${fmtNumber(v[1], 3)} mm²/mm (EC2 9.2.2(5))` : '';
    }
    case 'stirrup_spacing_exceeds_max':
    case 'stirrup_row_spacing_ignored': {
      const v = nums(/(\d+(?:\.\d+)?) mm/g);
      return v.length >= 2 ? `s = ${fmtNumber(v[0], 0)} mm > s_l,max = 0.75·d = ${fmtNumber(v[1], 1)} mm (EC2 9.2.2(6))` : '';
    }
    case 'stirrup_fywk_too_high':
    case 'stirrup_fywk_out_of_range': {
      const v = nums(/f_ywk = (\d+(?:\.\d+)?) MPa/g);
      if (!v.length) return '';
      return issue.code === 'stirrup_fywk_too_high'
        ? `f_ywk = ${fmtNumber(v[0], 0)} MPa > 600 MPa`
        : `f_ywk = ${fmtNumber(v[0], 0)} MPa < 400 MPa`;
    }
    case 'stirrup_legs_too_close': {
      const v = nums(/(-?\d+(?:\.\d+)?) mm/g);
      const ys = nums(/y = (-?\d+(?:\.\d+)?)/g);
      return v.length >= 2 && ys.length >= 2
        ? `legs at y = ${fmtNumber(ys[0], 1)} and ${fmtNumber(ys[1], 1)} mm are ${fmtNumber(v[0], 1)} mm apart, need ≥ ${fmtNumber(v[1], 1)} mm — use fewer legs`
        : '';
    }
    case 'stirrup_leg_without_bar': {
      const ys = nums(/y = (-?\d+(?:\.\d+)?) mm/g);
      const many = msg.match(/\((\d+) bein uten jern\)/);
      return ys.length
        ? `leg at y = ${fmtNumber(ys[0], 1)} mm wraps no bar${many ? ` (${many[1]} legs without a bar)` : ''} — use fewer legs or more bars`
        : '';
    }
    case 'spacing_layer_in_beam': {
      const v = nums(/(\d+(?:\.\d+)?) mm²\/m\b/g);
      const w = nums(/(\d+(?:\.\d+)?) mm bred/g);
      const n = msg.match(/(\d+) jern/);
      return v.length && w.length
        ? `counted per metre width: ${fmtNumber(v[0], 0)} mm²/m, but the beam is ${fmtNumber(w[0], 0)} mm wide — convert to ${n ? `${n[1]} bars` : 'n bars'}`
        : '';
    }
    case 'stirrup_legs_spacing_exceeds_max': {
      const v = nums(/(\d+(?:\.\d+)?) mm/g);
      return v.length >= 2 ? `largest gap between legs ${fmtNumber(v[0], 1)} mm > s_t,max = ${fmtNumber(v[1], 1)} mm (EC2 9.2.2(8)) — add inner stirrups or links` : '';
    }
    default:
      return '';
  }
}

/** Lag-id og bøylerad-id → alvorlighet, for å markere radene i skjemaet. */
export function issueFlags(issues = [], state = {}) {
  const out = new Map();
  for (const i of issues) {
    const t = issueTarget(i, state);
    if (!t || !t.id) continue;
    const key = `${t.kind}:${t.id}`;
    if (out.get(key) !== 'error') out.set(key, i.severity === 'error' ? 'error' : 'warning');
  }
  return out;
}

/**
 * Eksemplene i `examples/` (v6, sak #102), med en tittel en ingeniør kjenner igjen.
 * Filnavnene er kontrakten; innholdet kan endres uten at lista gjør det.
 */
// Alle fire avviker fra standardverdiene på samme måte (α_cc = 1,0 og stål med
// fastning, `elasticplastic`); det skal stå i tittelen, ellers tror brukeren at
// resultatet er det skjemaet gir for samme snitt. `v6-ui.test.mjs` sjekker tittelen
// mot fila (mål og avvik), så den ikke blir stående hvis eksemplet endres.
const EXAMPLE_DEVIATION = ' (α_cc = 1.0, steel with strain hardening)';
export const EXAMPLE_FILES = Object.freeze([
  { file: 'ex1-wide-beam-two-groups.json', title: `Wide beam 1000 × 350 — Ø16 + Ø12 in one row, outer + 2 inner stirrups${EXAMPLE_DEVIATION}` },
  { file: 'ex2-beam-interleaved-and-link.json', title: `Beam 400 × 600 — Ø25 + Ø16 interleaved, stirrup + link${EXAMPLE_DEVIATION}` },
  { file: 'ex3-mixed-fywk.json', title: `Beam 400 × 600 — two stirrup rows with different f_ywk${EXAMPLE_DEVIATION}` },
  // Ex4 bærer MED VILJE én advarsel: én 2-bens bøyle over 1000 mm overskrider s_t,max
  // (EC2 9.2.2(8)). Tittelen sier det, så ingen tror referansen er et ferdig snitt.
  { file: 'ex4-reference-single-group.json', title: `Wide beam 1000 × 350 — reference: one bar group, one 2-leg stirrup (exceeds s_t,max)${EXAMPLE_DEVIATION}` },
]);

/**
 * Adressen til en eksempelfil, RELATIV TIL MODULEN (`js/ui.js` → `../examples/`).
 * Ikke `/examples/…`: på GitHub Pages ligger modulen under
 * `/structural_tools/concrete_section_calculator/`, og en rotrelativ sti ville
 * truffet en 404 der mens den virket på localhost.
 */
export function exampleUrl(file, base = import.meta.url) {
  return new URL(`../examples/${encodeURIComponent(file)}`, base).href;
}

/** Kortform for grunnen en delt rad ikke kan følges (`rowLinkProblem`). */
const ROW_PROBLEM_TEXT = Object.freeze({
  row_with_dangling: 'no such layer',
  row_with_cycle: 'loop',
  row_with_other_edge: 'other edge',
  row_with_prestress: 'prestressed layer',
  row_with_mode_mismatch: 'a bar count and bars per metre cannot share a row',
});

/**
 * Rekkefølgen i en rad i ord: «auto-interleaved 16-12-16-12-16-12-16» når raden
 * fordeles automatisk, ellers «at c/c» — lest av jernene `barPositions` faktisk
 * legger ut, venstre mot høyre, ikke av en regel skrevet av her.
 */
function rowPatternText(row, state) {
  const g = barGeometry(state);
  const opts = barPlacementOpts(state);
  const bars = [];
  for (const l of row.layers) for (const b of barPositions(l, g, opts) || []) bars.push(b);
  bars.sort((a, b) => a.y - b.y);
  const seq = bars.map((b) => fmtNumber(b.dia, 0)).join('-');
  const allCc = row.layers.every((l) => Number(l.spacing) > 0);
  const anyCc = row.layers.some((l) => Number(l.spacing) > 0);
  const how = allCc ? 'at c/c' : anyCc ? 'auto + c/c' : 'auto-interleaved';
  return `${how} ${seq}`;
}

/* ================================================================== *
 * UI-et
 * ================================================================== */

/* ================================================================== *
 * Resultatvisning — rene strengbyggere
 *
 * Ligger på MODULNIVÅ og ikke inne i `createUI`: de rører ikke DOM-en, bare
 * `result`, og da kan de testes i `node --test` uten en nettleser. Det er
 * nettopp her feilen `governingLabel` bar på kunne levd uoppdaget — den
 * returnerte alltid `null`, og ingen test kunne nå den.
 * ================================================================== */

/**
 * Navn/id på GOVERNING kombinasjon — vises ved siden av η/M_Rd slik at det
 * alltid er synlig at toppnivåfeltene gjelder ÉN bestemt rad, ikke et
 * gjennomsnitt eller den siste raden brukeren rørte (§4.3, §4.7).
 */
export function governingLabel(result) {
  // `governing` og `combinations` ligger i ANALYSEBLOKKA, ikke på toppnivå
  // (`engine.py:1299-1301`, og likedan for M–κ og M–N). Funksjonen leste dem
  // på `result` selv og returnerte derfor ALLTID `null` — merkelappen har
  // aldri vært synlig. `analysisBlock`/`governingCombo` i `results.js` er de
  // samme oppslagene rapporten bruker, så de to kan ikke komme i utakt.
  const id = analysisBlock(result)?.governing;
  if (!id) return null;
  const combo = governingCombo(result);
  return combo && combo.name ? `${combo.name} (${id})` : id;
}

/**
 * `V_Rd` og `V_Ed` under skjærmerket i hovedresultatet.
 *
 * `η_V` alene sier hvor langt man er fra grensa, men ikke hva grensa ER — og
 * det er kapasiteten en ingeniør skriver ned. Tallet sto bare i skjærpanelet
 * lenger nede og i rapporten; nå står det der utnyttelsen står.
 *
 * `governing_mode` avgjør hvilket tall som ER `V_Rd`: `V_Rd,c` alene uten
 * bøyler, ellers `min(V_Rd,s ; V_Rd,max)`. `V_Rd,c` LEGGES ALDRI TIL `V_Rd,s`
 * (EC2 6.2.3(2)) — de tre tallene står ved siden av hverandre i panelet under,
 * og her vises bare det ene som gjelder.
 */
function vRdLine(combo) {
  const sh = combo && combo.shear;
  if (!sh || !sh.evaluated) return '';
  const vRd = toNum(sh.V_Rd);
  if (vRd === null) return '';
  return `<div class="text-[11px] opacity-70 num">V<sub>Rd</sub> ${fmtForceKN(vRd)} kN`
    + ` · V<sub>Ed</sub> ${fmtForceKN(toNum(sh.V_Ed))} kN</div>`;
}

/**
 * Skjærmerket: ETT eget tall, ved siden av η — ALDRI slått sammen med det.
 * De svarer på to ulike spørsmål, og en rad med stor `V_Ed` og lite `M_Ed`
 * kan styre skjær uten å være i nærheten av å styre bøying. Samme utforming
 * som rapporten (`report.js`), slik at skjerm og papir viser samme merke.
 *
 * `null` når INGEN kombinasjon fikk skjær evaluert — da skal det ikke stå
 * noe oppdiktet merke der.
 */
export function shearBadge(result) {
  const combo = shearGoverningCombo(result);
  if (!combo) return '';
  const eta = shearHeadlineUtilisation(result);
  const st = utilisationStatus(eta);
  return `<div class="rounded-lg border px-3 py-1.5 ${esc(st.classes)}">
    <div class="text-[11px] uppercase tracking-wide opacity-80">Shear <span class="normal-case">η<sub>V</sub></span></div>
    <div class="text-2xl font-bold num">${fmtRatio(eta, 2)}</div>
    <div class="text-[11px] opacity-70 num">${esc(SHEAR_UTILISATION_LABEL)} · ${esc(comboLabel(combo))}</div>
    ${vRdLine(combo)}
  </div>`;
}

/**
 * Skjærpanelet i høyre kolonne. Samme tall, samme rekkefølge og samme note
 * som rapportens skjærkapittel (`report.js`) — `V_Rd,c` LEGGES ALDRI TIL
 * `V_Rd,s` (EC2 6.2.3(2)); `governing_mode` velger hvilket tall som ER
 * `V_Rd`. Tre V_Rd-tall ved siden av hverandre er akkurat der en leser
 * ellers ville gjettet på en sum.
 *
 * Vises UANSETT analyse: motoren fyller `shear` i alle tre analyseblokkene
 * (`engine.py`), og `shearGoverningCombo` leser gjennom `analysisBlock`.
 */
export function shearPanel(result, stirrups = []) {
  const combo = shearGoverningCombo(result);
  const sh = combo?.shear;
  if (!sh || !sh.evaluated) {
    return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
      <div class="text-xs text-slate-400 mb-1.5">Shear (EC2 6.2)</div>
      <p class="text-[12px] text-slate-500">No shear capacity could be evaluated for any load combination.</p></div>`;
  }
  const asw = (v) => (v === null || v === undefined ? DASH : fmtNumber(v, 4));
  return panel('Shear (EC2 6.2)', [
    ['Governing combination', esc(comboLabel(combo)), ''],
    ['V<sub>Ed</sub>', fmtForceKN(sh.V_Ed), 'kN'],
    ['V<sub>Rd</sub>', fmtForceKN(sh.V_Rd), 'kN'],
    [SHEAR_UTILISATION_LABEL, fmtRatio(sh.utilisation, 2), ''],
    ['Governing mode', esc(shearGoverningModeLabel(sh.governing_mode)), ''],
    ['V<sub>Rd,c</sub>', fmtForceKN(sh.V_Rd_c), 'kN'],
    ['V<sub>Rd,s</sub>', fmtForceKN(sh.V_Rd_s), 'kN'],
    ['V<sub>Rd,max</sub>', fmtForceKN(sh.V_Rd_max), 'kN'],
    ['d (shear)', fmtLength(sh.d, 1), 'mm'],
    ['z = z<sub>factor</sub>·d', fmtLength(sh.z, 1), 'mm'],
    ['A<sub>sl</sub>', fmtArea(sh.Asl), 'mm²'],
    // Blandet f_ywk: rå sum mot minimum er epler mot pærer. Da står den omregnede
    // summen (`asw_s_equiv`, i laveste f_ywk) rett over minimumet, og den rå er merket.
    ...(shearMixedFywk(sh) && sh.asw_s_equiv !== null && sh.asw_s_equiv !== undefined
      ? [['Σ A<sub>sw</sub>/s <span class="text-slate-500">(mixed f<sub>ywk</sub>, not comparable)</span>', asw(sh.asw_s), 'mm²/mm'],
        ['A<sub>sw</sub>/s,equiv <span class="text-slate-500">(in lowest f<sub>ywk</sub>)</span>', asw(sh.asw_s_equiv), 'mm²/mm']]
      : [['A<sub>sw</sub>/s', asw(sh.asw_s), 'mm²/mm']]),
    ['A<sub>sw</sub>/s,min', asw(sh.asw_s_min), 'mm²/mm'],
    [`A<sub>sw</sub>/s,required${shearMixedFywk(sh) ? ' (at the lowest f<sub>ywk</sub>)' : ''}`, asw(sh.asw_s_required), 'mm²/mm'],
    ['s<sub>l,max</sub>', fmtLength(sh.sl_max, 0), 'mm'],
    ['s<sub>t,max</sub>', fmtLength(sh.st_max, 0), 'mm'],
  ]) + shearRowsHtml(sh, stirrups) + `<p class="text-[11px] text-slate-500 mt-1 leading-snug">V<sub>Rd,c</sub> is never added to ` +
    `V<sub>Rd,s</sub> (EC2 6.2.3(2)) — the governing mode decides which one is V<sub>Rd</sub>. ` +
    `V<sub>Rd,c</sub> is reported either way: it is the number that says whether stirrups were needed at all.</p>`;
}

/**
 * Bøyleradene i skjærpanelet (v6 §5): én linje per rad med bidraget til V_Rd,s, og
 * detaljeringskontrollene radmodus gir (s_t, og minimumet i kraftform når f_ywk er
 * blandet). TOM streng utenfor radmodus — et gammelt svar får panelet som før.
 */
export function shearRowsHtml(sh, stirrups = []) {
  if (!shearRowsMode(sh)) return '';
  const lines = shearRowLines(sh, stirrups);
  // Kolonnene og cellene er `SHEAR_ROW_COLUMNS`/`shearRowCells` fra results.js —
  // de samme rapporten bruker, så skjerm og papir viser like kolonner og like tall
  // (også «counted»/«not counted»).
  const rowsHtml = lines.map((l) => {
    const off = l.status === 'not_counted';
    const tone = off ? 'text-slate-500 line-through' : '';
    const cells = shearRowCells(l).map((txt, k) => {
      const col = SHEAR_ROW_COLUMNS[k];
      if (col.key === 'status') {
        const cls = l.status === 'counted' ? 'text-emerald-300' : off ? 'text-amber-300' : 'text-amber-200';
        return `<td class="pl-2 ${cls}">${esc(txt)}</td>`;
      }
      if (col.key === 'id') return `<td class="py-0.5 text-slate-400">${esc(txt)}</td>`;
      const struck = col.key === 'kind' ? '' : tone;
      return `<td class="${col.num ? 'text-right ' : ''}${struck}">${esc(txt)}</td>`;
    }).join('');
    return `<tr class="border-b border-slate-800" data-shear-row="${esc(l.id)}">${cells}</tr>`;
  }).join('');
  const head = SHEAR_ROW_COLUMNS.map((c) => `<th class="font-medium${c.num ? ' text-right' : ''}${c.key === 'status' ? ' pl-2' : ''}">${c.html}</th>`).join('');
  const checks = shearDetailingRows(sh).map((c) => {
    const cls = c.ok === false ? 'text-rose-300' : c.ok === true ? 'text-emerald-300' : 'text-slate-400';
    return `<div class="flex justify-between gap-2" data-shear-check="${c.key}"><span class="text-slate-400">${esc(c.label)}</span>` +
      `<span class="num ${cls}">${fmtNumber(c.left, c.decimals)} / ${fmtNumber(c.right, c.decimals)} ${c.unit} · ${checkText(c.ok)}</span></div>`;
  }).join('');
  return `<div class="mt-2" data-role="shear-rows">
    <div class="text-[11px] text-slate-400 mb-0.5">Stirrup rows — contribution to V<sub>Rd,s</sub></div>
    <table class="w-full text-[11px] num">
      <thead><tr class="text-slate-500 text-left border-b border-slate-700">${head}</tr></thead>
      <tbody>${rowsHtml}</tbody></table>
    <div class="text-[11px] mt-1 space-y-0.5">${checks}</div>
  </div>`;
}

/* ================================================================== *
 * Serviceability (SLS) — EC2 7.2/7.3.4
 * global-devspecs/concrete_section_calculator-sls.md §6.2
 *
 * EGEN SEKSJON, INGEN NY CHIP — brukerens beslutning (spec §0.1). Denne
 * seksjonen dukker opp BARE når `result.sls` finnes, og motoren setter det
 * feltet bare når payloaden hadde et `sls`-objekt OG minst én rad var
 * `characteristic`/`quasi_permanent` (`engine.py`, spec §4). Ingen SLS-rader
 * ⇒ ingen kort her, ingen ekstra kostnad — akkurat som `shearBadge` over.
 *
 * RENE STRENGBYGGERE, SAMME GRUNN SOM `governingLabel`/`shearBadge`/
 * `shearPanel`: de rører ikke DOM-en og kan derfor testes i `node --test`
 * uten jsdom (`ui.test.mjs`), mens selve monteringen i `renderResult()`
 * bare verifiseres i nettleseren.
 * ================================================================== */

/**
 * `#res-summary` sin bakre halvdel (spec §6.2): «· w_k 0.21/0.30 mm» med
 * grense, «· w_k 0.21 mm» uten (klasse med `w_max: null`, f.eks. XD3), eller
 * en TOM streng når INGEN rad fikk en rissvidde regnet — «Er ingen rissvidde
 * regnet, står det ingenting. Ikke mer.»
 */
export function slsSummarySuffix(result) {
  const worst = slsHeadlineCrack(result);
  if (!worst) return '';
  return ` · w<sub>k</sub> ${crackPair(worst, 2, 2)} mm`;
}

/**
 * «0.236/0.30» — rissvidden mot sin grense, som ETT uttrykk.
 *
 * ÉN SKRIVER for formen. Både sammendragslinja øverst og radlinjene under
 * bruker den, og de skrev den hver sin gang før: sammendraget som
 * `w_k/w_max` og raden som to atskilte felt med hver sin merkelapp. Når
 * formen står ett sted, kan de heller ikke gli fra hverandre.
 *
 * Er det ingen grense (XD3, ingen klasse valgt), står tallet ALENE — ikke med
 * en tankestrek etter skråstreken, som ville sett ut som et tall som glapp.
 * Grunnen står i utledningen, der det er plass til å si den.
 */
function crackPair(crack, wkDecimals = 2, wmaxDecimals = 2) {
  if (!crack) return DASH;
  // Desimalene er kallerens: sammendraget øverst har plass til to, radlinja
  // viser tre fordi det er DER man leser marginen. Grensa står med to begge
  // steder — den er en gitt verdi, ikke et regnet tall.
  const wk = fmtNumber(crack.w_k, wkDecimals);
  return crack.w_max === null || crack.w_max === undefined
    ? wk
    : `${wk}/${fmtNumber(crack.w_max, wmaxDecimals)}`;
}

/**
 * VELGEREN FOR HVA SEKSJON 6 VISER: envelopen, eller én lastkombinasjon.
 *
 * Envelopen er standardsvaret fordi den svarer på spørsmålet man har FØRST —
 * holder snittet i det hele tatt — og fordi den ser på alle radene samtidig, én
 * for hver grensetilstand. MÅLT med tre kombinasjoner: bøyningen kom fra C2
 * (η 0,92) og skjæret fra C3 (η 0,87), mens den aktive raden var C1 (η 0,29).
 * Uten en envelope måtte man klikket seg gjennom hver rad for å finne det ut.
 *
 * Så kommer det andre spørsmålet — hva skjer i AKKURAT denne lasten — og det er
 * det knappene er til for.
 *
 * VISES BARE MED MER ENN ÉN RAD. Med én kombinasjon er envelopen den raden, og
 * to knapper som gir nøyaktig samme skjermbilde er en beslutning brukeren ikke
 * har.
 *
 * Merkene er de SAMME `.chip`-knappene som lastkombinasjonstabellen bruker, med
 * samme `data-on`. En ny knappestil her ville sagt at dette er en annen slags
 * valg enn det i seksjon 4, og det er det ikke.
 */
function resultViewChips(result, view) {
  const combos = allCombinations(result);
  if (combos.length <= 1) return '';
  const chip = (id, label, title) => `<button type="button" class="chip !py-0.5 !px-2 !text-[11px] shrink-0"
      data-result-view="${esc(id)}" data-on="${String(view === id)}" title="${esc(title)}">${esc(label)}</button>`;
  return `<div class="flex flex-wrap items-center gap-1.5 mb-3 text-[11px]">
    <span class="opacity-60 pr-1">Showing</span>
    ${chip(RESULT_VIEW_ENVELOPE, 'Envelope', `Worst of ${combos.length} load combinations, one per limit state`)}
    ${combos.map((c) => chip(c.id, c.id, c.name || c.id)).join('')}
  </div>`;
}

/**
 * Grensetilstandene som ble kontrollert, én linje hver.
 *
 * Toppkortet viste før alt om hverandre i én brytende rad — η, M_Rd, bruddform,
 * skjærmerke, status — mens rissvidden lå 1 285 px lenger ned i et eget
 * kapittel. Et snitt har flere grenser, og de er SIDESTILTE: bøyning, skjær,
 * rissvidde, spenning. Hver er ett spørsmål med ett svar, og da skal de stå som
 * like linjer under hverandre, ikke som fire ulike ting.
 *
 * DEN SOM IKKE GJELDER, VISES IKKE — `limitStateRows()` tar det valget, og den
 * er ÉN kilde: rapporten skal kunne lese den samme lista.
 */
function limitStateHtml(result, view) {
  const rows = limitStateRows(result);
  if (!rows.length) return '';
  // Radnavnet bak linja opplyser bare i ENVELOPE-visning, der linjene kan komme
  // fra ulike rader. Har man valgt én kombinasjon, står den allerede uthevet i
  // velgeren over, og «C2» bak hver linje gjentar et valg brukeren nettopp tok.
  //
  // Kriteriet er VISNINGEN, ikke om `governing` og `shear_governing` er like:
  // i envelopen kan én rad godt styre begge, og da skal navnet fortsatt stå —
  // det er nettopp da det er verdt å vite at det er samme last.
  const flere = view === RESULT_VIEW_ENVELOPE && allCombinations(result).length > 1;
  return `<div class="mt-3 border-t border-slate-100/10 pt-2 space-y-1">${rows.map((r) => {
    const st = utilisationStatus(r.eta);
    // DELER IKKE FØR NULLSJEKKEN. `null / 1` er `0`, og `fmtNumber(0)` gir
    // «0.000» — en manglende grense ville stått som en grense på null, altså et
    // krav ingen kan oppfylle. `fmtNumber(null)` gir tankestreken.
    //
    // Det er ikke en teoretisk sak: XD3 har ingen anbefalt rissviddegrense i
    // tabellen modulen bruker, så `w_max` ER null der samtidig som `w_k` er
    // regnet. MÅLT på XD3-plata: w_k = 0,13886 mm.
    const side = (label, value, decimals) => {
      const n = value === null || value === undefined ? null : value / r.scale;
      return `${esc(label)} ${fmtNumber(n, decimals)}`;
    };
    const left = side(r.left, r.leftValue, r.decimals);
    // Grensa har sin EGEN presisjon: `w_max` er 0,30 og ikke 0,300 — den er en
    // gitt verdi, ikke et regnet tall.
    const right = `${side(r.right, r.rightValue, r.rightDecimals ?? r.decimals)} ${esc(r.unit)}`;
    const mark = r.ok === true ? '✓' : r.ok === false ? '✕' : '–';
    // HVILKEN RAD GAV TALLET. Linjene er en envelope, og per grensetilstand hver
    // for seg: målt med tre kombinasjoner kom bøyningslinja fra C2 og
    // skjærlinja fra C3, mens den aktive var C1. Uten navnet ser leseren fire
    // tall uten å vite at de kommer fra ulike laster — og vet heller ikke
    // hvilken rad hen skal gå tilbake til for å se nærmere på det verste.
    //
    // Vises BARE når det finnes mer enn én rad å velge mellom. Med én
    // kombinasjon er «C1» bak hver linje ren støy: det finnes ikke noe annet
    // sted tallet kunne kommet fra.
    const tag = flere && r.combo
      ? `<span class="shrink-0 pl-1 text-[11px] opacity-50" title="${esc(r.combo.name)}">${esc(r.combo.id)}</span>`
      : '';
    return `<div class="flex items-baseline gap-x-3 text-[12px] num">
      <span class="w-[9rem] shrink-0 opacity-80">${esc(r.label)}</span>
      <span class="opacity-70">${left} / ${right}</span>
      <span class="ml-auto pl-2 shrink-0 font-semibold ${esc(st.text || '')}">η ${fmtRatio(r.eta, 2)}</span>
      <span class="w-[1.2rem] shrink-0 text-right">${mark}</span>
      ${tag}
    </div>`;
  }).join('')}</div>`;
}

/**
 * Én linje per SLS-rad (spec §6.2), synlig uten et klikk. En rad UTEN
 * tilstand (§1.2, f.eks. `no_equilibrium_cracked`) blir type, M_Ed og grunnen
 * i klartekst — ALDRI en rekke tankestreker som ser ut som tall som ble
 * regnet og bare tilfeldigvis ble `null`.
 */
function slsRowLine(row) {
  const typeLabel = esc(slsRowTypeLabel(row.type));
  const nameLabel = esc(comboLabel(row));
  const mEd = `M<sub>Ed</sub> ${fmtMomentKNm(row.M_Ed)} kNm`;
  if (!row.state) {
    return `<div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1 border-b border-slate-800 last:border-0 num">
      <span class="text-slate-200">${nameLabel}</span><span class="text-slate-500">${typeLabel}</span>
      <span class="text-slate-500">${mEd}</span>
      <span class="text-amber-200/80 ml-auto text-right">${esc(slsReasonText(row.state_reason))}</span>
    </div>`;
  }
  const sigmaC = row.stress ? fmtStress(row.stress.sigma_c, 1) : DASH;
  const sigmaS = row.stress && toNum(row.stress.sigma_s) !== null ? fmtStress(row.stress.sigma_s, 1) : DASH;
  const eta = slsRowUtilisation(row);
  // ⚠ WRAPPINGEN LIGGER I DEN INDRE GRUPPA, IKKE I RADEN. Målt før denne
  // rettelsen: under ~600 px brøt den ytre `flex-wrap`-raden, og η — radens
  // ENE viktigste tall — havnet alene på en linje for seg selv, visuelt løsrevet
  // fra navnet det hører til. Nå wrapper de fem mellomtallene innbyrdes mens
  // navnet står til venstre og η blir stående til høyre ved enhver bredde.
  // `min-w-0` er det som gjør det mulig: uten den nekter en flex-boks å bli
  // smalere enn innholdet sitt, og gruppa dytter η ut av raden igjen.
  return `<div class="flex items-baseline gap-x-3 py-1 border-b border-slate-800 last:border-0 num">
    <span class="text-slate-200 shrink-0">${nameLabel}</span>
    <span class="text-slate-500 shrink-0">${typeLabel}</span>
    <span class="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
      <span>${mEd}</span>
      <span>σ<sub>c</sub> ${sigmaC} MPa</span>
      <span>σ<sub>s</sub> ${sigmaS} MPa</span>
      <span>w<sub>k</sub> ${crackPair(row.crack, 3, 2)} mm</span>
    </span>
    <span class="ml-auto pl-2 shrink-0">η ${eta === null ? DASH : fmtRatio(eta, 2)}</span>
  </div>`;
}

/**
 * SLS-kontrollene, samme hake/kryss/strek-mønster som `checkRows`-blokka i
 * `renderResult()` — men bygd av `slsCheckRows()` (`results.js`), IKKE
 * `checkRows()`: en `not_applicable`-nøkkel skal vises MED sin grunn og uten
 * symbol, ikke som en tredje variant av ubesvart (spec §10, A3-kravet).
 */
function slsChecksHtml(sls) {
  return slsCheckRows(sls).map((r) => {
    if (!r.applicable) {
      // Grunnen er en SETNING, ikke en status: den skyves til høyre med
      // `ml-auto` som statusene ellers, men settes VENSTREJUSTERT og med en
      // bredde-tak. Høyrejustert ble den ragget i venstrekanten og endte med
      // ett ord alene på siste linje — målt på «(only XD, XF and XS are)».
      return `<div class="flex items-start gap-3 py-1 text-slate-500">
        <span class="w-[1ch] shrink-0"></span><span>${esc(r.label)}</span>
        <span class="ml-auto max-w-[55%] text-left">${esc(r.reason)}</span></div>`;
    }
    const symbol = r.ok === true ? '✓' : r.ok === false ? '✕' : '–';
    const cls = r.ok === true ? 'text-emerald-400' : r.ok === false ? 'text-rose-400' : 'text-slate-500';
    return `<div class="flex items-start gap-2 py-1">
      <span class="${cls} mt-px">${symbol}</span>
      <span class="text-slate-200">${esc(r.label)}</span>
      <span class="text-slate-500 ml-auto num">${esc(r.text)}</span></div>`;
  }).join('');
}

/**
 * Én rads utledning bak `<details id="sls-derivation">` (spec §6.2/§4). De
 * tre grenvalgene — `h_c,eff`, lign. 7.9 og `s_r,max` — er FREMHEVET, samme
 * krav som rapportens kapittel 6 (`report.js`), fordi grenen er akkurat det
 * som ellers ser ut som en feil i verktøyet hvis den er gjemt (spec §3.3).
 */
function slsRowDerivation(row) {
  const head = `<div class="text-slate-300 text-[12px] mt-3 mb-1 font-medium">${esc(comboLabel(row))} — ${esc(slsRowTypeLabel(row.type))}</div>`;
  const top = rows([
    ['N<sub>Ed</sub>', fmtForceKN(row.N_Ed), 'kN'],
    ['M<sub>Ed</sub>', fmtMomentKNm(row.M_Ed), 'kNm'],
    ['σ<sub>ct,uncracked</sub> (EC2 7.1(2), always E<sub>cm</sub>)', fmtStress(row.sigma_ct_uncracked, 3), 'MPa'],
    ['Cracked', row.cracked ? 'Yes' : 'No', ''],
  ]);
  if (!row.state) {
    return head + top +
      `<p class="text-[11px] text-amber-200/80 mt-1">${esc(slsReasonText(row.state_reason))}</p>`;
  }

  const st = row.state;
  const stateRows = rows([
    ['x', fmtLength(st.x, 2), 'mm'],
    ['σ<sub>c</sub> at the compression face', fmtStress(st.sigma_c, 3), 'MPa'],
    ['σ<sub>s,max</sub>, all layers', fmtStress(st.sigma_s_max, 2), 'MPa'],
  ]);

  const initialHtml = row.type === 'quasi_permanent'
    ? rows([[
      'σ<sub>c</sub> at first loading (E<sub>cm</sub>) — EC2 7.2(3)',
      row.sigma_c_initial === null
        ? `${DASH} (${esc(slsReasonText(row.sigma_c_initial_reason))})`
        : fmtStress(row.sigma_c_initial, 3),
      row.sigma_c_initial === null ? '' : 'MPa',
    ]])
    : '';

  let stressHtml = '';
  if (row.stress) {
    const st2 = row.stress;
    stressHtml = rows([
      ['σ<sub>c</sub> checked', st2.sigma_c_checked === 'initial' ? 'at first loading' : 'this row’s own state', ''],
      ['σ<sub>c</sub> utilisation', fmtRatio(st2.sigma_c_util, 3), ''],
      // Ikke `checkText` alene: står dommen som `null`, er det fordi grensa
      // IKKE GJELDER for denne raden (f.eks. EC2 7.2(2) utenfor XD/XF/XS), og
      // en naken tankestrek ville sett ut som et tall som glapp. Grunnen står
      // derfor ved siden av — det er den samme koden kontrollista over leser.
      ['σ<sub>c</sub> ≤ limit — EC2 7.2',
        st2.sigma_c_ok === null && st2.sigma_c_ok_reason
          ? `${DASH} (${esc(slsReasonText(st2.sigma_c_ok_reason))})`
          : checkText(st2.sigma_c_ok), ''],
      // INGEN egen σ_s-verdi her: `stateRows` over trykker allerede
      // «σ_s,max, all layers», og `stress.sigma_s` ER det samme tallet
      // (engine.py setter det til `state['sigma_s_max']` for begge radtyper).
      // To rader med samme tall under to merkelapper er akkurat den
      // dobbeltkilden runden ellers har ryddet bort.
      ['σ<sub>s</sub> utilisation', st2.sigma_s_util === null || st2.sigma_s_util === undefined ? DASH : fmtRatio(st2.sigma_s_util, 3), ''],
      // Samme regel som σ_c over: en `null` som skyldes at grensa IKKE GJELDER
      // skal si det. For en tilnærmet permanent rad er dette normaltilfellet —
      // EC2 7.2(5) er en karakteristisk kontroll — og uten grunnen ville en
      // naken strek her sett ut som et tall som glapp.
      ['σ<sub>s</sub> ≤ limit — EC2 7.2',
        st2.sigma_s_ok === null && st2.sigma_s_ok_reason
          ? `${DASH} (${esc(slsReasonText(st2.sigma_s_ok_reason))})`
          : checkText(st2.sigma_s_ok), ''],
    ]);
  }

  let crackHtml = '';
  if (row.crack) {
    const c = row.crack;
    crackHtml = rows([
      ['h<sub>c,eff</sub> [mm] — EC2 7.3.2(3)', `<b>${fmtLength(c.h_c_eff, 2)}</b> — governing: <b>${esc(c.h_c_eff_governing)}</b>`, ''],
      // INNGANGEN TIL LIGN. 7.9, og derfor den ene størrelsen hele rissvidden
      // henger på. Den sto bare i rapporten før. Laget står med: σ_s her er
      // spenningen i det STYRENDE laget inne i A_c,eff, ikke σ_s,max over
      // snittet — uten lag-id-en ville de to sett like ut når de er ulike.
      ['σ<sub>s</sub> into eq. 7.9 — governing layer inside A<sub>c,eff</sub>',
        `${fmtStress(c.sigma_s, 2)} (${esc(c.sigma_s_layer)})`, 'MPa'],
      ['ε<sub>sm</sub>−ε<sub>cm</sub> — EC2 Eq. 7.9', `<b>${fmtNumber(c.eps_sm_eps_cm, 6)}</b> — governing: <b>${esc(c.eps_governing)}</b>`, ''],
      ['s<sub>r,max</sub> [mm] — EC2 Eq. 7.11', `<b>${fmtLength(c.sr_max, 2)}</b> — governing: <b>${esc(c.sr_max_branch)}</b>`, ''],
      // Delt platerad: hvilken jernavstand s grenen bygger på (antakelsen om fletting).
      ...(crackSpacingNote(c)
        ? [['s (bar spacing)', `${fmtLength(c.bar_spacing, 1)} <span class="text-slate-400">— ${esc(crackSpacingNote(c))}</span>`, 'mm']]
        : []),
      ['w<sub>k</sub> — EC2 Eq. 7.8', fmtNumber(c.w_k, 4), 'mm'],
      [
        'w<sub>max</sub>',
        c.w_max === null || c.w_max === undefined
          ? `${DASH} (${esc(slsReasonText(c.ok_reason))})`
          : fmtLength(c.w_max, 2),
        c.w_max === null || c.w_max === undefined ? '' : 'mm',
      ],
      ['w<sub>k</sub> ≤ w<sub>max</sub>', checkText(c.ok), ''],
    ]);
  } else if (row.crack_reason) {
    crackHtml = `<p class="text-[11px] text-amber-200/80 mt-1">${esc(slsReasonText(row.crack_reason))}</p>`;
  }

  return head + top + stateRows + initialHtml + stressHtml + crackHtml;
}

/**
 * Hele SLS-kortet (spec §6.2): synlig sammendrag, kontroller, og en
 * sammenfoldet full utledning. `''` uten `result.sls` — kalleren i
 * `renderResult()` kan derfor sette den rett inn i malen uten en egen
 * `if`, akkurat som `shearBadge`/`shearPanel` gjør for skjær.
 */
export function slsSection(result) {
  const sls = result?.sls;
  if (!sls) return '';
  const rowsArr = Array.isArray(sls.rows) ? sls.rows : [];
  return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
    <div class="text-xs text-slate-400 mb-1.5">Serviceability (EC2 7.2 / 7.3.4)</div>
    <div class="text-[12px]">${rowsArr.map(slsRowLine).join('')}</div>
    <div class="mt-2">${slsChecksHtml(sls)}</div>
    <details id="sls-derivation" class="mt-2 rounded border border-slate-700/70">
      <summary class="px-2 py-1.5 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer">Derivation ▸</summary>
      <div class="px-2 pb-2">${rowsArr.map(slsRowDerivation).join('')}</div>
    </details>
  </div>`;
}

/**
 * Forspenning (sak #84): stegtabellen og tapene. `''` uten `result.prestress`, slik at
 * kalleren kan sette den rett inn i malen, som `slsSection`. Tallene er fakta om
 * snittet i hvert steg — ingen av dem er en kontroll mot en grense, og kortet sier det.
 */
export function prestressSection(result) {
  if (!result?.prestress) return '';
  const rowsArr = prestressStageRows(result);
  if (!rowsArr.length) {
    return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3" id="prestress-stages-result">
      <div class="text-xs text-slate-400 mb-1.5">Prestress stages</div>
      <p class="text-[12px] text-slate-400">No stage data — the bending resistance uses σ<sub>p0</sub> without losses.</p></div>`;
  }
  const cell = 'px-2 py-1 text-right num';
  const head = ['Stage', 'M [kNm]', 'σ<sub>c,top</sub>', 'σ<sub>c,bot</sub>', 'σ<sub>p</sub>',
    'χ [10⁻⁶/mm]', 'State', 'M<sub>dec</sub>', 'M<sub>cr</sub>'];
  const body = rowsArr.map((r) => (r.available === false ? `<tr class="border-t border-slate-700/60">
      <td class="px-2 py-1">${esc(r.label)}</td><td class="${cell}">${r.M}</td>
      <td colspan="7" class="px-2 py-1 text-amber-300 text-[11px]">Not available — ${esc(r.reason)}</td></tr>` : `<tr class="border-t border-slate-700/60">
      <td class="px-2 py-1">${esc(r.label)}</td>
      <td class="${cell}">${r.M}</td><td class="${cell}">${r.top}</td><td class="${cell}">${r.bottom}</td>
      <td class="${cell}">${r.sigma_p}</td><td class="${cell}">${r.chi}</td>
      <td class="px-2 py-1 ${r.uncracked ? 'text-emerald-300' : 'text-amber-300'}"
          title="f_ct = ${esc(r.f_ct)} MPa">${r.state}</td>
      <td class="${cell}">${r.M_dec}</td><td class="${cell}">${r.M_cr}</td></tr>`)).join('');
  const losses = prestressLossRows(result).map((l) => `
      <div class="mt-2 text-[12px]">
        <div class="text-slate-300">Losses, layer ${esc(l.id)}: σ<sub>p0</sub> ${l.sigma_p0} → σ<sub>p,∞</sub> ${l.sigma_p_inf} MPa (total ${l.total} MPa)${l.phi ? ` · φ(t∞, t₀) = <b>${l.phi}</b>` : ''}</div>
        ${l.rows.length ? `<div class="grid grid-cols-[auto_auto] gap-x-4 max-w-md text-slate-400">${l.rows.map(([k, v]) =>
          `<span>${esc(k)}</span><span class="num text-right">${v} MPa</span>`).join('')}</div>` : ''}
        <div class="text-[11px] text-slate-500">${esc(l.note)}</div>
      </div>`).join('');
  return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3" id="prestress-stages-result">
    <div class="text-xs text-slate-400 mb-1.5">Prestress stages — stresses in MPa, tension positive, sagging negative</div>
    <div class="overflow-x-auto"><table class="text-[12px] w-full">
      <thead><tr class="text-slate-400">${head.map((h, i) => `<th class="px-2 py-1 ${i ? 'text-right' : 'text-left'} font-normal">${h}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody></table></div>
    <p class="text-[11px] text-slate-500 mt-1">Linear-elastic section over the actual polygon (transformed, uncracked; no tension in concrete when the tensile stress exceeds f<sub>ct</sub> of that age). M<sub>dec</sub>/M<sub>cr</sub>: moment giving zero / f<sub>ct</sub> stress at the fibre the moment puts in tension (bottom for sagging, top for hogging). These are not checks against the EC2 7.2 limits. Shear: σ<sub>cp</sub> from the prestress is not included in V<sub>Rd,c</sub> (safe side); EC2 6.2.2(2) / EN 1168 shear-tension is not checked.</p>
    ${losses}
  </div>`;
}

/* ================================================================== *
 * Bunnlinjas inspeksjonsstripe
 * ================================================================== */

/**
 * De FEM cellene i inspeksjonsstripa — som rene data, uten DOM.
 *
 * HVORFOR EN EGEN, REN FUNKSJON
 * Stripa er det eneste stedet tallene står mens man fyller ut skjemaet, og
 * den kan derfor ikke verifiseres bare i nettleseren. Formen (alltid fem
 * celler, samme rekkefølge, aldri flere eller færre) er nettopp det som gjorde
 * at stripa hoppet, og det er en påstand en test kan holde fast.
 *
 * ALLTID FEM, OGSÅ UTEN RESULTAT. Formatererne i `results.js` gir «–» for
 * `null` av seg selv, så tom-tilstanden trenger ingen egen gren — den er den
 * samme koden med `null` inn. Det er dét som gjør at stripa ikke bytter antall
 * celler ved første beregning.
 *
 * `x` i mm og `V_Rd` er borte: `x/d` bærer samme informasjon i den formen en
 * ingeniør vurderer den (0,45 / 0,35), og `V_Rd` er implisert av η_V og står
 * fullt ut i skjærpanelet.
 *
 * BRUDDTILSTANDEN LESES GJENNOM `failureState`, IKKE `result.bending`.
 * Stripa slo før opp `result.bending || analysisBlock(result)` — motsatt
 * prioritet av `results.js:failureState`, som rapporten og resultatseksjonen
 * bruker. Med «Run all» finnes BEGGE blokkene, og `primary` kan være
 * `nm_domain`: bunnlinja viste da bruddformen fra bøyekallet mens papiret
 * viste den fra omhyllingen, for samme kjøring. To kilder til samme tall.
 *
 * @param {object|null} result  §5.2-resultatet, eller `null`/`{ok:false}`
 * @param {{perMeter?: string}} [opts]  `'/m'` for plate, ellers `''`
 * @returns {Array<{key:string,label:string,value:string,status:object|null,
 *                  title:string,hide:string}>}
 */
export function bottomBarCells(result, { perMeter = '' } = {}) {
  const ok = result && result.ok === true ? result : null;
  const fs = (ok && failureState(ok)) || {};
  // `shearGoverningCombo` er `null` når ingen kombinasjon fikk skjær evaluert.
  // Cella står likevel, med «–»: en celle som kommer og går er den samme
  // hoppingen som tom-tilstanden, bare sjeldnere og derfor vanskeligere å se.
  const etaV = ok ? shearHeadlineUtilisation(ok) : null;
  const eta = ok ? headlineUtilisation(ok) : null;
  const etaStatus = utilisationStatus(eta);
  const etaVStatus = utilisationStatus(etaV);
  const mode = failureModeLabel(fs.failure_mode);
  return [
    { key: 'eta', label: 'η', value: fmtRatio(eta, 2), status: etaStatus, hide: '',
      title: `${HEADLINE_UTILISATION_LABEL} — ${etaStatus.label}` },
    { key: 'eta_V', label: 'η_V', value: fmtRatio(etaV, 2), status: etaVStatus, hide: '',
      title: `${SHEAR_UTILISATION_LABEL} — ${etaVStatus.label}` },
    { key: 'M_Rd', label: 'M_Rd', value: `${fmtMomentKNm(momentCapacity(ok))} kNm${perMeter}`,
      status: null, hide: '',
      title: 'Design bending resistance of the governing load combination' },
    // x/d ryker under 1024 px, bruddformen under 1280 px. η og η_V ryker aldri.
    { key: 'x_over_d', label: 'x/d', value: fmtRatio(fs.x_over_d), status: null, hide: 'lg',
      title: 'Neutral axis depth over effective depth, x/d' },
    { key: 'failure_mode', label: 'Mode', value: mode, status: null, hide: 'xl',
      title: `Failure mode — ${mode}` },
  ];
}

/**
 * Cellene som HTML. Høydene ligger i `.bar-cell*` i `index.html` og ikke her,
 * fordi en høyde i en malstreng er en høyde ingen finner igjen når stripa
 * hopper neste gang.
 */
export function bottomBarStripHtml(result, opts) {
  return bottomBarCells(result, opts).map((c) => {
    // Statuscellene henter farge OG ramme fra `utilisationStatus().classes`.
    // De plain cellene har ingen ramme i det hele tatt — `.bar-cell` har
    // `box-sizing: border-box` og fast høyde, så de to typene blir like høye
    // uansett.
    const skin = c.status ? `border px-2 rounded ${esc(c.status.classes)}` : 'text-slate-200';
    const hide = c.hide ? ` bar-cell-${c.hide}` : '';
    return `<div class="bar-cell ${skin}${hide}" data-cell="${esc(c.key)}" title="${esc(c.title)}">` +
      `<div class="bar-cell-l">${esc(c.label)}</div>` +
      `<div class="bar-cell-v num">${esc(c.value)}</div></div>`;
  }).join('');
}

/**
 * Markupen for ÉN armeringsrad (runde 8 §2).
 *
 * HVORFOR HELE RADEN ER EN KNAPP
 * Målt: raden er 940 × 47,5 px, blyanten som åpnet den var 29 × 27,5 px —
 * 1,8 % av flaten — og `.lact { opacity: 0 }` gjorde den usynlig til musa var
 * over raden. Målet er nå hele raden.
 *
 * HVORFOR `<button>` OG IKKE `<div role="button">`
 * `tabindex` er forbudt i hele modulen (`tests/form-structure.test.mjs`), og
 * en `<div>` uten `tabindex` er ikke tastaturnåbar. Skranken velger altså
 * formen for oss, og den velger riktig: en ekte knapp får Tab og Enter gratis.
 *
 * HVORFOR BOT/TOP, DUPLISER OG SLETT LIGGER SOM SØSKEN
 * Nestede knapper er ugyldig HTML. De tre ligger derfor i `.lact` ved siden av
 * radknappen, ikke inne i den, og beholder sine egne tab-stopp. Blyanten er
 * samtidig nedgradert fra knapp til `<span>`: den er nå bare et merke som sier
 * at raden kan åpnes. Uten den nedgraderingen hadde «åpne» kostet TO tab-stopp
 * — radknappen og blyanten — og raden fått fem i stedet for dagens fire.
 *
 * HVORFOR DEN LIGGER PÅ MODULNIVÅ OG ER REN
 * Nøyaktig som `bottomBarStripHtml`: tastaturmodellen for raden ER markupen,
 * og den kan bare testes uten DOM hvis strengen kan bygges uten DOM.
 *
 * Feltene i `view` er FERDIG formatert HTML fra `renderLayers` (`label`, `dc`
 * og `facts` inneholder `<b>` og `<sub>`), ikke rå tall. Tallene skal ha
 * nøyaktig én kilde, og den er opptegningen som allerede har `theta`,
 * `sectionHeight` og `isLocked` for hånden. `id` er det ene som eskapes her,
 * fordi det er det ene som havner i et attributt.
 */
export function layerRowHtml(view) {
  const { id, edge, label, dc, facts, open = false, editor = '', rowTag = '', nested = false } = view;
  const eid = esc(id);
  // DELT RAD (v6 §5): et lag som ligger i samme rad som et lag over seg, rykkes inn
  // og får en koblingsstrek, så raden leses som ÉN rad med to grupper. Merket står
  // INNE i radknappen — ingen ny tab-stopp (se tastaturmodellen over). Uten
  // `rowTag`/`nested` er markupen tegn for tegn den gamle.
  const lead = nested
    ? `<span class="shrink-0 text-sky-400/80 -mr-1" aria-hidden="true" data-row-link="${eid}">↳</span>`
    : '';
  const tag = rowTag
    ? `<span class="shrink-0 rounded border border-sky-700/60 bg-sky-950/40 px-1.5 text-[10px] text-sky-300" data-row-tag="${eid}">${rowTag}</span>`
    : '';
  return `<div class="lrow bg-slate-800/40${nested ? ' lrow-nested' : ''}">
    <div class="flex items-stretch">
      <button type="button" class="lmain flex-1 min-w-0 flex items-center gap-3 ${nested ? 'pl-6 pr-3' : 'px-3'} py-2.5 text-[13px]"
              data-open="${eid}" aria-expanded="${open ? 'true' : 'false'}" title="Edit all fields">
        ${lead}<span class="w-6 shrink-0 text-slate-500 text-[11px]">${eid}</span>
        <span class="min-w-[116px] num">${label}</span>${tag}
        <span class="text-slate-400 num">${dc}</span>
        <span class="text-slate-500 num hidden md:inline ml-3">${facts}</span>
        <span class="lcaret ml-auto pl-2 text-slate-500">${open ? '▾' : '✎'}</span>
      </button>
      <span class="lact flex items-center gap-1 pr-2">
        <button type="button" class="chip !py-0.5 !px-2 !text-[11px]" data-edge="${eid}"
                title="Switch to ${edge === 'bottom' ? 'top' : 'bottom'}">${edge === 'bottom' ? 'BOT' : 'TOP'}</button>
        <button type="button" class="px-2 py-1 rounded hover:bg-slate-700 text-slate-400" data-dup="${eid}" title="Duplicate">⧉</button>
        <button type="button" class="px-2 py-1 rounded hover:bg-rose-900/50 text-slate-400 hover:text-rose-300" data-del="${eid}" title="Delete">✕</button>
      </span>
    </div>
    ${editor}
  </div>`;
}

function panel(title, items) {
  return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
    <div class="text-xs text-slate-400 mb-1.5">${esc(title)}</div>${rows(items)}</div>`;
}

function rows(items) {
  // `min-w` OG `max-w`, og begge trengs. En flex-rad med `justify-between`
  // krymper BEGGE cellene når innholdet ikke får plass, proporsjonalt med hvor
  // mye de inneholder — så en lang VERDI (f.eks. hele forklaringen på hvorfor
  // en grense ikke gjelder) presset merkelappen ned til ett ord per linje.
  // Målt: «σ_s ≤ limit — EC2 7.2» ble fire linjer ved siden av en tre-linjers
  // verdi. Gulvet på merkelappen og taket på verdien gir hver av dem en
  // bunnplanke, og en kort verdi står fortsatt helt ute til høyre som før.
  //
  // INGEN `text-right` på verdien. En ETTLINJES verdi står flush høyre uansett,
  // fordi `justify-between` plasserer selve cellen der — mens en verdi som
  // wrapper (en forklaring, ikke et tall) blir ragget i venstrekanten av den.
  return items.map(([k, v, u]) => `<div class="flex justify-between gap-3 py-[3px] border-b border-slate-800">
    <span class="text-slate-400 min-w-[9ch]">${k}</span>
    <span class="num text-slate-100 max-w-[64%]">${v}${u ? ` <span class="text-slate-500">${u}</span>` : ''}</span></div>`).join('');
}

/* ================================================================== *
 * Progressiv avdekking (runde 6 §2.1 og §2.6)
 * ================================================================== */

/**
 * De sammenfoldbare boksene, og HVILKE deler av tilstanden hver av dem eier.
 *
 * HVORFOR EN TABELL OG IKKE TRE if-er
 * De to reglene som gjør skjuling trygg (§2.6) spør begge om det samme:
 * «hvilken boks inneholder denne tilstanden?». Regel 1 spør med en feltsti fra
 * `validate()` (`'concrete.alpha_cc'`, `'shear.stirrups.0.spacing'`), regel 2
 * spør med en verdi som avviker fra standarden. Svarte de to fra hver sin
 * håndskrevne liste, ville en ny `<details>` kunne bli lagt til den ene og
 * glemt i den andre — og resultatet er en skjult boks som inneholder et felt
 * `validate()` klager på. Altså en kalkulator som lyver i stillhet, som er
 * nøyaktig det §2.6 finnes for å hindre.
 *
 * `paths` er hva boksen INNEHOLDER. `derived` er den delmengden av innholdet
 * som ALLEREDE står utenfor boksen, og som derfor ikke er et skjult avvik:
 * `k` og `ε_uk` bestemmes av kvalitetsnedtrekket rett over boksen og er
 * readonly så lenge det treffer. Å folde ut faktorene hver gang noen velger
 * B500NA ville vært en åpning uten en eneste ny opplysning i.
 *
 * `concrete.fck` og `steel.fyk` står ikke i tabellen i det hele tatt: de har
 * ingen felt inne i noen boks, bare nedtrekkene utenfor.
 */
export const DISCLOSURE_BOXES = [
  {
    id: 'adv-material',
    paths: ['concrete.gamma_c', 'concrete.alpha_cc', 'concrete.law',
      'steel.gamma_s', 'steel.gamma_eps', 'steel.Es', 'steel.k', 'steel.epsuk', 'steel.law'],
    derived: ['steel.k', 'steel.epsuk'],
  },
  // Hele `shear`: bøylerader, trykkstavvinkel og z-faktor ligger i samme boks.
  // Krypet er en BETONGEGENSKAP over tid, ikke en bruksgrenseinnstilling, og
  // står derfor i seksjon 1 — tilgjengelig FØR det finnes en tilnærmet
  // permanent lastkombinasjon. `phi_ef`/`h0_override` er med i stiene, men som
  // `derived`: de er tomme som standard og skal ikke regnes som «endret» før
  // noen faktisk har skrevet et tall. Uten det ville boksen åpnet seg av at
  // brukeren tømte et felt.
  { id: 'adv-creep', paths: ['sls.RH', 'sls.t0', 'sls.t_life', 'sls.cement',
    'sls.phi_ef', 'sls.h0_override'] },
  { id: 'adv-shear', paths: ['shear'] },
  { id: 'adv-spacing', paths: ['cover_side', 'spacing'] },
];

/** Verdien på en punktsti i et objekt, eller `undefined`. */
function valueAtPath(obj, path) {
  return path.split('.').reduce((o, key) => (o === null || o === undefined ? undefined : o[key]), obj);
}

/**
 * Dekker `prefix` stien `path`? SEGMENTVIS, ikke `startsWith`: uten det ville
 * prefikset `'steel.k'` dekket `'steel.k1'` den dagen et slikt felt finnes,
 * og feil boks hadde blitt åpnet uten at noe feilet.
 */
function pathCoveredBy(path, prefix) {
  return path === prefix || String(path).startsWith(prefix + '.');
}

/** Boksen som eier feltstien, eller `null` om ingen gjør det. */
export function boxForField(path) {
  if (!path) return null;
  const box = DISCLOSURE_BOXES.find((b) => b.paths.some((p) => pathCoveredBy(path, p)));
  return box ? box.id : null;
}

/**
 * REGEL 1 (§2.6): en boks som inneholder et felt `validate()` klager på, MÅ
 * åpnes. Uten den blir en skjult `γ_c = 0` en kalkulator som lyver — feilen
 * står i valideringsboksen, men feltet den peker på er usynlig.
 *
 * @param {Array<{field?: string}>} issues  `validate()`-utdata
 * @returns {string[]} id-ene til boksene som må åpnes
 */
export function boxesForIssues(issues = []) {
  const ids = new Set();
  for (const issue of issues) {
    const id = boxForField(issue && issue.field);
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

/** Dyp likhet for TALL, STRENGER, LISTER og FLATE OBJEKTER — som er alt
 *  tilstanden kan inneholde (`store.js`: flat og serialiserbar). Skrevet ut i
 *  stedet for `JSON.stringify`-sammenlikning fordi den siste er avhengig av
 *  NØKKELREKKEFØLGEN: en lastet fil kan gi `{z_factor, strut_angle_deg}` der
 *  standarden gir `{strut_angle_deg, z_factor}`, og boksen ville da åpnet seg
 *  for et avvik som ikke finnes. */
function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number(a) === Number(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameValue(v, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
  }
  return false;
}

/**
 * REGEL 3 (§2.6): en boks åpnes ved oppstart og etter lasting hvis en verdi
 * inne i den AVVIKER fra standarden.
 *
 * Uten denne skjuler en innlastet fil med θ = 30° nettopp det som gjør den
 * fila spesiell — brukeren ser en helt vanlig bjelke, og den ene verdien som
 * forklarer hvorfor kapasiteten er som den er, står bak et klikk ingen vet at
 * de skal ta.
 *
 * Regelen kjøres BARE ved oppstart og lasting, ikke ved hver opptegning: gjorde
 * den det, ville en boks med et avvik vært umulig å lukke igjen, og brukerens
 * eget klikk ville blitt overstyrt av automatikken.
 *
 * @param {object} state
 * @param {object} [baseline]  standardtilstanden, injiserbar for testing
 * @returns {string[]}
 */
/**
 * Bokser som må stå åpne SÅ LENGE innholdet finnes — ikke bare ved oppstart.
 *
 * HVORFOR SKJÆRBOKSEN ER ET UNNTAK
 * Plan §2.1 setter bøyle-Ø og c/c blant feltene som ALLTID er synlige, mens
 * oppdraget gjør skjærboksen til en `<details>`. De to henger bare sammen
 * fordi en tom bøyleliste ikke har noen Ø og ingen c/c å vise: da er boksen
 * tom, og sammendraget sier alt (V_Rd = V_Rd,c). I det øyeblikket det finnes en
 * rad, er det to felt som etter planen ikke skal kunne gjemme seg.
 *
 * `boxesForNonDefaults` alene holdt ikke: den kjøres bare ved oppstart og
 * lasting, og `ModuleAPI.setInputs()` kan legge inn en bøylerad midt i økten.
 * Målt i nettleseren sto boksen da lukket med en rad inni — Ø og c/c usynlige,
 * stikk i strid med §2.1. Denne kjøres ved hver opptegning, og fordi
 * `openBoxes` bare kan ÅPNE, kan den ikke rive fokus ut av noe.
 *
 * @param {object} state
 * @returns {string[]}
 */
export function boxesAlwaysOpen(state = {}) {
  const stirrups = (state.shear && state.shear.stirrups) || [];
  return stirrups.length ? ['adv-shear'] : [];
}

export function boxesForNonDefaults(state = {}, baseline = defaultState()) {
  return DISCLOSURE_BOXES
    .filter((box) => box.paths
      .filter((p) => !(box.derived || []).includes(p))
      .some((p) => !sameValue(valueAtPath(state, p), valueAtPath(baseline, p))))
    .map((box) => box.id);
}

/* ================================================================== *
 * Tastaturmodellen (runde 6 §2.3)
 * ================================================================== */

/**
 * ÉN TABELL, TRE LESERE.
 *
 * Tasten står nøyaktig ett sted. Handleren slår opp i den (`shortcutFor`),
 * hurtigtastmerkene som dukker opp når `Alt` holdes leser den (`data-key`), og
 * hjelpelista bygges av den (`shortcutHelpRows`). Det er hele gevinsten:
 * FØR denne runden sto `B`/`P` i tre eksemplarer — i `setupKeyboard`, i
 * hjelpetabellen i `index.html`, og ingen steder på kontrollen selv — og
 * hjelpen kunne derfor love en tast som ikke fantes, eller tie om en som
 * fantes. Nå kan en snarvei verken bli udokumentert eller feildokumentert:
 * det finnes ikke to steder å skrive den.
 *
 * VENSTRE HÅND ALENE. Brukerens krav er at høyre hånd blir på musa. Alle
 * bokstavtastene her ligger på venstre halvdel av tastaturet. Det er grunnen
 * til at `P` for plate er borte: `T` (toggle) veksler i stedet, og den ligger
 * der venstre pekefinger allerede er.
 *
 * VAKTEN ER AVLEDET, IKKE FLAGGET. En kombinasjon virker fra et tekstfelt hviss
 * den har en modifikator (`Ctrl`/`Alt`). Det er ikke en konvensjon vi har valgt
 * å følge, det er den eneste regelen som ikke kan komme i utakt med seg selv:
 * en bar bokstav MÅ blokkeres i et felt, ellers kan man ikke skrive «beam» i et
 * navnefelt. `Escape` er det ene unntaket (`always`) — den skriver ingen
 * bokstav, og «lukk overlegget» er meningsløs hvis den slutter å virke i det
 * øyeblikket fokus står i et felt inne i overlegget.
 *
 * `mark` er kontrollen merket henges på, `action` er hva handleren gjør, og
 * radene UTEN `action` er rene dokumentasjonsrader: tastene virker (de er
 * skrevet i `setupShorthand`), men de eies ikke av `setupKeyboard`. De står
 * her fordi hjelpen skal være fullstendig, ikke bare korrekt.
 */
export const SHORTCUTS = [
  // ---- Med modifikator: virker OGSÅ fra et tekstfelt ----
  {
    action: 'calc',
    combos: ['Ctrl+Space', 'Ctrl+Enter'],
    kbd: '#kbd-calc',
    help: 'Calculate — works from inside a text field too',
  },
  {
    // BESTILT AV BRUKEREN, OG MÅLT. `Alt+Mellomrom` er systemets vindusmeny på
    // Windows, og på maskinen dette ble målt på kommer den ikke engang så
    // langt: PowerToys Run har den som global hurtigtast, og sida får BARE
    // `Alt`-nedslaget — mellomrommet dukker aldri opp, og forgrunnsvinduet blir
    // PowerToys. Et globalt tastegrep skjer FØR nettleseren, så `preventDefault()`
    // kan ikke hjelpe. Derfor er `Ctrl+Shift+Mellomrom` ikke en høflighet, men
    // den kombinasjonen som faktisk bærer funksjonen — og hjelpeteksten sier det
    // rett ut, i stedet for å la brukeren tro at verktøyet er i stykker.
    action: 'runAll',
    // REKKEFØLGEN ER RANGERINGEN: den første er den som vises på tastemerket og i
    // hjelpen. `Ctrl+Shift+Mellomrom` står derfor først — den er den eneste som
    // ALLTID når fram. `Alt+Mellomrom` beholdes fordi den er bestilt og virker på
    // en maskin uten en launcher som har tatt den, men å love den ville vært å
    // love noe vi ikke rår over.
    combos: ['Ctrl+Shift+Space', 'Alt+Space'],
    help: 'Run every analysis. Alt+Space also works unless Windows or a launcher has taken it',
  },
  {
    action: 'duplicate',
    combos: ['D', 'Alt+D'],
    mark: '#dup-last',
    kbd: '#kbd-dup',
    help: 'Duplicate the last reinforcement layer',
  },
  {
    action: 'advancedAll',
    combos: ['Alt+E'],
    help: 'Open or close every Advanced box at once',
  },
  {
    action: 'closeOverlay',
    combos: ['Escape'],
    always: true,
    help: 'Close this list, or the report',
  },

  // ---- Uten modifikator: blokkert av `inField()` ----
  { action: 'focusShorthand', combos: ['A'], mark: '#sh-input', help: 'Focus the shorthand line' },
  {
    action: 'focusSection',
    combos: ['F'],
    help: 'Focus the first field in the section you are looking at',
  },
  {
    action: 'toggleType',
    combos: ['T'],
    mark: '#type-seg',
    help: 'Step to the next cross-section type — beam → slab → custom',
  },
  {
    action: 'toggleAdvanced',
    combos: ['E'],
    help: 'Open or close Advanced in the section you are looking at',
  },
  { action: 'toggleReport', combos: ['R'], mark: '#btn-report', help: 'Open or close the report' },
  { action: 'help', combos: ['?'], mark: '#btn-help', help: 'This list' },

  // Sifrene LESES AV `ANALYSES`, ikke skrevet av. En femte analyse skal ikke
  // kunne havne i chipraden uten å få tasten sin — og heller ikke uten å få
  // linja si i hjelpen. `Digit`-tokenet er `e.code`, ikke `e.key`: da svarer
  // det numeriske tastaturet likt, og et layout der `1` sitter et annet sted
  // oppfører seg fortsatt som tastaturets øverste rad.
  ...ANALYSES.map(([value], i) => ({
    action: 'analysis',
    index: i,
    combos: [`Digit${i + 1}`],
    mark: `#ana-chips [data-v="${value}"]`,
    help: value === RUN_ALL ? RUN_ALL_LABEL : analysisLabel(value),
  })),

  // ---- Dokumentasjonsrader: eid av `setupShorthand`, ikke av handleren ----
  { combos: ['Enter'], kbd: '#kbd-add', help: 'Add the layer in the shorthand line' },
  { combos: ['ArrowUp'], help: 'Recall the previous shorthand line' },
];

/**
 * Deler `'Ctrl+Shift+Space'` i modifikatorer og tastetoken.
 *
 * @param {string} combo
 * @returns {{ctrl: boolean, alt: boolean, shift: boolean, key: string}}
 */
export function parseCombo(combo) {
  const parts = String(combo).split('+');
  const key = parts.pop();
  return {
    ctrl: parts.includes('Ctrl'),
    alt: parts.includes('Alt'),
    shift: parts.includes('Shift'),
    key,
  };
}

/** Har kombinasjonen en modifikator — altså: virker den fra et tekstfelt? */
function hasModifier(combo) {
  const c = parseCombo(combo);
  return c.ctrl || c.alt;
}

/**
 * Treffer tastetokenet hendelsen?
 *
 * TO REPRESENTASJONER MED VILJE. `e.code` er den FYSISKE tasten og brukes der
 * fysikken er poenget: sifrene (slik at det numeriske tastaturet svarer likt)
 * og mellomrom (som `Alt` kan forkludre `e.key` for). `e.key` er TEGNET og
 * brukes til bokstavene, slik at et norsk layout fortsatt gir `?` på den
 * tasten som er merket `?`.
 */
function keyMatches(token, e) {
  if (/^Digit[0-9]$/.test(token)) return e.code === token || e.code === `Numpad${token.slice(5)}`;
  if (token === 'Space') return e.code === 'Space' || e.key === ' ';
  if (token.length === 1) return String(e.key).toLowerCase() === token.toLowerCase();
  return e.key === token;
}

/**
 * Modifikatorene, STRENGT — og det er en rettelse, ikke pedanteri.
 *
 * Den gamle koden spurte `e.altKey && e.key === 'd'`. På et norsk tastatur
 * setter `AltGr` BÅDE `ctrlKey` og `altKey`, så `AltGr`-kombinasjoner midt i
 * en innskriving fyrte «dupliser siste lag». Her må `Ctrl` være AV for at
 * `Alt+D` skal telle, og da kan `AltGr` ikke lenger treffe.
 *
 * `Shift` sammenliknes IKKE for ettegnstokener: der bærer `e.key` allerede
 * skiftet (`?` ER Shift+`+` på norsk layout), og en streng sammenlikning ville
 * krevd at vi visste hvilket layout brukeren har.
 */
function modsMatch(c, e) {
  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  if (ctrl !== c.ctrl) return false;
  if (Boolean(e.altKey) !== c.alt) return false;
  if (c.key.length === 1) return true;
  return Boolean(e.shiftKey) === c.shift;
}

/**
 * Hvilken handling hendelsen utløser, eller `null`.
 *
 * REN: tar en hendelseslignende verdi og en kontekst, rører ingen DOM. Det er
 * det som gjør tastaturmodellen testbar uten nettleser — og dermed det som
 * gjør at «virker `Alt+D` fra et tekstfelt?» er et spørsmål med et svar i
 * `node --test`, ikke en påstand i en rapport.
 *
 * @param {{key?: string, code?: string, ctrlKey?: boolean, altKey?: boolean,
 *          shiftKey?: boolean, metaKey?: boolean}} e
 * @param {{inField?: boolean}} [ctx]
 * @returns {{action: string, combo: string, index?: number}|null}
 */
export function shortcutFor(e, ctx = {}) {
  const inField = Boolean(ctx.inField);
  for (const s of SHORTCUTS) {
    if (!s.action) continue; // dokumentasjonsrad — eid av en annen oppkobling
    for (const combo of s.combos) {
      const c = parseCombo(combo);
      if (!modsMatch(c, e) || !keyMatches(c.key, e)) continue;
      // VAKTEN. `continue` og ikke `return null`: en bar `D` som blokkeres i et
      // felt skal ikke kunne stenge for `Alt+D` lenger nede i tabellen.
      if (inField && !(c.ctrl || c.alt || s.always)) continue;
      return s.index === undefined ? { action: s.action, combo } : { action: s.action, combo, index: s.index };
    }
  }
  return null;
}

/** Visningsnavnet på ett tastetoken. */
const KEY_NAMES = { Space: 'Space', Enter: '⏎', ArrowUp: '↑', Escape: 'Esc' };

/** Modifikatorer som skrives som TEGN i de trange hintene på knappene.
 *  `⌃Space` er teksten som allerede sto i bunnlinja; bunnlinja er målt opp til
 *  siste piksel (§2.4), og `Ctrl+Space` er fire tegn bredere. `Alt` har ingen
 *  oppføring med vilje — `⌥` er Mac-notasjon, og dette verktøyet brukes på
 *  Windows. */
const KEY_SYMBOLS = { Ctrl: '⌃', Shift: '⇧' };

/**
 * Tastenavnene i en kombinasjon, i rekkefølge: `'Ctrl+Digit1' → ['Ctrl', '1']`.
 * Brukes både av hjelpelista og av merkene, så de to kan ikke vise ulik tast.
 */
export function comboKeys(combo) {
  const parts = String(combo).split('+');
  const key = parts.pop();
  const name = /^Digit[0-9]$/.test(key)
    ? key.slice(5)
    : KEY_NAMES[key] || (key.length === 1 ? key.toUpperCase() : key);
  return parts.concat(name);
}

/**
 * Merket som skal stå oppå kontrollen: den FØRSTE modifikatorfrie
 * kombinasjonen. Et merke er en invitasjon til å trykke én tast; står det
 * `Ctrl+Space` på en knapp, er det ikke lenger et merke, det er en fotnote.
 *
 * @returns {string|null} `null` når snarveien ikke har en bar tast
 */
export function markKey(entry) {
  const bare = (entry.combos || []).find((c) => !hasModifier(c));
  if (!bare) return null;
  const keys = comboKeys(bare);
  return keys.length === 1 ? keys[0] : null;
}

/**
 * Kombinasjonen som skal stå trykt på knappen: den FØRSTE med modifikator,
 * ellers den første i det hele tatt.
 *
 * Motsatt regel av `markKey`, og med vilje. Et merke dukker opp mens `Alt`
 * holdes og handler om øyeblikket — der er den bare tasten den raskeste. Et
 * hint står permanent på knappen og leses når som helst, også med markøren i
 * et felt, og da må det være den kombinasjonen som virker DERFRA. `D` på
 * dupliseringsknappen ville løyet i nøyaktig det tilfellet knappen er nærmest.
 */
export function hintCombo(entry) {
  return (entry.combos || []).find(hasModifier) || (entry.combos || [])[0];
}

/**
 * Kort skrivemåte for hintene som står PÅ knappene («⌃Space», «Alt+D»).
 * Tegnmodifikatorer limes inntil tasten, ordmodifikatorer får `+`.
 */
export function comboShort(combo) {
  let out = '';
  for (const k of comboKeys(combo)) {
    const sym = KEY_SYMBOLS[k];
    if (sym) { out += sym; continue; }
    out += out && !Object.values(KEY_SYMBOLS).includes(out.slice(-1)) ? `+${k}` : k;
  }
  return out;
}

/**
 * Hjelpelista, som RADER og ikke som markup — så den kan sjekkes uten DOM.
 *
 * @returns {Array<{keys: string[][], help: string}>}
 */
export function shortcutHelpRows() {
  return SHORTCUTS.map((s) => ({ keys: s.combos.map(comboKeys), help: s.help }));
}

/**
 * Kobler DOM-en i `index.html` til tilstanden.
 *
 * @param {object} deps
 * @param {object} deps.store        `store.js`
 * @param {object} deps.client       `solver-client.js`
 * @param {() => void} deps.onCalculate
 * @param {() => void} deps.onCancel
 * @param {() => void} deps.onReport
 * @param {() => void} deps.onRetryWarmup
 */
export function createUI(deps) {
  const { store, client } = deps;
  const onCalculate = deps.onCalculate || (() => {});
  const onCancel = deps.onCancel || (() => {});
  const onReport = deps.onReport || (() => {});
  const onRetryWarmup = deps.onRetryWarmup || (() => {});

  /** Seksjonen brukeren ser på nå — svaret `F` og `E` trenger.
   *
   *  SKRIVES AV `setupNav`. Den IntersectionObserver-en visste dette fra før,
   *  men skrev bare til navlenkene; en ny observasjonslogikk her ville vært to
   *  kilder til «hvor er vi», og de to ville drevet fra hverandre i det
   *  øyeblikket noen justerte `rootMargin`. Startverdien er den øverste
   *  seksjonen, som ER den som er i visning før observatøren har sagt noe —
   *  og det eneste rimelige svaret i en nettleser uten IntersectionObserver,
   *  der `setupNav` returnerer med én gang. */
  let visibleSection = 's-mat';
  /** Hvilket lag som står åpent i radeditoren. `null` = ingen. */
  let editing = null;
  /** Kjører en beregning nå? */
  let busy = false;
  /**
   * Håndtaket til spørsmålstegnene, satt i `mount()`.
   *
   * Startverdien er et LUKKET håndtak og ikke `null`, fordi `topOverlay()`
   * spør det først av alle: i en test — eller i det vesle vinduet før
   * `mount()` har kjørt — ville `null` gitt en TypeError inne i
   * `Escape`-lytteren, altså en tast som slutter å virke i stedet for en
   * feilmelding noen ser.
   */
  let hints = { isOpen: () => false, close: () => {} };
  /** Siste linjer i korthåndsfeltet, for ↑. */
  const shHistory = [];
  /**
   * Har brukeren BEDT om å skrive sine egne staltall?
   *
   * `matchSteelGrade` er den ENE kilden til hvilken kvalitet tilstanden har, og
   * `k`/`ε_uk` er readonly så lenge den treffer. Men da måtte det finnes en vei
   * ut: uten dette flagget ville feltene vært låst til en kvalitet som
   * treffer, og «Custom…» ville vært en tilstand ingen kunne komme seg TIL —
   * en blindvei planen ikke hadde sett. Flagget bærer INGEN tallverdi; det sier
   * bare at nedtrekket skal stå på «Custom…» og feltene være åpne. Det nulles
   * i det øyeblikket brukeren velger en ekte kvalitet igjen.
   */
  let steelGradeCustom = false;

  /**
   * Er `d_c` LÅST (avledet) for laget med denne id-en?
   *
   * Leser `layer.dc_auto` fra TILSTANDEN (endringsrunde 2 §3.1) — det er ikke
   * lenger en lokal Map her. Det er det som gjør at låsen overlever
   * lagre/laste (§5): flagget er en del av laget, ikke av denne økten.
   */
  function isLocked(id) {
    const layer = store.getState().layers.find((l) => l.id === id);
    return layer ? layer.dc_auto !== false : true;
  }

  /**
   * Hva `dc` VILLE vært for `layerId` dersom laget var låst — brukt i
   * radeditorens hjelpetekst («den avledede verdien ville vært X mm»).
   *
   * Kjører HELE `recomputeAutoDc` på en HYPOTETISK tilstand, ikke bare
   * `suggestedDc`: et lag som er stablet oppå et annet (EC2 8.2, §2.2) får
   * ikke riktig tall av den enkle formelen alene, og en feil «ville vært»
   * er verre enn ingen — det er nøyaktig tallet brukeren vurderer å stole på.
   */
  function autoDcPreview(state, layerId) {
    const hypothetical = {
      ...state,
      layers: state.layers.map((l) => (l.id === layerId ? { ...l, dc_auto: true } : l)),
    };
    const recomputed = recomputeAutoDc(hypothetical);
    const found = recomputed.find((l) => l.id === layerId);
    return found ? found.dc : null;
  }

  /* ---------------------------------------------------------------- *
   * Felter
   * ---------------------------------------------------------------- */

  /** Uttrykksfelt bundet til én sti i tilstanden. */
  function bindField(sel, read, write, rules, after) {
    const el = $(sel);
    if (!el) return;
    bindNumericInput(el, (value) => {
      if (value === null) {
        // Uleselig eller utenfor området: legg tilbake det som gjelder — i SAMME
        // format som `syncFields` (`put` → `fmtInput`), ikke «300.00» der feltet sto «300».
        el.value = fmtInput(read(store.getState()), 3);
        return;
      }
      write(value);
      (after || invalidate)();
      render();
    }, rules);
  }

  /**
   * KASTER resultatet. Kalles av ALT som endrer noe resultatet ble regnet for
   * — inkludert enhver endring i `combos`/`activeCombo` (§4.7). Det finnes
   * ikke lenger noe unntak: `markLoadChange()` er fjernet, for `governing` kan
   * bytte rad når en `M_Ed` endres, og da er BÅDE toppnivåfeltene OG plottet
   * regnet for en annen last enn den som står i skjemaet.
   *
   * HVORFOR IKKE BARE MERKE DET SOM FORELDET
   * Et resultat som ligger igjen ved siden av en tilstand det ikke gjelder for,
   * er en felle: rapporten (`report.js`) bygges av `state` OG `state.result`
   * sammen, og ville da trykt tøyningsmerkelapper for feltmoment ved siden av
   * kapasitetstall regnet for støttemoment — uten at noe feiler. En grå
   * «foreldet»-etikett hjelper ikke, for papiret arver ikke etiketten.
   */
  function invalidate() {
    if (store.getState().result) store.setResult(null);
  }

  /**
   * FRITT TVERRSNITT (sak #83): fil, innliming, eksport og b_w.
   *
   * Alt går gjennom `parseSectionDocument` (som aldri kaster) og
   * `store.setCustomPolygon` (som normaliserer). En fil som ikke lar seg lese, gir en
   * melding i `#custom-status` og rører IKKE tilstanden — det forrige snittet står.
   */
  let customMessage = null;   // {kind: 'error'|'ok', text}
  function applySectionText(text, source) {
    const parsed = parseSectionDocument(text);
    if (!parsed.ok) {
      customMessage = { kind: 'error', text: `${source}: ${parsed.error}` };
      render();
      return false;
    }
    store.setCustomPolygon(parsed.polygon);
    customMessage = { kind: 'ok', text: `${source}${parsed.name ? ` — ${parsed.name}` : ''}` };
    invalidate();
    editing = null;
    render();
    return true;
  }

  /**
   * cad2d-editoren i overlegg (#93). OK går gjennom `setCustomPolygon`, samme
   * dør som en lastet fil, og tegningen lagres i `geometry.cad` så den kan
   * redigeres igjen.
   *
   * BJELKE: editoren åpner med dagens rektangel. OK med ENDRET geometri bytter
   * til «Custom» med det tegnede snittet (bjelken parkeres i stash, så «Beam»
   * tar deg tilbake som før). OK uten endring, eller Avbryt, lar alt stå — og
   * da er bjelkens payload og fixturer urørt. PLATE åpner ikke editoren.
   */
  let geoEditMessage = '';
  const cadOverlay = createCadOverlay({
    onApply: (section, cad, { dirty }) => {
      const from = store.getState().sectionType;
      if (from === 'beam') {
        if (!dirty) return;
        store.setSectionType('custom');
        geoEditMessage = 'The section is now custom (drawn from the beam). Click "Beam" to go back to the rectangle.';
      } else {
        geoEditMessage = '';
      }
      store.setCustomPolygon(section, { cad });
      customMessage = { kind: 'ok', text: from === 'beam' ? 'Drawn in the geometry editor from the beam' : 'Drawn in the geometry editor' };
      invalidate();
      editing = null;
      render();
    },
    onError: (msg) => {
      geoEditMessage = msg;
      render();
    },
  });

  /** Editoren kan åpnes for bjelke og fritt tverrsnitt, ikke for plate. */
  const canEditGeometry = (s) => s.sectionType === 'custom' || s.sectionType === 'beam';

  function openCadEditor(returnFocus) {
    const s = store.getState();
    if (!canEditGeometry(s)) return;
    const polygon = s.sectionType === 'beam' ? rectanglePolygon(Number(s.geometry.b), Number(s.geometry.h)) : sectionPolygon(s);
    const cad = s.sectionType === 'custom' ? (s.geometry || {}).cad || null : null;
    cadOverlay.open({ cad, polygon, returnFocus: returnFocus || $('#geo-edit') });
  }

  function setupCustomSection() {
    $('#custom-draw')?.addEventListener('click', () => openCadEditor($('#custom-draw')));
    $('#geo-edit')?.addEventListener('click', () => openCadEditor($('#geo-edit')));
    const fig = $('#draw-geo');
    if (fig) {
      // Fokus tilbake til «Edit geometry…» under figuren når editoren lukkes
      fig.addEventListener('click', () => openCadEditor($('#geo-edit')));
      // Fra tastaturet: «Edit geometry…»-knappen (figuren får ikke tabindex, §2.6).
    }
    const file = $('#custom-file');
    if (file) {
      file.addEventListener('change', async () => {
        const f = file.files && file.files[0];
        if (!f) return;
        applySectionText(await f.text(), `Loaded ${f.name}`);
        file.value = '';   // samme fil på nytt skal også utløse `change`
      });
    }
    const toggle = $('#custom-paste-toggle');
    const box = $('#custom-paste-box');
    if (toggle && box) {
      toggle.addEventListener('click', () => {
        box.hidden = !box.hidden;
        toggle.setAttribute('aria-expanded', String(!box.hidden));
        if (!box.hidden) $('#custom-paste')?.focus();
      });
    }
    $('#custom-apply')?.addEventListener('click', () => {
      const ta = $('#custom-paste');
      if (ta && applySectionText(ta.value, 'Pasted section') && box) {
        box.hidden = true;
        toggle?.setAttribute('aria-expanded', 'false');
      }
    });
    $('#custom-export')?.addEventListener('click', () => {
      const polygon = sectionPolygon(store.getState());
      if (!polygon) return;
      const doc = toSectionDocument(polygon, (store.getState().doc || {}).title || undefined);
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = docFileName(store.getState()).replace(/\.csc\.json$/, '.section.json');
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
    // `b_w`: TOMT felt er et gyldig svar («ikke oppgitt» — skjær regnes ikke), derfor
    // egen lytter og ikke `bindField`, som legger tilbake forrige verdi ved tomt felt.
    const bw = $('#i-bw');
    if (bw) {
      bw.addEventListener('input', () => {
        const raw = bw.value.trim();
        // ALDRI ET FELT SOM VISER NOE ANNET ENN DET SOM REGNES (review av #83): «0» og
        // negative tall ble ignorert, og forrige b_w (220) ble stående i tilstanden mens
        // feltet viste 0. Nå TØMMES b_w (→ `bw_missing`, skjær regnes ikke) og feltet
        // merkes ugyldig; når fokus forlater feltet, skrives det tomme svaret tilbake.
        const v = raw === '' ? null : evaluate(raw);
        const invalid = raw !== '' && (v === null || !(v > 0));
        bw.setAttribute('aria-invalid', String(invalid));
        bw.classList.toggle('border-rose-500', invalid);
        store.patch('geometry', { bw: invalid ? null : v });
        invalidate();
        render();
      });
      bw.addEventListener('blur', () => {
        bw.setAttribute('aria-invalid', 'false');
        bw.classList.remove('border-rose-500');
        render();
      });
    }
  }

  /** Statuslinja under knappene: hva som er lastet, eller hvorfor det ikke ble det. */
  function renderCustomStatus(s) {
    const el = $('#custom-status');
    if (!el) return;
    const polygon = sectionPolygon(s);
    if (!polygon) {
      el.textContent = customMessage ? customMessage.text : 'No section loaded.';
      return;
    }
    const p = polygonProps(polygon);
    const facts = `A<sub>c</sub> ${fmtNumber(p.area, 0)} mm² · I<sub>y</sub> ${fmtNumber(p.I_y / 1e6, 1)}·10⁶ mm⁴ · `
      + `${polygon.outer.length} corners · ${polygon.holes.length} hole${polygon.holes.length === 1 ? '' : 's'}`;
    const msg = customMessage
      ? `<div class="${customMessage.kind === 'error' ? 'text-rose-300' : 'text-slate-300'}">${esc(customMessage.text)}</div>`
      : '';
    el.innerHTML = msg + `<div>${facts}</div>`;
    // HJELPETALL ved b_w-feltet, aldri fylt inn stille (review av #83).
    const hint = $('#bw-hint');
    if (hint) {
      const web = minShearChord(s);
      hint.textContent = Number.isFinite(web)
        ? `Narrowest concrete width where the shear acts: ${fmtNumber(web, 0)} mm (bounding box ${fmtNumber(sectionWidth(s), 0)} mm).`
        : 'Give the reinforcement first — the narrowest web width is measured from it.';
    }
  }

  function setupFields() {
    bindField('#i-b', (s) => s.geometry.b, (v) => {
      const t = store.getState().sectionType;
      if (t !== 'slab' && t !== 'custom') store.patch('geometry', { b: v });
    }, { min: 1 });
    bindField('#i-h', (s) => s.geometry.h, (v) => {
      if (store.getState().sectionType !== 'custom') store.patch('geometry', { h: v });
    }, { min: 1 });
    setupCustomSection();
    // `store.setState` regner selv `dc_auto`-lagene på nytt når `cover`
    // endres (endringsrunde 2 §3.4). Bøylediameteren står ikke her lenger —
    // den bor i bøyleraden, og `updateStirrup` regner om.
    bindField('#i-cover', (s) => s.cover, (v) => store.setState({ cover: v }), { min: 0 });
    bindField('#i-cover-side', (s) => s.cover_side, (v) => store.setState({ cover_side: v }), { min: 0 });

    bindField('#i-gamma-c', (s) => s.concrete.gamma_c, (v) => store.patch('concrete', { gamma_c: v }), { min: 0.0001 });
    bindField('#i-alpha-cc', (s) => s.concrete.alpha_cc, (v) => store.patch('concrete', { alpha_cc: v }), { min: 0.0001 });
    bindField('#i-gamma-s', (s) => s.steel.gamma_s, (v) => store.patch('steel', { gamma_s: v }), { min: 0.0001 });
    bindField('#i-k', (s) => s.steel.k, (v) => store.patch('steel', { k: v }), { min: 1 });
    bindField('#i-epsuk', (s) => s.steel.epsuk, (v) => store.patch('steel', { epsuk: v }), { min: 0.0001 });
    bindField('#i-gamma-eps', (s) => s.steel.gamma_eps, (v) => store.patch('steel', { gamma_eps: v }), { min: 0.0001 });
    // `E_s` har ligget i tilstanden siden første versjon og går inn i
    // `ε_yd = f_yd/E_s`, som rapporten trykker — men hadde ingen kontroll noe
    // sted (runde 6 §2.2). Nedre grense 1 MPa, ikke 0: `steelProps` DELER på
    // den, og en null ga `ε_yd = Infinity` i rapporten uten en eneste advarsel.
    bindField('#i-es', (s) => s.steel.Es, (v) => store.patch('steel', { Es: v }), { min: 1 });

    // Skjær, «Advanced» (§B). INGEN `min`/`max` på trykkstavvinkelen med
    // vilje: `evaluateBounded` AVVISER en verdi utenfor området og legger
    // stille tilbake den gamle, mens `validate()` i `section.js` allerede har
    // den ferdige EC2 6.2.3(2)-meldingen med både grensen og verdien brukeren
    // skrev. En stille avvisning ville tatt den forklaringen fra brukeren.
    bindField('#i-strut-angle', (s) => s.shear.strut_angle_deg,
      (v) => store.patch('shear', { strut_angle_deg: v }));
    // `z_factor` har derimot INGEN validering bak seg, og z = z_factor·d er
    // meningsløs utenfor (0, 1]. Her er avvisningen det eneste vernet.
    bindField('#i-z-factor', (s) => s.shear.z_factor,
      (v) => store.patch('shear', { z_factor: v }), { min: 0.01, max: 1 });

    // EC2 8.2(2) — k1/k2 er NA-parametere, d_g er ikke det, men inngår i
    // samme formel (endringsrunde 2 §2). `store.patch('spacing', …)` regner
    // selv `dc_auto`-lagene på nytt.
    bindField('#i-k1', (s) => s.spacing.k1, (v) => store.patch('spacing', { k1: v }), { min: 0.0001 });
    bindField('#i-k2', (s) => s.spacing.k2, (v) => store.patch('spacing', { k2: v }), { min: 0 });
    bindField('#i-dg', (s) => s.spacing.d_g, (v) => store.patch('spacing', { d_g: v }), { min: 0 });

    /* ── bruksgrense (SLS §6.1) ───────────────────────────────────────────
       Alle seks går gjennom `store.patch('sls', …)`, som er den ene døra inn:
       `enforceSlsParams` står rett bak den og legger tilbake standarden for en
       verdi som ikke gir mening (negativ `φ_ef`, en klasse som ikke finnes).
       Feltene KASTER resultatet som alle andre — en endret rissviddegrense er
       like mye en ny beregning som en endret `f_ck`. */
    // Krypinndataene (EC2 tillegg B). Levetiden SKRIVES i år og LAGRES i døgn:
    // tillegg B regner i døgn, brukeren tenker i år. Omregningen står to steder
    // og bare to — her inn, og i `syncSlsBox` ut.
    bindField('#i-rh', (s) => s.sls.RH, (v) => store.patch('sls', { RH: v }), { min: 1, max: 99 });
    bindField('#i-t0', (s) => s.sls.t0, (v) => store.patch('sls', { t0: v }), { min: 0.5 });
    // INGEN OMREGNING. Feltet er i doegn, som tillegg B, og `bindNumericInput`
    // tar regnestykket: «50*365» blir 18250. Omregningen som sto her gjorde at
    // det TRYKTE tallet ikke var det som ble REGNET — 1,5 år ble vist som «2 yr»
    // mens phi ble regnet av 547,5 døgn.
    bindField('#i-tlife', (s) => s.sls.t_life,
      (v) => store.patch('sls', { t_life: v }), { min: 1 });

    // TRE felt kan stå TOMME, og det tomme er et ekte valg hos alle tre:
    // «bruk den avledede verdien». `bindField` legger tilbake den gjeldende
    // verdien når uttrykket ikke kan leses, og ville dermed gjort dem umulige
    // å tømme. Derfor én egen liten binder, og ikke tre håndskrevne lyttere:
    // regelen er den samme, og da skal den stå ett sted.
    const optional = (sel, key) => {
      const el = $(sel);
      if (!el) return;
      el.addEventListener('input', () => {
        const raw = el.value.trim();
        if (raw === '') {
          store.patch('sls', { [key]: null });
        } else {
          const v = evaluate(raw);
          if (v === null || !(v > 0)) return;
          store.patch('sls', { [key]: v });
        }
        invalidate();
        render();
      });
    };
    optional('#i-phi-ef', 'phi_ef');
    optional('#i-h0', 'h0_override');
    optional('#i-wmax', 'w_max_override');

    const cemSel = $('#i-cement');
    if (cemSel) {
      // `<option>`-ene fylles ÉN gang — samme felle som de andre nedtrekkene.
      cemSel.innerHTML = CEMENT_CLASSES
        .map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('');
      cemSel.addEventListener('change', () => {
        store.patch('sls', { cement: cemSel.value });
        invalidate();
        render();
      });
    }
    bindField('#i-sls-k1', (s) => s.sls.sigma_c_char_factor,
      (v) => store.patch('sls', { sigma_c_char_factor: v }), { min: 0.0001 });
    bindField('#i-sls-k2', (s) => s.sls.sigma_c_qp_factor,
      (v) => store.patch('sls', { sigma_c_qp_factor: v }), { min: 0.0001 });
    bindField('#i-sls-k3', (s) => s.sls.sigma_s_char_factor,
      (v) => store.patch('sls', { sigma_s_char_factor: v }), { min: 0.0001 });

    const assume = $('#i-assume-cracked');
    if (assume) {
      // KASTER resultatet, i motsetning til `setResultView`. Dette er en
      // FORUTSETNING for beregningen, ikke en visning av den: motoren må løse
      // snittet i stadium II på nytt. Se `invalidate()` for doktrinen.
      assume.addEventListener('change', () => {
        store.patch('sls', { assume_cracked: assume.checked });
        invalidate();
        render();
      });
    }

    const expSel = $('#i-exposure');
    if (expSel) {
      // `<option>`-ene fylles ÉN gang, aldri i `render()` — samme felle som
      // kvalitetsnedtrekkene over, og samme grunn.
      // «— none —» har verdien `''`, ikke en klasse: uten valgt klasse er det
      // UKJENT om EC2 7.2(2) gjelder, og kontrollen skal da stå ubesvart. Et
      // nedtrekk som startet på X0 ville svart på brukerens vegne.
      expSel.innerHTML = '<option value="">— none selected —</option>'
        + EXPOSURE_CLASSES.map((c) => `<option value="${esc(c.value)}">${esc(c.value)}</option>`).join('');
      expSel.addEventListener('change', () => {
        store.patch('sls', { exposure_class: expSel.value || null });
        invalidate();
        render();
      });
    }

    // Dokumentfeltene går bare i rapportens topptekst. De rører ikke noe tall,
    // og skal derfor ALDRI kaste resultatet.
    for (const key of ['project', 'title', 'author', 'date', 'note']) {
      const el = $(`#doc-${key}`);
      if (!el) continue;
      el.addEventListener('input', () => store.patch('doc', { [key]: el.value }));
    }

    const lawC = $('#i-law-c');
    if (lawC) {
      lawC.innerHTML = CONCRETE_LAWS.map((l) => `<option value="${l.value}">${esc(l.label)}</option>`).join('');
      lawC.addEventListener('change', () => { store.patch('concrete', { law: lawC.value }); invalidate(); render(); });
    }
    const lawS = $('#i-law-s');
    if (lawS) {
      lawS.innerHTML = STEEL_LAWS.map((l) => `<option value="${l.value}">${esc(l.label)}</option>`).join('');
      lawS.addEventListener('change', () => { store.patch('steel', { law: lawS.value }); invalidate(); render(); });
    }

    /* ── kvalitetsnedtrekkene (runde 6 §2.2) ──────────────────────────────
       ⚠ FELLE: `<option>`-ene fylles HER, ÉN gang, og ALDRI inne i `render()`.
       Et `select.innerHTML = …` river ut og bygger opp igjen hvert eneste
       `<option>`-element. Gjøres det midt i en opptegning — og `render()`
       kjøres fra hvert eneste felt i skjemaet — mister nedtrekket fokus, og en
       liste som står åpen lukker seg under fingeren på brukeren. Det er samme
       felle `comboEditInFlight` og `stirrupEditInFlight` finnes for, bare med
       `<option>` i stedet for radene. `render()` skal BARE sette `.value`. */
    const fckSel = $('#i-fck');
    if (fckSel) {
      // «Custom…» er DEAKTIVERT, ikke valgbar: det finnes ikke noe felt for en
      // egen `f_ck`, så et valg her ville ikke hatt noe å gjøre. Den står bare
      // så en lastet fil med f.eks. f_ck = 33 får en ÆRLIG merkelapp i stedet
      // for et tomt nedtrekk. `mat-summary` trykker selve tallet ved siden av.
      fckSel.innerHTML = CONCRETE_GRADES
        .map((g) => `<option value="${g.fck}">${esc(g.label)}</option>`).join('')
        + `<option value="custom" disabled>Custom…</option>`;
      fckSel.addEventListener('change', () => {
        const fck = Number(fckSel.value);
        if (!Number.isFinite(fck)) return;
        store.patch('concrete', { fck });
        invalidate();
        render();
      });
    }
    const steelSel = $('#i-steel-grade');
    if (steelSel) {
      // «Custom…» er her derimot VALGBAR, og det er selve låsopplåseren: den
      // rører ingen verdi, den sier bare at `k` og `ε_uk` skal kunne skrives.
      steelSel.innerHTML = STEEL_GRADES
        .map((g) => `<option value="${esc(g.label)}">${esc(g.label)}</option>`).join('')
        + `<option value="custom">Custom…</option>`;
      steelSel.addEventListener('change', () => {
        const grade = STEEL_GRADES.find((g) => g.label === steelSel.value);
        steelGradeCustom = !grade;
        if (grade) {
          // ÉN skriver. Kvaliteten setter alle tre tallene i samme `patch`,
          // og etterpå er det `matchSteelGrade` som LESER dem tilbake — ingen
          // parallell «valgt kvalitet» å holde i takt med tilstanden.
          store.patch('steel', { fyk: grade.fyk, k: grade.k, epsuk: grade.epsuk });
          invalidate();
        }
        render();
      });
    }
  }

  /** Feltverdiene skrives bare når feltet IKKE har fokus — ellers hopper markøren. */
  function syncFields() {
    const s = store.getState();
    // `fmtInput` og ikke `fmtNumber`: et felt brukeren selv skriver i skal ikke
    // vise desimaler ingen har tastet. Argumentet er et TAK — 12,5 blir stående.
    const put = (sel, value, decimals = 3) => {
      const el = $(sel);
      if (!el || el === document.activeElement) return;
      el.value = fmtInput(value, decimals);
    };
    put('#i-b', sectionWidth(s), 1);
    put('#i-h', sectionHeight(s), 1);
    {
      // `b_w` kan være TOM (null = ikke oppgitt); `fmtInput(null)` ville skrevet en
      // strek eller 0 i et felt der tomt er et gyldig svar.
      const bwEl = $('#i-bw');
      if (bwEl && bwEl !== document.activeElement) {
        const bw = Number(s.geometry?.bw);
        bwEl.value = s.geometry?.bw != null && bw > 0 ? fmtInput(bw, 1) : '';
      }
    }
    put('#i-cover', s.cover, 1);
    put('#i-cover-side', s.cover_side, 1);
    // Dokumentfeltene er tekst, ikke tall, og går derfor utenom `fmtInput`.
    // Uten denne løkka ble de lagret, men ALDRI vist igjen etter «Load JSON»
    // eller en delt lenke — boksene sto tomme med verdiene i tilstanden (#77).
    for (const key of ['project', 'title', 'author', 'date', 'note']) {
      const el = $(`#doc-${key}`);
      if (!el || el === document.activeElement) continue;
      el.value = (s.doc && s.doc[key]) || '';
    }
    put('#i-strut-angle', s.shear.strut_angle_deg, 1);
    put('#i-z-factor', s.shear.z_factor, 3);
    put('#i-k1', s.spacing.k1);
    put('#i-k2', s.spacing.k2);
    put('#i-dg', s.spacing.d_g, 1);
    put('#i-gamma-c', s.concrete.gamma_c);
    put('#i-alpha-cc', s.concrete.alpha_cc);
    put('#i-gamma-s', s.steel.gamma_s);
    put('#i-k', s.steel.k);
    put('#i-epsuk', s.steel.epsuk, 5);
    put('#i-gamma-eps', s.steel.gamma_eps);
    put('#i-es', s.steel.Es, 0);

    /* ── kvalitetsnedtrekkene: AVLEDET fra tilstanden, aldri omvendt ──────
       Verdien settes, `<option>`-ene røres ikke — se fella i `setupFields`. */
    const fckSel = $('#i-fck');
    if (fckSel && fckSel !== document.activeElement) {
      const grade = matchConcreteGrade(s.concrete.fck);
      fckSel.value = grade ? String(grade.fck) : 'custom';
    }
    const steelGrade = matchSteelGrade(s.steel);
    const steelSel = $('#i-steel-grade');
    if (steelSel && steelSel !== document.activeElement) {
      steelSel.value = steelGradeCustom || !steelGrade ? 'custom' : steelGrade.label;
    }
    // `k` og `ε_uk` ER kvalitetens tall så lenge en kvalitet treffer. Låst
    // fremfor bare gråtonet: et felt som tar imot et tastetrykk og deretter
    // motsies av nedtrekket over er nøyaktig de TO SKRIVERNE §2.2 fjerner.
    // `readOnly`, ikke `disabled`: et `disabled`-felt faller ut av tab-ringen,
    // og brukeren mister muligheten til å TABBE FORBI og lese verdien.
    const locked = Boolean(steelGrade) && !steelGradeCustom;
    for (const sel of ['#i-k', '#i-epsuk']) {
      const el = $(sel);
      if (!el) continue;
      el.readOnly = locked;
      el.classList.toggle('opacity-60', locked);
      el.title = locked
        ? `Set by the reinforcement grade (${steelGrade.label}). Choose "Custom…" in the grade list to edit it.`
        : 'Custom value — the grade list shows "Custom…" until it matches a standard grade again.';
    }

    const isSlab = s.sectionType === 'slab';
    const isCustom = s.sectionType === 'custom';
    const b = $('#i-b');
    if (b) {
      // Plata er ALLTID 1000 mm: alt regnes per meter (plan §1). Feltet vises,
      // men er låst — et redigerbart felt som ikke virker er verre enn et låst.
      // Fritt tverrsnitt: b og h er det OMSKREVNE rektangelet, avledet av
      // polygonet. Låst av samme grunn.
      b.disabled = isSlab || isCustom;
      b.classList.toggle('opacity-60', isSlab || isCustom);
      b.title = isCustom ? 'Bounding-box width, derived from the polygon.' : b.title;
    }
    const hEl = $('#i-h');
    if (hEl) {
      hEl.disabled = isCustom;
      hEl.classList.toggle('opacity-60', isCustom);
    }
    const customPanel = $('#custom-panel');
    if (customPanel) customPanel.hidden = !isCustom;
    const side = $('#w-cover-side');
    if (side) side.style.display = isSlab ? 'none' : '';

    syncCreepBox(s);
    syncSlsBox(s);

    const lawC = $('#i-law-c');
    if (lawC) lawC.value = s.concrete.law;
    const lawS = $('#i-law-s');
    if (lawS) lawS.value = s.steel.law;
  }

  /** Merker et overstyringsfelt som overstyrt. ÉN regel, tre felt. */
  function markOverride(sel, value) {
    const el = $(sel);
    if (el) el.classList.toggle('is-override', value !== null && value !== undefined && value !== '');
  }

  /**
   * Krypboksen i materialseksjonen.
   *
   * KJØRES UBETINGET, i motsetning til `syncSlsBox`. Krypet avhenger av
   * betongen, av tverrsnittets tykkelse og av miljøet — ikke av hvilke
   * lastkombinasjoner som er skrevet inn. Lå den bak bruksgrenseboksen, måtte
   * man først lage en tilnærmet permanent rad for å kunne sette den, og så
   * tilbake igjen for å se hva den gjorde. Nå står den der den hører hjemme,
   * og verdiene er satt før de trengs.
   *
   * `resolveCreep` er den SAMME funksjonen `payload.js` sender tallet fra, så
   * skjermen kan ikke vise ett kryptall mens motoren regner med et annet.
   * Kilden står ved siden av tallet, slik `w_max` gjør: et avledet tall uten
   * opphav er et tall man ikke tør stole på.
   */
  function syncCreepBox(s) {
    const put = (sel, value, decimals) => {
      const el = $(sel);
      if (!el || el === document.activeElement) return;
      el.value = value === null || value === undefined ? '' : fmtInput(value, decimals);
    };
    put('#i-rh', s.sls.RH, 0);
    put('#i-t0', s.sls.t0, 0);
    // Et felt med et tall i er en OVERSTYRING av den avledede verdien ved siden
    // av. Rammen sier det på ett blikk; uten den må man lese to celler og
    // sammenligne for å vite hvilken som gjelder.
    markOverride('#i-h0', s.sls.h0_override);
    markOverride('#i-phi-ef', s.sls.phi_ef);
    // DESIMALEN BARE NAAR DEN FINNES. «365/2» gir 182,5 døgn, og `fmtNumber(…, 0)`
    // trykte 183 — altså igjen et vist tall som ikke var det regnede, bare med en
    // mindre feil enn årsomregningen som sto her før. Et helt antall døgn skal
    // fortsatt stå uten «,0».
    put('#i-tlife', s.sls.t_life, Number.isInteger(s.sls.t_life) ? 0 : 1);
    put('#i-h0', s.sls.h0_override, 0);
    put('#i-phi-ef', s.sls.phi_ef, 2);
    const cemSel = $('#i-cement');
    if (cemSel && cemSel !== document.activeElement) cemSel.value = s.sls.cement;

    const text = (sel, value) => {
      const el = $(sel);
      if (el) el.textContent = value;
    };
    const creep = resolveCreep(s);
    const h0 = s.sls.h0_override || notionalSize(s);
    // «h₀ = 200», ikke bare «200». Et avledet tall som står alene under en
    // etikett tvinger leseren til å knytte de to sammen selv — og i en rad med
    // fire felt ved siden av hverandre er det ett ledd for mye. Størrelsen og
    // verdien hører sammen, og da skal de stå sammen.
    text('#sls-h0', Number.isFinite(h0) ? `h₀ = ${fmtNumber(h0, 0)} mm` : DASH);
    text('#sls-h0-src', s.sls.h0_override ? 'manual override'
      : s.sectionType === 'slab' ? 'drying top and bottom'
        : s.sectionType === 'custom' ? 'outer perimeter + ½ × hole perimeters (a choice, not an EC2 value)'
          : 'all four faces');
    text('#sls-phi', creep.phi === null ? DASH : `φ = ${fmtNumber(creep.phi, 2)}`);
    text('#sls-phi-src', creep.source === 'manual' ? 'manual override'
      : creep.source === 'derived' ? 'EC2 Annex B'
      : slsReasonText(creep.reason));
    // Aarene er AVLEDET av doegnene og staar rett under feltet — samme moenster
    // som h_0 og phi: tallet du skriver, og tallet det betyr.
    text('#tlife-years', `= ${fmtNumber(s.sls.t_life / 365, 1)} years`);
    text('#creep-summary', `φ = ${creep.phi === null ? DASH : fmtNumber(creep.phi, 2)}`
      + `${creep.source === 'manual' ? ' (manual)' : ''} · RH ${fmtNumber(s.sls.RH, 0)} % · `
      + `t₀ ${fmtNumber(s.sls.t0, 0)} d · t ${fmtNumber(s.sls.t_life, 0)} d`);
  }

  /**
   * SLS-boksen i lastseksjonen (spec §6.1).
   *
   * HVORFOR DEN DUKKER OPP OG FORSVINNER
   * Eksponeringsklassen styrer BARE rissviddegrensen, og rissvidde regnes bare
   * for en tilnærmet permanent kombinasjon. Uten en eneste bruksgrenserad er
   * feltene et svar på et spørsmål ingen har stilt. Regelen er den SAMME som
   * `result.sls` følger i motoren, og den leses fra det samme stedet
   * (`hasSlsCombo`) — ellers kunne skjemaet og resultatet vært uenige om
   * hvorvidt bruksgrense i det hele tatt er i bildet.
   *
   * `w_max` VISES, DEN SKRIVES IKKE
   * Tallet under «w_max» er AVLEDET av `slsLimits(state)` — nøyaktig den
   * funksjonen `payload.js` sender til motoren. Det finnes dermed ingen vei
   * der skjermen kan vise 0,30 mens beregningen bruker 0,40. Vil man noe
   * annet, skriver man en overstyring, og da sier merkelappen «manual».
   */
  function syncSlsBox(s) {
    const box = $('#sls-box');
    if (!box) return;
    const show = hasSlsCombo(s);
    box.style.display = show ? '' : 'none';
    if (!show) return;

    const expSel = $('#i-exposure');
    if (expSel && expSel !== document.activeElement) expSel.value = s.sls.exposure_class || '';
    const put = (sel, value, decimals) => {
      const el = $(sel);
      if (!el || el === document.activeElement) return;
      el.value = value === null || value === undefined ? '' : fmtInput(value, decimals);
    };
    const assumeBox = $('#i-assume-cracked');
    if (assumeBox && assumeBox !== document.activeElement) {
      assumeBox.checked = Boolean(s.sls.assume_cracked);
    }
    put('#i-wmax', s.sls.w_max_override, 2);
    markOverride('#i-wmax', s.sls.w_max_override);
    put('#i-sls-k1', s.sls.sigma_c_char_factor, 2);
    put('#i-sls-k2', s.sls.sigma_c_qp_factor, 2);
    put('#i-sls-k3', s.sls.sigma_s_char_factor, 2);

    // ⚠ INGEN `innerHTML` HER. `syncSlsBox` kalles fra `syncFields`, altså fra
    // hvert eneste tastetrykk i skjemaet, og et `innerHTML` i den veien river
    // ut og bygger opp igjen det den treffer — fella `#i-fck` og de andre
    // nedtrekkene er beskyttet mot. Merkelappene er derfor rene tegn
    // (`textContent`), og de faste `<sub>`-ene står i markupen.
    const limits = slsLimits(s);
    const text = (sel, value) => {
      const el = $(sel);
      if (el) el.textContent = value;
    };
    text('#sls-wmax', limits.w_max === null ? DASH : fmtNumber(limits.w_max, 2));
    // De to tomme tilfellene har ULIK grunn og skal derfor ikke se like ut:
    // «ingen klasse valgt» kan brukeren rette på, «klassen har ingen anbefalt
    // verdi» kan hen ikke. Den lange forklaringen står i SLS-raden i
    // resultatet (`slsReasonText`); her står bare den korte merkelappen.
    text('#sls-wmax-src', limits.w_max_source === 'manual' ? 'manual override'
      : limits.w_max_source === 'class' ? `from ${s.sls.exposure_class}`
      : limits.w_max_reason === 'no_crack_width_limit' ? 'no recommended value for this class'
      : 'select a class, or set a value below');
    text('#sls-summary', `${s.sls.exposure_class || 'no class'} · w_max `
      + `${limits.w_max === null ? DASH : fmtNumber(limits.w_max, 2)} mm`);
    // Folden inneholder nå bare grenser og overstyringer — krypet har sin egen
    // boks i seksjon 1. Sammendraget sier derfor det som står i DENNE folden.
    text('#adv-sls-summary', `${limits.w_max_source === 'manual' ? 'w_max manual · ' : ''}`
      + `${fmtNumber(s.sls.sigma_c_char_factor, 2)}/`
      + `${fmtNumber(s.sls.sigma_c_qp_factor, 2)}/`
      + `${fmtNumber(s.sls.sigma_s_char_factor, 2)}`);
  }

  /* ---------------------------------------------------------------- *
   * Segmenter og brikker
   * ---------------------------------------------------------------- */

  function renderSegment(sel, current, onPick) {
    const el = $(sel);
    if (!el) return;
    for (const btn of Array.from(el.children)) {
      btn.dataset.on = String(btn.dataset.v === current);
      btn.onclick = () => onPick(btn.dataset.v);
    }
  }

  /**
   * `items[i].disabled` (endringsrunde 4 §2) gjør chippen `disabled` med dempet
   * stil og ingen klikkhandler — MEN `title` beholdes, for den er der
   * begrunnelsen står («et resistance quoted at a single axial force is one
   * point on a curve»). En deaktivert chip UTEN grunn i `title` er like
   * uforklarlig som et felt som bare avviser tastetrykket.
   */
  function renderChips(sel, items, current, onPick) {
    const el = $(sel);
    if (!el) return;
    el.innerHTML = items
      .map((i) => `<button type="button" class="chip${i.disabled ? ' opacity-40 cursor-not-allowed' : ''}" ` +
                  `data-v="${esc(i.value)}" data-on="${String(i.value === current)}" ` +
                  `${i.disabled ? 'disabled' : ''} title="${esc(i.title || '')}">${esc(i.label)}</button>`)
      .join('');
    for (const btn of Array.from(el.children)) {
      if (btn.disabled) continue;
      btn.onclick = () => onPick(btn.dataset.v);
    }
  }

  /* ---------------------------------------------------------------- *
   * Armering
   * ---------------------------------------------------------------- */

  function renderLayers() {
    const host = $('#layers');
    if (!host) return;
    const s = store.getState();
    // `state.direction` finnes ikke lenger (endringsrunde 4 §1.2) — retningen ER
    // fortegnet på den AKTIVE kombinasjonens `M_Ed`. `thetaFor(s.direction)` ville
    // fra nå av bare fått `undefined` inn og alltid svart θ = 0, uten feilmelding.
    const theta = activeComboTheta(s);
    const isSlab = s.sectionType === 'slab';
    const perMeter = isSlab ? '/m' : '';

    if (!s.layers.length) {
      host.innerHTML =
        `<div class="px-4 py-6 text-center text-sm text-slate-500">No reinforcement layers yet. ` +
        `Type <span class="font-mono text-sky-300">${isSlab ? 'Ø12 c113 b 31' : '3Ø20 b 50'}</span> ` +
        `in the line above, or press "+ New layer" and fill in the fields.</div>`;
      return;
    }

    // DELTE RADER (v6 §5): lagene i en rad vises samlet, i radens rekkefølge, rett
    // under radens første lag — ellers kunne et innrykket lag havne under et lag på
    // den andre kanten og se ut som om det hørte til det. Uten delte rader er
    // rekkefølgen `s.layers` som før.
    const { rows: layerRowList, problems: rowProblems } = resolveRows(s.layers);
    const rowOf = new Map();
    for (const row of layerRowList) for (const l of row.layers) rowOf.set(l, row);
    const ordered = [];
    for (const layer of s.layers) {
      const row = rowOf.get(layer);
      if (row && row.layers.length > 1) {
        if (row.layers[0] === layer) ordered.push(...row.layers);
      } else ordered.push(layer);
    }

    host.innerHTML = ordered.map((layer) => {
      const area = layerArea(layer);
      const d = layerDepth(layer, sectionHeight(s), theta);
      const n = layerBarCount(layer);
      const row = rowOf.get(layer);
      const shared = !!row && row.layers.length > 1;
      const ownCc = layer.mode !== 'spacing' && Number(layer.spacing) > 0;
      const label = layer.mode === 'spacing'
        ? `<b class="text-amber-300">Ø${fmtNumber(layer.dia, 1)}</b> c/c <b class="text-amber-300">${fmtNumber(layer.spacing, 0)}</b>`
        : `<b class="text-amber-300">${fmtNumber(layer.count, 0)}</b> × <b class="text-amber-300">Ø${fmtNumber(layer.dia, 1)}</b>`
          + (ownCc ? ` <span class="text-slate-300">c/c ${fmtNumber(layer.spacing, 0)}</span>` : '')
          + (ownCc && Number(layer.y_offset) ? ` <span class="text-slate-400">↔ ${fmtNumber(layer.y_offset, 0)}</span>` : '')
          + (isPrestressedLayer(layer)
            ? ` <span class="text-sky-300" title="Prestressed tendons">tendon σ<sub>p0</sub> ${fmtNumber(layer.prestress.sigma_p0, 0)}</span>`
            : '');
      const open = editing === layer.id;
      const nested = shared && row.layers[0] !== layer;
      let rowTag = '';
      if (shared) {
        rowTag = nested
          ? `same row as ${esc(row.layers[0].id)}`
          : `row with ${row.layers.slice(1).map((l) => esc(l.id)).join(', ')}`;
      } else if (rowProblems.has(layer)) {
        rowTag = `<span class="text-amber-300">row link ignored</span>`;
      }
      // Et platelag (per meter) i en bjelke (sluttrunden, punkt 1): arealet er per
      // meter bredde, ikke bjelkens. Det skal synes i lista, ikke bare i en melding.
      if (!isSlab && layer.mode === 'spacing') {
        rowTag = `<span class="text-amber-300" title="Counted per metre of width, whatever the beam width is">per metre — not this beam's width</span>`;
      }
      // Selve radformen ligger i `layerRowHtml` på modulnivå. Her bygges bare
      // tallene, og de bygges ÉN gang hver: `area`, `d` og `n` over er de
      // eneste kildene til A_s, d og antall jern i denne raden.
      return layerRowHtml({
        id: layer.id,
        edge: layer.edge,
        label,
        // I en delt rad står `d` ved siden av `d_c` også på smal skjerm: at Ø16 og
        // Ø12 i samme rad har ULIK d er hele poenget med å vise dem hver for seg.
        dc: `d<sub>c</sub> ${fmtNumber(layer.dc, 1)}` +
          (shared ? ` · d ${fmtLength(d, 0)}` : '') +
          (isLocked(layer.id) ? ' <span title="Derived automatically (EC2 8.2 stacking)">🔒</span>' : ''),
        facts: `A<sub>s</sub> ${fmtArea(area)} mm²${perMeter} · d ${fmtLength(d, 0)} mm · ${barsText(n)}`,
        open,
        editor: open ? rowEditor(layer, s) : '',
        rowTag,
        nested,
      });
    }).join('') + (s.layers.some(isPrestressedLayer) ? prestressStagePanel(s) : '');

    bindLayerRows(host);
  }

  /**
   * Radeditoren: HVERT felt redigerbart uten å kunne grammatikken.
   *
   * Ø-brikkeraden er den ene tingen som er hentet fra mockup B, og den ligger
   * HER og ikke i innleggingslinja: korthånden skal fortsatt være hovedveien,
   * mens brikkene er utveien for den som ikke vil lære den. Brikker kan ikke
   * uttrykke en vilkårlig verdi, så tallfeltet ved siden av er ikke overflødig
   * — c/c 113 fra platefixturen står ikke på noen brikkeliste.
   */
  function rowEditor(layer, state) {
    const isSpacing = layer.mode === 'spacing';
    const locked = isLocked(layer.id);
    const auto = autoDcPreview(state, layer.id);
    return `<div class="px-3 pb-3 pt-1 border-t border-slate-700/60 grid gap-3 md:grid-cols-[1fr_auto]">
      <div class="space-y-2">
        <div>
          <span class="field-label">Diameter Ø [mm]</span>
          <div class="flex flex-wrap items-center gap-1.5">
            ${BAR_DIAMETERS.map((d) => `<button type="button" class="chip !text-[11px]" data-dia="${esc(layer.id)}" data-v="${d}" data-on="${String(Number(layer.dia) === d)}">${d}</button>`).join('')}
            <input type="text" inputmode="text" class="!w-20 ml-1" data-f="dia" data-l="${esc(layer.id)}" value="${fmtInput(layer.dia, 2)}" aria-label="Diameter">
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3 max-w-md">
          ${isSpacing
            ? `<label><span class="field-label">Spacing c/c [mm]</span><input type="text" inputmode="text" data-f="spacing" data-l="${esc(layer.id)}" value="${fmtInput(layer.spacing, 1)}"></label>`
            : `<label><span class="field-label">Number of bars</span><input type="text" inputmode="numeric" data-f="count" data-l="${esc(layer.id)}" value="${fmtInput(layer.count, 0)}"></label>`}
          <div>
            <span class="field-label">Edge d<sub>c</sub> is measured from</span>
            <div class="seg w-full" data-edgeseg="${esc(layer.id)}">
              <button type="button" data-v="bottom" data-on="${String(layer.edge !== 'top')}" class="flex-1">Bottom</button>
              <button type="button" data-v="top" data-on="${String(layer.edge === 'top')}" class="flex-1">Top</button>
            </div>
          </div>
        </div>
        ${perMetreNotice(layer, state)}
        ${rowPlacementEditor(layer, state)}
        <div class="max-w-md">
          <span class="field-label">d<sub>c</sub> — edge to bar CENTRE [mm]</span>
          <div class="flex items-center gap-2">
            <button type="button" class="chip shrink-0" data-lock="${esc(layer.id)}"
                    title="${locked ? 'Unlock to type d_c yourself' : 'Lock to the EC2 8.2 derived value'}">${locked ? '🔒 derived' : '🔓 custom value'}</button>
            <input type="text" inputmode="text" data-f="dc" data-l="${esc(layer.id)}" value="${fmtInput(layer.dc, 2)}"
                   ${locked ? 'readonly class="opacity-60"' : ''} aria-label="d_c">
          </div>
          <p class="text-[11px] text-slate-500 mt-1 num">
            ${locked
              ? `Kept at the EC2 8.2 derived value = <b>${fmtNumber(auto, 2)} mm</b>, recalculated whenever cover, stirrup diameter, this layer's Ø, or a layer stacked below it on the same edge changes.`
              : `Entered manually. The derived value would be ${fmtNumber(auto, 2)} mm.`}
          </p>
        </div>
        ${isSpacing ? '' : tendonEditor(layer)}
      </div>
      <div class="text-[11px] text-slate-500 num md:text-right md:w-44 space-y-1">
        <div>Shorthand: <span class="font-mono text-slate-400">${esc(shorthandOf(layer))}</span></div>
        <div>A<sub>s</sub> ${fmtArea(layerArea(layer))} mm²${state.sectionType === 'slab' ? '/m' : ''}</div>
        <div>${barsText(layerBarCount(layer))} drawn</div>
        <button type="button" class="chip mt-1" data-close="1">Close</button>
      </div>
    </div>`;
  }

  /**
   * «Row» og «Placement» i radeditoren (v6 §5).
   *
   * ROW: egen rad, eller samme rad som et annet lag. Bare lag det FAKTISK går an å
   * dele rad med tilbys — samme kant, samme regnemåte (antall/c-c), ikke spennlag,
   * og ikke et lag som allerede peker (via andre) tilbake hit: da ville valget
   * lukket en ring, og modellen ville kuttet den med en feilmelding. Et lag andre
   * peker på, står som «Own row» og får en linje som sier hvem som deler den.
   *
   * PLACEMENT (bare bjelke, `bars`): Auto fordeler jernene mellom bøylebeina (og
   * fletter dem med resten av raden); c/c legger dem med gitt senteravstand,
   * sentrert, pluss en valgfri sideforskyvning. Bytte til c/c starter på den
   * senteravstanden auto-plasseringen hadde, så jernene ikke hopper.
   */
  function rowPlacementEditor(layer, state) {
    if (isPrestressedLayer(layer)) return '';
    const id = esc(layer.id);
    const layers = state.layers || [];
    const reachesMe = (start) => {
      const seen = new Set();
      let cur = start;
      while (cur && !seen.has(cur.id)) {
        if (cur.id === layer.id) return true;
        seen.add(cur.id);
        cur = cur.row_with ? layers.find((l) => l.id === cur.row_with) : null;
      }
      return false;
    };
    const options = layers.filter((l) => l.id !== layer.id && l.edge === layer.edge
      && (l.mode === 'spacing') === (layer.mode === 'spacing')
      && !isPrestressedLayer(l) && !reachesMe(l));
    const current = layer.row_with || '';
    const known = options.some((l) => l.id === current);
    const sharers = layers.filter((l) => l.row_with === layer.id).map((l) => esc(l.id));
    const rowSelect = `<label class="block">
        <span class="field-label">Row</span>
        <select data-rowsel="${id}" class="w-full" aria-label="Row">
          <option value="" ${current ? '' : 'selected'}>Own row</option>
          ${options.map((l) => `<option value="${esc(l.id)}" ${l.id === current ? 'selected' : ''}>Same row as ${esc(l.id)} — ${esc(layerShortLabel(l))}</option>`).join('')}
          ${current && !known ? `<option value="${esc(current)}" selected>Same row as ${esc(current)} (invalid)</option>` : ''}
        </select>
        ${sharers.length ? `<span class="text-[11px] text-slate-500">Shared with ${sharers.join(', ')}</span>` : ''}
      </label>`;
    if (layer.mode === 'spacing') {
      return `<div class="grid grid-cols-2 gap-3 max-w-md">${rowSelect}
        <p class="text-[11px] text-slate-500 self-end">A second layer in the same row is drawn shifted half a spacing; each keeps its own d<sub>c</sub>.</p></div>`;
    }
    const cc = Number(layer.spacing) > 0;
    return `<div class="grid grid-cols-2 gap-3 max-w-md">
        ${rowSelect}
        <div>
          <span class="field-label">Placement</span>
          <div class="seg w-full" data-placeseg="${id}">
            <button type="button" data-v="auto" data-on="${String(!cc)}" class="flex-1" title="Spread between the stirrup legs; interleaved with the rest of the row">Auto</button>
            <button type="button" data-v="cc" data-on="${String(cc)}" class="flex-1" title="Bars at a given c/c, centred, with an optional sideways offset">c/c</button>
          </div>
        </div>
        ${cc ? `<label><span class="field-label">c/c [mm]</span><input type="text" inputmode="text" data-rf="spacing" data-l="${id}" value="${fmtInput(layer.spacing, 1)}" aria-label="Bar spacing c/c"></label>
        <label><span class="field-label">Offset from centre [mm]</span><input type="text" inputmode="text" data-rf="y_offset" data-l="${id}" value="${fmtInput(layer.y_offset || 0, 1)}" aria-label="Sideways offset"></label>` : ''}
      </div>`;
  }

  /**
   * Et platelag (`Ø c/c`, per meter) i en bjelke (sluttrunden, punkt 1): sier hva det
   * regnes som, med tallene, og tilbyr én knapp som gjør det om til så mange jern som
   * får plass. Lag fra før regnes som før til brukeren trykker.
   */
  function perMetreNotice(layer, state) {
    if (layer.mode !== 'spacing' || state.sectionType === 'slab') return '';
    const conv = spacingLayerToBars(layer, barGeometry(state), state);
    const id = esc(layer.id);
    return `<div class="max-w-md rounded border border-amber-700/60 bg-amber-950/30 px-2 py-1.5 text-[11px] text-amber-200" data-per-metre="${id}">
        Counted per metre width: ${fmtArea(layerArea(layer))} mm²/m, but the beam is ${fmtNumber(sectionWidth(state), 0)} mm wide.
        <button type="button" class="chip !text-[11px] ml-1" data-convert="${id}">Convert to ${barsText(conv.count)}</button>
      </div>`;
  }

  /** «4Ø12» / «Ø12 c/c 200» — kort navn på et lag i en nedtrekksliste. */
  function layerShortLabel(l) {
    return l.mode === 'spacing'
      ? `Ø${fmtNumber(l.dia, 0)} c/c ${fmtNumber(l.spacing, 0)}`
      : `${fmtNumber(l.count, 0)}Ø${fmtNumber(l.dia, 0)}`;
  }

  /**
   * Senteravstanden auto-plasseringen gir laget nå, rundet til 5 mm — startverdien
   * når brukeren bytter til c/c, så jernene ikke flytter seg merkbart ved byttet.
   * Ett jern har ingen senteravstand; da tilbys 200.
   */
  function currentPitch(layer, state) {
    const pos = (barPositions(layer, barGeometry(state), barPlacementOpts(state)) || [])
      .map((p) => p.y).sort((a, b) => a - b);
    if (pos.length < 2) return 200;
    const pitch = (pos[pos.length - 1] - pos[0]) / (pos.length - 1);
    return Math.max(5, Math.round(pitch / 5) * 5);
  }

  /**
   * Spennlaget (sak #84) i radeditoren: en bryter, og når den er på, materialet og
   * forspenningen. Diameteren over brukes da bare til tegningen — arealet er
   * antall × A_p, og det står med egen merkelapp så ingen tror Ø12,5 betyr 122,7 mm².
   */
  function tendonEditor(layer) {
    const on = isPrestressedLayer(layer);
    const id = esc(layer.id);
    const ps = layer.prestress || {};
    const field = (f, label, dec) => `<label><span class="field-label">${label}</span>
      <input type="text" inputmode="text" data-pf="${f}" data-l="${id}" value="${fmtInput(ps[f], dec)}"></label>`;
    return `<div class="max-w-md">
      <button type="button" class="chip" data-ps-toggle="${id}" data-on="${String(on)}"
              title="Treat this layer as bonded prestressing tendons (pre-tensioned)">${on ? '✓ Prestressed tendons' : 'Prestressed tendons'}</button>
      ${on ? `<div class="grid grid-cols-2 md:grid-cols-3 gap-2 mt-2">
        ${field('area_per_tendon', 'A<sub>p</sub> per tendon [mm²]', 1)}
        ${field('sigma_p0', 'σ<sub>p0</sub> before transfer [MPa]', 1)}
        ${field('fp01k', 'f<sub>p0,1k</sub> [MPa]', 0)}
        ${field('fpk', 'f<sub>pk</sub> [MPa]', 0)}
        ${field('Ep', 'E<sub>p</sub> [MPa]', 0)}
        ${field('epsuk', 'ε<sub>uk</sub> [–]', 4)}
      </div>
      <p class="text-[11px] text-slate-500 mt-1">Tension positive. Ø is used for the drawing only; the steel area is ${fmtNumber(layer.count, 0)} × A<sub>p</sub> = ${fmtArea(layerArea(layer))} mm². Stage data (f<sub>ck</sub>(t₀), moments, losses) below the layer list.</p>` : ''}
    </div>`;
  }

  /**
   * Stegdataene, under lagslista — BARE når et lag er forspent. Tomt felt = utled
   * (egenvekt fra spenn og densitet, permanent = overføring, tapene etter EC2 5.46).
   * Tallet som vises ved siden av er det payloaden sender (`prestressMoments`).
   */
  function prestressStagePanel(s) {
    const ps = s.prestress || {};
    const m = prestressMoments(s);
    const creep = prestressCreep(s);
    const fld = (f, label, dec, hint) => `<label><span class="field-label">${label}</span>
      <input type="text" inputmode="text" data-psg="${f}" value="${fmtInput(ps[f], dec)}" placeholder="${esc(hint)}"></label>`;
    const src = { manual: 'entered', self_weight: 'self-weight', zero: 'no span given → 0', transfer: '= transfer' };
    return `<div class="px-3 py-3 bg-slate-900/40" id="prestress-stage-inputs">
      <div class="text-xs text-slate-400 mb-2">Prestress stages — transfer t₀, long term t∞, loaded (per characteristic / quasi-permanent combination)</div>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
        ${fld('fck_t0', 'f<sub>ck</sub>(t₀) at transfer [MPa] *', 1, 'required')}
        ${fld('t0_transfer', 'Age at transfer t₀ [days] *', 1, 'required')}
        ${fld('phi_override', 'φ(t∞, t₀) override [–]', 3, creep.phi === null ? 'derived' : `${fmtNumber(creep.phi, 3)} (derived)`)}
        ${fld('span', 'Span L [m] (self-weight helper)', 2, 'none')}
        ${fld('density', 'Density [kN/m³]', 1, '25')}
        ${fld('relaxation_class', 'Relaxation class (EC2 3.3.2)', 0, '2')}
        ${fld('M_transfer', 'M at transfer [kNm]', 1, `${fmtNumber(m.M_transfer, 1)} (${src[m.transfer_source]})`)}
        ${fld('M_permanent', 'M permanent t∞ [kNm]', 1, `${fmtNumber(m.M_permanent, 1)} (${src[m.permanent_source]})`)}
        ${fld('sigma_p_inf', 'σ<sub>p,∞</sub> override [MPa]', 1, 'compute losses')}
      </div>
      <p class="text-[11px] text-slate-500 mt-1">Self-weight M<sub>g</sub> = −ρ·A·L²/8 = ${m.M_g === null ? '–' : fmtNumber(m.M_g, 1)} kNm. Losses use φ(t∞, t₀) = <b>${creep.phi === null ? '–' : fmtNumber(creep.phi, 3)}</b> (${creep.source === 'manual' ? 'entered here' : `EC2 annex B from the age at transfer; RH, cement class, service life and h₀ from the creep box`}) — the SLS φ<sub>ef</sub> override does not apply to the losses. * required. Empty optional field = derived.</p>
    </div>`;
  }

  function bindLayerRows(host) {
    /*
     * FOKUS MAA GJENOPPRETTES ETTER `render()`.
     *
     * `render()` bygger `#layers` med `innerHTML`, saa knappen som ble klikket
     * er et ANNET element etterpaa — det gamle er kastet, og fokus faller til
     * `<body>`. Med mus merkes det ikke. Med tastatur er det alvorlig: du
     * tabber til raden, trykker Enter, og har ingen posisjon lenger. Neste Tab
     * starter fra toppen av dokumentet.
     *
     * Dette er samme felle som `comboEditInFlight` og `stirrupEditInFlight`
     * finnes for, men den kan ikke loeses paa samme maate her: der hindrer
     * flagget omtegningen, mens her ER omtegningen hele poenget — editoren skal
     * jo dukke opp. Derfor gjenopprettes fokus i stedet, paa det nye elementet
     * med samme `data-open`.
     */
    // Slaar opp paa `dataset` i stedet for en attributt-selektor: en lag-id gaar
    // rett inn i selektoren ellers, og «L1» er trygg i dag uten at noe HOLDER den
    // trygg i morgen.
    const refocusRow = (id) => {
      for (const el of host.querySelectorAll('[data-open]')) {
        if (el.dataset.open === id) { el.focus(); return; }
      }
    };
    host.querySelectorAll('[data-open]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.open;
        editing = editing === id ? null : id;
        render();
        refocusRow(id);
      };
    });
    host.querySelectorAll('[data-close]').forEach((el) => {
      el.onclick = () => {
        // `editing` ER raden som lukkes — `data-close` baerer ingen id.
        const id = editing;
        editing = null;
        render();
        // Tilbake til radknappen editoren hoerte til, ikke til `<body>`.
        if (id) refocusRow(id);
      };
    });
    host.querySelectorAll('[data-edge]').forEach((el) => {
      el.onclick = () => {
        const layer = store.getState().layers.find((l) => l.id === el.dataset.edge);
        if (!layer) return;
        store.updateLayer(layer.id, { edge: layer.edge === 'top' ? 'bottom' : 'top' });
        invalidate(); render();
      };
    });
    host.querySelectorAll('[data-edgeseg]').forEach((el) => {
      for (const btn of Array.from(el.children)) {
        btn.onclick = () => { store.updateLayer(el.dataset.edgeseg, { edge: btn.dataset.v }); invalidate(); render(); };
      }
    });
    host.querySelectorAll('[data-dup]').forEach((el) => {
      el.onclick = () => {
        // `store.duplicateLayer` setter ALLTID `dc_auto: true` på kopien og
        // stabler den utenfor kilden (§3.4, bestillingens punkt 2) — ingen
        // lokal bokføring trengs her lenger.
        store.duplicateLayer(el.dataset.dup);
        invalidate(); render();
      };
    });
    host.querySelectorAll('[data-del]').forEach((el) => {
      el.onclick = () => {
        store.removeLayer(el.dataset.del);
        if (editing === el.dataset.del) editing = null;
        invalidate(); render();
      };
    });
    host.querySelectorAll('[data-dia]').forEach((el) => {
      el.onclick = () => { setLayerValue(el.dataset.dia, 'dia', Number(el.dataset.v)); };
    });
    host.querySelectorAll('[data-lock]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.lock;
        // Åpner låsen igjen: sett `dc_auto: true`. `store.updateLayer` regner
        // selv `dc` på nytt med det samme (§3.1) — ingen egen resync trengs.
        store.updateLayer(id, { dc_auto: !isLocked(id) });
        invalidate(); render();
      };
    });
    // Row / Placement (v6 §5). Strukturelle endringer: omtegningen er poenget.
    host.querySelectorAll('select[data-rowsel]').forEach((el) => {
      el.onchange = () => {
        store.updateLayer(el.dataset.rowsel, { row_with: el.value || undefined });
        invalidate(); render();
      };
    });
    host.querySelectorAll('[data-placeseg]').forEach((el) => {
      for (const btn of Array.from(el.children)) {
        btn.onclick = () => {
          const id = el.dataset.placeseg;
          const st = store.getState();
          const layer = st.layers.find((l) => l.id === id);
          if (!layer) return;
          // `undefined`, ikke `null`/0: `normaliseRowFields` FJERNER da nøkkelen, og
          // laget ser ut som et lag som aldri hadde c/c (samme payload som før).
          store.updateLayer(id, btn.dataset.v === 'cc'
            ? { spacing: currentPitch(layer, st) }
            : { spacing: undefined, y_offset: undefined });
          invalidate(); render();
        };
      }
    });
    host.querySelectorAll('input[data-rf]').forEach((el) => {
      const field = el.dataset.rf;
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        setLayerValue(el.dataset.l, field, field === 'y_offset' && value === 0 ? undefined : value);
      }, field === 'spacing' ? { min: 1 } : {});
    });
    host.querySelectorAll('[data-convert]').forEach((el) => {
      el.onclick = () => {
        const st = store.getState();
        const layer = st.layers.find((l) => l.id === el.dataset.convert);
        if (!layer) return;
        store.updateLayer(layer.id, spacingLayerToBars(layer, barGeometry(st), st));
        invalidate(); render();
      };
    });
    host.querySelectorAll('input[data-f]').forEach((el) => {
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        // En ny c/c i et platelag i en BJELKE er en c/c uten antall: den blir n jern
        // som får plass (sluttrunden, punkt 1), ikke et nytt tall per meter.
        const st = store.getState();
        const layer = st.layers.find((l) => l.id === el.dataset.l);
        if (el.dataset.f === 'spacing' && layer && layer.mode === 'spacing' && st.sectionType !== 'slab') {
          store.updateLayer(layer.id, spacingLayerToBars({ ...layer, spacing: value }, barGeometry(st), st));
          invalidate(); render();
          return;
        }
        setLayerValue(el.dataset.l, el.dataset.f, value);
      }, el.dataset.f === 'count' ? { min: 1, integer: true } : { min: 0.01 });
    });
    // SPENNLAG (sak #84).
    host.querySelectorAll('[data-ps-toggle]').forEach((el) => {
      el.onclick = () => {
        const layer = store.getState().layers.find((l) => l.id === el.dataset.psToggle);
        if (!layer) return;
        store.updateLayer(layer.id, {
          prestress: isPrestressedLayer(layer) ? null : { ...PRESTRESS_STEEL_DEFAULTS },
          ...(isPrestressedLayer(layer) ? {} : { dia: 12.5 }),
        });
        invalidate(); render();
      };
    });
    host.querySelectorAll('input[data-pf]').forEach((el) => {
      // σ_p0 har INGEN nedre grense her, med vilje: et negativt tall skal nå motoren og
      // avvises der med en melding (feil fortegn), ikke stille klemmes til et minimum.
      const rules = el.dataset.pf === 'sigma_p0' ? {} : { min: 1e-9 };
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        const layer = store.getState().layers.find((l) => l.id === el.dataset.l);
        if (!layer) return;
        store.updateLayer(layer.id, { prestress: { ...layer.prestress, [el.dataset.pf]: value } });
        invalidate(); render();
      }, rules);
    });
    host.querySelectorAll('input[data-psg]').forEach((el) => {
      bindNumericInput(el, (value) => {
        // Tomt felt = UTLED (null), ikke «ugyldig». Søppel tegnes bare på nytt.
        if (value === null && String(el.value).trim() !== '') { render(); return; }
        store.patch('prestress', { [el.dataset.psg]: value });
        invalidate(); render();
      });
    });
  }

  /**
   * Én feltendring i et lag.
   *
   * `store.updateLayer` gjør nå ALT selv (§3.4): skriver brukeren `dc`, låser
   * den laget FØRST og regner de andre auto-lagene på nytt; endres `dia`
   * eller `edge`, flyttes ethvert `dc_auto`-lag på kanten. Denne funksjonen
   * skal derfor IKKE lenger regne `dc` selv — gjorde den det, ville den
   * komme i veien for `recomputeAutoDc`s egen stabling (§2.2).
   */
  function setLayerValue(id, field, value) {
    store.updateLayer(id, { [field]: value });
    invalidate();
    render();
  }

  /* ---------------------------------------------------------------- *
   * Skjærarmering (§B)
   * ---------------------------------------------------------------- */

  /**
   * Samme vakt som `comboEditInFlight` under, og av nøyaktig samme grunn:
   * `render()` bygger radlista på nytt med `innerHTML`, og `blur` fyrer FØR
   * TAB flytter fokus. Uten flagget finnes elementet nettleseren var på vei
   * til ikke lenger, og fokus faller ut av gruppa midt i inntastingen — den
   * regresjonen ble merket med én gang forrige gang den slapp gjennom.
   * Strukturelle endringer (legg til / fjern rad) setter det IKKE: der er
   * omtegningen hele poenget.
   */
  let stirrupEditInFlight = false;
  /** Hva «Calculate as wide beam» gjorde (`wideBeamSummary`); står til den lukkes. */
  let conversionNote = '';
  /** Venter på svar om en parkert bjelke skal erstattes (inline, se `renderStirrups`). */
  let confirmWideBeam = false;

  function convertToWideBeam(overwrite) {
    confirmWideBeam = false;
    const res = store.convertSlabToWideBeam({ overwriteParkedBeam: overwrite });
    conversionNote = res && res.converted ? wideBeamSummary(res) : '';
    invalidate();
    render();
  }

  function renderStirrups() {
    const host = $('#stirrups');
    if (!host) return;
    if (stirrupEditInFlight) return;
    const s = store.getState();
    // `list`, ikke `rows`: `rows()` er den modulnivå-funksjonen som bygger
    // nøkkel/verdi-linjene i resultatpanelet, og en skygge her ville vært en
    // felle for den neste som skulle bruke den.
    const list = s.shear?.stirrups || [];
    const isSlab = s.sectionType === 'slab';
    // Spørsmålet om å erstatte bjelka hører til plata; bytter brukeren type, er det borte.
    if (!isSlab) confirmWideBeam = false;

    if (!list.length) {
      // Tom liste er IKKE et hull i skjemaet: den er signalet til motoren om å
      // ta V_Rd,c-veien (EC2 6.2.1(4)). For en plate er den tilstanden
      // PERMANENT (§A1 i store.js) — teksten skal derfor ikke tilby en knapp
      // som ikke finnes, og heller ikke ligge under en bjelke som ennå ikke
      // har fått bøyler.
      // «REGN SOM BRED BJELKE» (v6 §4) står HER, i plata sin skjærnote: det er
      // nettopp her en som leter etter bøyler i en plate havner, og setningen over
      // knappen sier hvorfor plata selv ikke har dem.
      host.innerHTML = isSlab
        ? `<div class="px-3 py-3 text-[12px] text-slate-500">Shear reinforcement is not designed for ` +
          `slabs in this version. EC2 6.2.3 and 9.2.2 are beam rules, and 9.3.2 does not allow shear ` +
          `reinforcement in slabs thinner than 200 mm. The shear capacity reported is V<sub>Rd,c</sub> ` +
          `to EC2 6.2.2 — the concrete alone, per metre of slab width.` +
          `<div class="mt-2 flex flex-wrap items-center gap-2">` +
          (confirmWideBeam
            // INLINE spørsmål, ikke `confirm()`: en nettleserdialog blokkerer siden og
            // kan ikke styles eller testes. Det spørres bare når en bjelke er parkert.
            ? `<span class="text-[12px] text-amber-200">You already have a beam from before you switched to Slab. Replace it with the wide beam?</span>` +
              `<button type="button" id="slab-to-beam-replace" class="px-2.5 py-1.5 rounded bg-amber-700 hover:bg-amber-600 border border-amber-600 text-xs text-white">Replace beam</button>` +
              `<button type="button" id="slab-to-beam-cancel" class="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 border border-slate-600 text-xs text-slate-200">Keep the earlier beam (cancel)</button>`
            : `<button type="button" id="slab-to-beam" class="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 border border-slate-600 text-xs text-slate-200" ` +
              `title="Each Ø c/c layer becomes ceil(1000/c/c) bars in a 1000 mm wide beam, and an outer stirrup is added">Calculate as wide beam</button>` +
              `<span class="text-[11px]">Need stirrups? Converts to a 1000 mm wide beam: each Ø c/c layer becomes ceil(1000 / c/c) bars ` +
              `(rounded up, so the area never drops), shared rows are interleaved automatically, and one outer stirrup is added — ` +
              `inner stirrups may be needed for s<sub>t</sub>. The slab is kept and comes back when you switch to Slab.</span>`) +
          `</div></div>`
        : `<div class="px-3 py-3 text-[12px] text-slate-500">No stirrups. The shear capacity is then ` +
          `V<sub>Rd</sub> = V<sub>Rd,c</sub> — the concrete alone (EC2 6.2.1(4)), which is what a slab ` +
          `normally relies on. Press "+ Add stirrups" to add shear reinforcement.</div>`;
      const toBeam = host.querySelector('#slab-to-beam');
      if (toBeam) {
        toBeam.onclick = () => {
          // En parkert bjelke (fra før brukeren byttet til Slab) erstattes bare etter
          // spørsmål — storen nekter ellers, så den ikke forsvinner i det stille.
          if (store.hasParkedBeam()) { confirmWideBeam = true; render(); return; }
          convertToWideBeam(false);
        };
      }
      const replace = host.querySelector('#slab-to-beam-replace');
      if (replace) replace.onclick = () => convertToWideBeam(true);
      const keep = host.querySelector('#slab-to-beam-cancel');
      if (keep) keep.onclick = () => { confirmWideBeam = false; render(); };
      return;
    }

    // `st` alene: løpenummeret `i` trengtes bare til linja som forklarte at
    // denne Ø-en og geometriens er den samme. Den står nå i `HINTS`, og merket
    // under peker på den — så forklaringen er der på ALLE rader i stedet for
    // bare den første, uten å koste en eneste linje i noen av dem.
    //
    // Geometrikolonnen er FAST smal (`minmax(0,26rem)` i index.html, ≈390px
    // innvendig etter padding) uansett vindusbredde — en fast pikselbredde
    // (`!w-NN`) på fire felt pluss en tekst og en knapp gikk derfor aldri opp,
    // og f_ywk var den som måtte gi etter og falle ned på egen linje.
    // Løsningen er et `grid grid-cols-4`: de fire feltene deler bredden som
    // LIKE BRØKDELER av raden i stedet for faste piksler, så de alltid er
    // like store og alltid på linje, uansett hvor smal kolonnen er.
    // A_sw/s og sletteknappen flyttes til en EGEN rad under, høyrejustert med
    // `ml-auto` — de er et sammendrag av raden over, ikke et femte felt som
    // skal konkurrere med de fire om samme grid.
    //
    // Merkelappen ligger over feltet (`.field-label`, SAMME mønster som
    // b/h/cover-raden lenger opp i skjemaet), ikke inni samme flex-linje som
    // input-en: «legs» og «f_ywk» er lengre tekst enn «Ø» og «c/c», og delte
    // de linja med input-en ville de fire boksene likevel blitt ULIKE store
    // — bare grid-CELLA var lik, ikke input-en inni den.
    // FLERE RADER (v6 §1.2/§5): hver rad har en TYPE — ytre bøyle (langs
    // omkretsen), indre lukket bøyle eller enkeltbinder — i en egen nedtrekksliste
    // over de fire tallfeltene. Med én rad er typen alltid «Outer», og lista står
    // likevel: den er det første stedet en bruker ser at det går an å ha flere.
    host.innerHTML = list.map((st, i) => {
      const kind = stirrupKind(st, i);
      const legsTitle = kind === 'link'
        ? 'Number of single legs (links / S-hooks) crossing the shear plane.'
        : kind === 'inner'
          ? 'Legs of the closed inner stirrups — 2 per stirrup (4 = two inner stirrups).'
          : 'Number of legs crossing the shear plane — all of them count in A_sw (EC2 6.2.3).';
      return `<div class="px-3 py-2 text-[13px]" data-stirrup-row="${esc(st.id)}">
      <div class="flex items-start gap-2">
        <span class="w-6 pt-4 text-slate-500 text-[11px] shrink-0">${esc(st.id)}</span>
        <div class="grid grid-cols-4 gap-2 flex-1 min-w-0">
          <label class="min-w-0 col-span-4">
            <span class="field-label">Type</span>
            <select data-skind="${esc(st.id)}" class="w-full" aria-label="Stirrup type">
              ${STIRRUP_KINDS.map((k) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${STIRRUP_KIND_OPTION[k]}</option>`).join('')}
            </select>
          </label>
          <label class="min-w-0">
            <span class="field-label">Ø</span>
            <span class="relative flex items-center">
              <input type="text" inputmode="text" class="!w-full min-w-0 !pr-5" data-sf="dia" data-s="${esc(st.id)}" value="${fmtInput(st.dia, 1)}" aria-label="Stirrup diameter [mm]">
              <button type="button" class="hint absolute right-0.5 top-1/2 -translate-y-1/2" data-hint="stirrup-dia" aria-expanded="false"
                      aria-label="About the stirrup diameter">?</button>
            </span>
          </label>
          <label class="min-w-0">
            <span class="field-label">c/c</span>
            <input type="text" inputmode="text" class="!w-full min-w-0" data-sf="spacing" data-s="${esc(st.id)}" value="${fmtInput(st.spacing, 1)}" aria-label="Stirrup spacing s [mm]">
          </label>
          <label class="min-w-0" title="${legsTitle}">
            <span class="field-label">legs</span>
            <input type="text" inputmode="numeric" class="!w-full min-w-0" data-sf="legs" data-s="${esc(st.id)}" data-kind="${kind}" value="${fmtInput(st.legs, 0)}" aria-label="Number of legs">
          </label>
          <label class="min-w-0">
            <span class="field-label">f<sub>ywk</sub></span>
            <input type="text" inputmode="text" class="!w-full min-w-0" data-sf="fywk" data-s="${esc(st.id)}" value="${fmtInput(st.fywk, 0)}" aria-label="f_ywk [MPa]">
          </label>
        </div>
      </div>
      <div class="flex items-center gap-2 mt-1 pl-8">
        ${STIRRUP_LEGS_HELP[kind] ? `<span class="text-[11px] text-slate-400" data-legs-help="${esc(st.id)}">${STIRRUP_LEGS_HELP[kind]}</span>` : ''}
        <span class="text-[11px] text-slate-500 num hidden md:inline" data-asw="${esc(st.id)}">${aswText(st)}</span>
        <button type="button" class="ml-auto px-2 py-1 rounded hover:bg-rose-900/50 text-slate-400 hover:text-rose-300"
                data-remove-stirrup="${esc(st.id)}" title="Remove stirrup row">✕</button>
      </div>
    </div>`;
    }).join('');

    bindStirrupRows(host);
  }

  function bindStirrupRows(host) {
    // Typen er en STRUKTURELL endring (figuren, overdekningen og minsteantallet bein
    // følger den), så raden tegnes om — `stirrupEditInFlight` gjelder tallfeltene.
    host.querySelectorAll('select[data-skind]').forEach((el) => {
      el.onchange = () => {
        const id = el.dataset.skind;
        const st = (store.getState().shear?.stirrups || []).find((x) => x.id === id);
        // Antallet bein følger typen etter ÉN regel (`legsForKind`, sluttrunden): før ble
        // 4 bein stående som «4 bindere», og 3 bein som en lukket indre bøyle med odde
        // antall bein — en rad `validate()` straks avviste.
        const patch = { kind: el.value, legs: legsForKind(el.value, st?.legs) };
        store.updateStirrup(id, patch);
        invalidate(); render();
      };
    });
    host.querySelectorAll('[data-remove-stirrup]').forEach((el) => {
      el.onclick = () => { store.removeStirrup(el.dataset.removeStirrup); invalidate(); render(); };
    });
    host.querySelectorAll('input[data-sf]').forEach((el) => {
      const field = el.dataset.sf;
      // `legs` er et ANTALL (heltall, minst 2 — en bøyle har to ben). `dia` og
      // `spacing` avvises under 1 mm: `aswPerSpacing` deler på `spacing`, og
      // en null der ville gitt et uendelig A_sw/s som ingen validering fanger.
      // `fywk` har ingen øvre grense her. Radene kan ha ULIK f_ywk (v6 §3.2):
      // motoren regner hver rad med sin egen f_ywd.
      // En binder (`link`) kan ha ETT bein; lukkede bøyler minst to (v6 §1.2).
      // At en indre bøyle skal ha et PARTALL, sier valideringen — feltet godtar
      // tallet, så brukeren ser meldingen i stedet for at tastetrykket forsvinner.
      const rules = field === 'legs'
        ? { min: el.dataset.kind === 'link' ? 1 : 2, integer: true }
        : { min: 1 };
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        store.updateStirrup(el.dataset.s, { [field]: value });
        // Feltet normaliseres PÅ STEDET, og raden bygges IKKE om — se
        // `stirrupEditInFlight`. Resten av sida (tegning, validering,
        // bunnlinje) skal derimot oppdateres, derfor et fullt `render()`.
        // `fmtInput`, som når raden bygges: `fmtNumber(…, 1)` ga «10.0» etter
        // redigering og «10» etter neste omtegning — samme tall, to utseender.
        el.value = fmtInput(value, field === 'legs' ? 0 : 1);
        stirrupEditInFlight = true;
        invalidate();
        render();
        stirrupEditInFlight = false;
        // Raden bygges ikke om (se over), så A_sw/s i raden må oppdateres her —
        // ellers sto den på verdien fra før redigeringen.
        const row = (store.getState().shear?.stirrups || []).find((x) => x.id === el.dataset.s);
        const asw = host.querySelector(`[data-asw="${CSS.escape(el.dataset.s)}"]`);
        if (row && asw) asw.innerHTML = aswText(row);
      }, rules);
    });
  }

  function setupShear() {
    const add = $('#add-stirrup');
    if (!add) return;
    add.onclick = () => {
      // FLERE RADER (v6 §1.2). Sperra som stoppet rad nr. 2 er borte: motoren summerer
      // radene med egen f_ywd, figuren tegner dem alle (`stirrupLegPositions`), og
      // overdekningen leser de lukkede radene (`stirrupCoverDia`).
      //
      // Første rad er den ytre bøylen. En rad som legges TIL er en indre bøyle med
      // 2 bein, med SAMME Ø, c/c og f_ywk som den ytre — det vanlige i en bred bjelke,
      // og det som gir en rad som teller i V_Rd,s fra første stund (samme c/c som en
      // rad som holder s_l,max). Storen setter `kind: 'inner'` selv.
      const list = store.getState().shear?.stirrups || [];
      if (!list.length) {
        store.addStirrup();
      } else {
        const outerAt = list.findIndex((st, i) => stirrupKind(st, i) === 'outer');
        const ref = list[outerAt >= 0 ? outerAt : 0];
        // f_ywk kopieres bare når den er innenfor 400–600 MPa (sluttrunden): en ny rad
        // skal ikke arve en feil. Ellers velger `createStirrup` (stålets f_yk eller 500).
        const f = Number(ref.fywk);
        const fywk = f >= 400 && f <= 600 ? { fywk: f } : {};
        store.addStirrup({ dia: ref.dia, spacing: ref.spacing, ...fywk, legs: 2 });
      }
      invalidate();
      render();
    };
  }

  /* ---------------------------------------------------------------- *
   * Korthåndslinja
   * ---------------------------------------------------------------- */

  function addFromShorthand() {
    const field = $('#sh-input');
    if (!field) return;
    const state = store.getState();
    const parsed = parseShorthand(field.value, state);
    const plan = planShorthand(parsed, state);
    // Det forhåndsvisningen viser i rødt, legges ikke inn: «Add» og forhåndsvisningen
    // er samme plan (`planShorthand` → `applyShorthand`), så de kan ikke være uenige.
    if (!plan || plan.errors.length) {
      field.classList.add('!border-rose-500');
      setTimeout(() => field.classList.remove('!border-rose-500'), 800);
      const prev = $('#sh-preview');
      if (prev && plan) prev.innerHTML = shorthandPreview(parsed, state);
      return;
    }
    applyShorthand(store, plan.parsed);
    shHistory.push(field.value);
    field.value = '';
    const prev = $('#sh-preview');
    if (prev) prev.innerHTML = '';
    invalidate();
    render();
    field.focus();
  }

  /**
   * MARKER TEKSTEN I RADFELTENE OGSÅ.
   *
   * `bindNumericInput` gjør det for de faste feltene i skjemaet, men radene —
   * armering, bøyler, lastkombinasjoner — bygges med `innerHTML` ved hver
   * opptegning, og en lytter hengt på selve feltet ville dødd ved neste
   * omtegning. Derfor ÉN delegert lytter på `document`, som overlever alt
   * under seg. Samme grep som `hints.js` bruker, og av samme grunn.
   *
   * `focusin` og ikke `focus`: bare `focusin` bobler, og en delegert lytter
   * trenger nettopp det.
   */
  /**
   * Velgeren for hva seksjon 6 viser.
   *
   * DELEGERT PÅ `document`, som radfeltene og hintene: `#res-body` bygges med
   * `innerHTML` ved hver opptegning, så en lytter hengt på selve knappen ville
   * dødd i det den ble trykket.
   *
   * `render()` ALENE, uten `invalidate()`. Dette er det eneste stedet i modulen
   * der en knapp endrer tilstanden UTEN å kaste resultatet, og det er med vilje:
   * hvert toppnivåfelt finnes allerede per rad i svaret vi har, så å bytte
   * visning er et oppslag. `invalidate()` er forbeholdt endringer i det
   * resultatet ble REGNET for.
   */
  function setupResultView() {
    document.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-result-view]');
      if (!btn) return;
      store.setResultView(btn.dataset.resultView);
      render();
    });
  }

  function setupRowFieldSelect() {
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!el || el.tagName !== 'INPUT') return;
      if (!(el.dataset?.sf || el.dataset?.f || el.dataset?.cf)) return;
      if (el.type !== 'text') return;
      requestAnimationFrame(() => {
        if (document.activeElement !== el) return;
        try {
          el.select();
        } catch {
          // Se `selectOnFocus` i numeric-input.js: fokuset er satt uansett.
        }
      });
    });
  }

  function setupShorthand() {
    // «? all shorthand» i hintlinja ER en knapp (sluttrunden): før var den bare tekst,
    // og et klikk gjorde ingenting. Delegert på `document`, fordi hintlinja bygges med
    // `innerHTML` ved hver opptegning.
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('[data-sh-help]')) return;
      $('#help')?.classList.remove('hidden');
      $('#help-shorthand')?.scrollIntoView?.({ block: 'nearest' });
    });
    const field = $('#sh-input');
    if (!field) return;
    field.addEventListener('input', () => {
      const prev = $('#sh-preview');
      if (!prev) return;
      // `?` i feltet åpner hjelpen: hurtigtasten er av mens man skriver i et felt,
      // og det er nettopp her man trenger grammatikken.
      if (field.value.trim() === '?') {
        field.value = '';
        $('#help')?.classList.remove('hidden');
      }
      if (!field.value.trim()) { prev.innerHTML = ''; field.classList.remove('!border-rose-500'); return; }
      // `shorthandPreview` på modulnivå: ren, og testbar uten DOM (v6 §5).
      prev.innerHTML = shorthandPreview(parseShorthand(field.value, store.getState()), store.getState());
      // Rød kant så lenge linja ikke kan legges inn — samme dom som «Add».
      field.classList.toggle('!border-rose-500', /text-rose-400/.test(prev.innerHTML));
    });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addFromShorthand(); }
      if (e.key === 'ArrowUp' && !field.value && shHistory.length) {
        field.value = shHistory[shHistory.length - 1];
        field.dispatchEvent(new Event('input'));
      }
      if (e.key === 'Escape') field.blur();
    });
    const add = $('#sh-add');
    if (add) add.onclick = addFromShorthand;

    const plain = $('#add-layer');
    if (plain) {
      plain.onclick = () => {
        const layer = store.addLayer();
        // Nytt tomt lag åpnes i editoren: da ser en ny bruker med én gang at
        // alt kan skrives inn i felter, uten å kjenne korthånden. `dc_auto`
        // er allerede `true` fra `store.addLayer`.
        editing = layer.id;
        invalidate();
        render();
      };
    }
    const dup = $('#dup-last');
    if (dup) dup.onclick = duplicateLast;
  }

  function duplicateLast() {
    const layers = store.getState().layers;
    if (!layers.length) return;
    const last = layers[layers.length - 1];
    store.duplicateLayer(last.id);
    invalidate();
    render();
  }

  /* ---------------------------------------------------------------- *
   * Lastkombinasjoner (endringsrunde 2 §4)
   * ---------------------------------------------------------------- */

  /**
   * Tabellen over `state.combos`. Hver rad er navn, N_Ed, signert M_Ed og V_Ed
   * (endringsrunde 4 §1/§3 — INGEN egen retningskontroll lenger, fortegnet på
   * M_Ed ER retningen), pluss en knapp som velger `activeCombo` (den
   * moment–krumning regner på, §4.3) og en fjernknapp som er deaktivert på den
   * siste raden — `store` nekter uansett å fjerne den, men en deaktivert knapp
   * er en klarere beskjed enn et klikk som ikke gjør noe.
   */
  /**
   * Settes mens en feltredigering i kombinasjonstabellen behandles.
   *
   * HVORFOR: `render()` bygde tabellen på nytt med `innerHTML` ved hver `blur`.
   * Trykker man TAB, fyrer `blur` FØRST, DOM-en erstattes, og elementet
   * nettleseren var i ferd med å flytte fokus til finnes ikke lenger — fokus
   * falt ut av tabellen. Radene er allerede korrekte når brukeren selv har
   * skrevet i dem, så omtegningen har ingenting å rette.
   *
   * Strukturelle endringer — legge til, fjerne, bytte aktiv rad eller retning —
   * setter IKKE flagget, for der er omtegningen hele poenget.
   */
  let comboEditInFlight = false;

  /**
   * Tolkningen av ETT `M_Ed`-tall — opplysningsplikten fra plan §1.7.
   *
   * `structuralcodes` sin konvensjon er MOTSATT norsk praksis: sagging er
   * NEGATIV. En setning som bare gjentar tallet hjelper ikke — den må si hvilken
   * kant som er i trykk, for det er DET en norsk ingeniør ellers ville gjettet feil på.
   * Bruker `thetaFor`/`directionFromTheta`/`compressionEdgeLabel`, SAMME regel
   * motoren og `activeComboTheta` bruker, ikke en egen kopi av `<= 0`-testen.
   *
   * @param {number} mEd
   * @returns {string} tom streng når `mEd` ikke er et tall (feltet er under redigering)
   */
  function momentInterpretation(mEd) {
    const v = Number(mEd);
    if (!Number.isFinite(v)) return '';
    const theta = thetaFor(v);
    const dir = directionFromTheta(theta) || (v <= 0 ? 'sagging' : 'hogging');
    return `${fmtNumber(v, 1)} kNm → ${dir}, compression at the ${compressionEdgeLabel(theta)}`;
  }

  /** Interpretasjonslinja for kombinasjon `id`, eller `null` om den ikke er tegnet. */
  function interpEl(host, id) {
    return Array.from(host.querySelectorAll('[data-m-interp]')).find((n) => n.dataset.mInterp === id) || null;
  }

  function renderCombos() {
    const host = $('#combos');
    if (!host) return;
    if (comboEditInFlight) return;
    const s = store.getState();
    host.innerHTML = s.combos.map((combo) => {
      const active = combo.id === s.activeCombo;
      // `opacity-60` ER BORTE. Den skulle si «ikke med i bruddgrensen», men
      // 60 % dekkevne betyr noe annet i nøyaktig denne fila: de tre andre
      // stedene den brukes er et LÅST `d_c`-felt, en knapp som ikke gjelder
      // for plate, og «Beregn» mens den kjører — alle sammen DEAKTIVERT.
      // En SLS-rad er det motsatte av deaktivert: den er den eneste raden som
      // gir σ_c, σ_s og w_k. Målt på en tilnærmet permanent rad med
      // M_Ed = −110 kNm: w_k 0,288 mot w_max 0,30 mm, η 0,96 — det er ikke en
      // rad man skal måtte myse for å lese.
      //
      // Kanten til venstre sier det samme uten å svekke noe: teal er IKKE
      // brukt til status noe annet sted i modulen (grønn/gul/rød eies av
      // `utilisationStatus()`), så den kan bety «annen grensetilstand» uten å
      // bli forvekslet med «nesten for høy».
      //
      // `!border-l-*` med utropstegn, og det er MÅLT: verten `#combos` har
      // `divide-slate-700/70`, og den regelen treffer som
      // `.divide-slate-700\/70 > :not([hidden]) ~ :not([hidden])` — to klasser
      // og to pseudoklasser mot vår ene. Uten `!` ble kanten `rgba(51,65,85,.7)`,
      // altså skillelinjas egen grå, og merket fantes ikke i det hele tatt.
      const isUls = combo.type === 'uls';
      return `<div class="px-3 py-2 text-[13px] border-l-2 ${isUls ? '!border-l-transparent' : '!border-l-teal-400'} ${active ? 'bg-sky-950/30' : ''}">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="chip !py-0.5 !px-2 !text-[11px] shrink-0" data-active-combo="${esc(combo.id)}"
                  data-on="${String(active)}" title="${active ? 'Active — used for moment–curvature' : 'Set active for moment–curvature'}">
            ${active ? '● ' + esc(combo.id) : esc(combo.id)}
          </button>
          <select class="!w-32 !text-[11px]" data-cf="type" data-c="${esc(combo.id)}" aria-label="Combination type" title="Only ULS rows are checked for resistance. Serviceability rows are evaluated in the serviceability section of the result.">
            <option value="uls" ${combo.type === 'uls' ? 'selected' : ''}>ULS</option>
            <option value="characteristic" ${combo.type === 'characteristic' ? 'selected' : ''}>Characteristic</option>
            <option value="quasi_permanent" ${combo.type === 'quasi_permanent' ? 'selected' : ''}>Quasi-permanent</option>
          </select>
          <input type="text" class="!w-28" data-cf="name" data-c="${esc(combo.id)}" value="${esc(combo.name)}" placeholder="name" aria-label="Combination name">
          <label class="flex items-center gap-1 text-[11px] text-slate-500"
                 title="Axial force [kN] — compression is negative.">N<sub>Ed</sub>
            <input type="text" inputmode="text" class="!w-24" data-cf="N_Ed" data-c="${esc(combo.id)}" value="${fmtNumber(combo.N_Ed, 2)}" aria-label="N_Ed [kN], compression negative"></label>
          <label class="flex items-center gap-1 text-[11px] text-slate-500" title="Sign convention follows fib structuralcodes: sagging (compression at the top face) is negative.">M<sub>Ed</sub> [kNm] — sagging negative
            <input type="text" inputmode="text" class="!w-24" data-cf="M_Ed" data-c="${esc(combo.id)}" value="${fmtNumber(combo.M_Ed, 2)}" aria-label="M_Ed [kNm], sagging negative"></label>
          <label class="flex items-center gap-1 text-[11px] text-slate-500"
                 title="Shear force [kN] — a magnitude; its sign does not affect the shear capacity.">V<sub>Ed</sub>
            <input type="text" inputmode="text" class="!w-24" data-cf="V_Ed" data-c="${esc(combo.id)}" value="${fmtNumber(combo.V_Ed, 2)}" aria-label="V_Ed [kN], magnitude — the sign does not matter"></label>
          <button type="button" class="ml-auto px-2 py-1 rounded hover:bg-rose-900/50 text-slate-400 hover:text-rose-300 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                  data-remove-combo="${esc(combo.id)}" ${s.combos.length <= 1 ? 'disabled' : ''}
                  title="${s.combos.length <= 1 ? 'The last combination cannot be removed' : 'Remove combination'}">✕</button>
        </div>
        <div class="mt-1 text-[11px] text-slate-500 num" data-m-interp="${esc(combo.id)}">${esc(momentInterpretation(combo.M_Ed))}</div>
        ${isUls ? '' : `<div class="mt-0.5 text-[11px] text-teal-300/90" data-combo-sls-note="${esc(combo.id)}">Serviceability row — gives σ<sub>c</sub>, σ<sub>s</sub> and w<sub>k</sub> in section 6. Not checked for resistance.</div>`}
      </div>`;
    }).join('');
    bindComboRows(host);
  }

  function bindComboRows(host) {
    // STEG 2, H3: `<select>`-en for kombinasjonstype. UTEN `comboEditInFlight`
    // — det flagget finnes for å hindre at `innerHTML`-omtegningen spiser
    // TAB-en fra et TEKSTFELT (planens felle 11); en `<select>` mister ikke
    // fokus på samme måte, og med flagget på ville raden ikke blitt tegnet om
    // — altså ingen nedtoning, og `enforceActiveCombo` sin flytting av aktiv
    // rad ville ikke vist seg.
    host.querySelectorAll('select[data-cf="type"]').forEach((el) => {
      el.onchange = () => {
        store.updateCombo(el.dataset.c, { type: el.value });
        invalidate();
        render();
      };
    });
    host.querySelectorAll('[data-active-combo]').forEach((el) => {
      el.onclick = () => {
        store.setActiveCombo(el.dataset.activeCombo);
        // Moment–krumning regner BARE den aktive kombinasjonen (§4.3): bytter
        // den, gjaldt et liggende resultat en annen last enn den brukeren nå
        // ser på.
        invalidate();
        render();
      };
    });
    host.querySelectorAll('[data-remove-combo]').forEach((el) => {
      el.onclick = () => {
        if (el.disabled) return;
        store.removeCombo(el.dataset.removeCombo);
        invalidate();
        render();
      };
    });
    host.querySelectorAll('input[data-cf="name"]').forEach((el) => {
      el.addEventListener('input', () => {
        store.updateCombo(el.dataset.c, { name: el.value });
        comboEditInFlight = true;
        invalidate();
        render();
        comboEditInFlight = false;
      });
      // Ingen omtegning ved `blur`. Feltet viser allerede det brukeren skrev, og
      // en omtegning her ville spist TAB-en som utløste den.
    });
    host.querySelectorAll('input[data-cf="N_Ed"]').forEach((el) => {
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        store.updateCombo(el.dataset.c, { N_Ed: value });
        // Feltet normaliseres PÅ STEDET. Å bygge om raden her ville tatt TAB-en.
        el.value = fmtNumber(value, 2);
        comboEditInFlight = true;
        invalidate();
        render();
        comboEditInFlight = false;
      });
    });
    host.querySelectorAll('input[data-cf="M_Ed"]').forEach((el) => {
      // Levende tolkningslinje (plan §1.7): oppdateres ved HVERT tastetrykk, ikke
      // bare ved commit (`bindNumericInput` skriver først til tilstanden ved
      // blur/Enter) — poenget er at brukeren ser hvilken kant som kommer i trykk
      // FØR hen forlater feltet, ikke etterpå.
      el.addEventListener('input', () => {
        const target = interpEl(host, el.dataset.c);
        if (!target) return;
        const v = evaluate(el.value);
        target.textContent = v === null ? '' : momentInterpretation(v);
      });
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        // M_Ed er SIGNERT (endringsrunde 4 §1.2/§1.4): sagging er NEGATIV,
        // structuralcodes sin egen konvensjon. INGEN `Math.abs` og INGEN
        // `{min: 0}` her lenger — den kombinasjonen ville stille avvist ethvert
        // feltmoment (negativt tall), og hele den signerte momentfunksjonen
        // ville vært dødfødt uten en eneste feilmelding.
        store.updateCombo(el.dataset.c, { M_Ed: value });
        el.value = fmtNumber(value, 2);
        comboEditInFlight = true;
        invalidate();
        render();
        comboEditInFlight = false;
      });
    });
    host.querySelectorAll('input[data-cf="V_Ed"]').forEach((el) => {
      bindNumericInput(el, (value) => {
        if (value === null) { render(); return; }
        // V_Ed er en STØRRELSE (§4.1c): `payload.js` tar `Math.abs` uansett
        // fortegn, så feltet legger IKKE `min: 0` på — det ville gitt nøyaktig
        // den samme stille avvisningen som M_Ed-bugen dette runden retter.
        store.updateCombo(el.dataset.c, { V_Ed: value });
        el.value = fmtNumber(value, 2);
        comboEditInFlight = true;
        invalidate();
        render();
        comboEditInFlight = false;
      });
    });
  }

  function setupCombos() {
    const add = $('#add-combo');
    if (add) {
      add.onclick = () => {
        const combo = store.addCombo();
        // Den nye raden blir aktiv med det samme: brukeren la den til for å
        // gjøre noe med den, ikke for å se den ligge urørt bak den forrige.
        store.setActiveCombo(combo.id);
        invalidate();
        render();
      };
    }
  }

  /* ---------------------------------------------------------------- *
   * Lagre / laste (bestillingens punkt 6, endringsrunde 2 §5)
   * ---------------------------------------------------------------- */

  /** `<doc.title>.csc.json`, rensket til trygge tegn; `section` uten tittel. */
  function docFileName(state) {
    const raw = (state.doc && state.doc.title) || 'section';
    const safe = String(raw).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
    return `${safe}.csc.json`;
  }

  function saveJson() {
    const state = store.getState();
    const doc = toDocument(state);
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docFileName(state);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /** Notene fra `fromDocument` vises som andre advarsler (§5.2) — samme
   *  `describeWarning`/`CODE_MESSAGES`-vei som resultatets `warnings`.
   *
   *  ÉN LISTE FOR BÅDE FIL OG LENKE (oppgave C). En delbar lenke er et dokument
   *  som kom en annen vei, ikke en egen visningsvei — `link_format_unsupported`
   *  og `document_schema_newer` havner derfor her, ved siden av
   *  `document_field_ignored`, og ingen ny boks ble funnet opp for dem. */
  function renderDocNotes(notes) {
    const host = $('#doc-load-notes');
    if (!host) return;
    if (!notes || !notes.length) { host.innerHTML = ''; return; }
    // Boksen er LUKKET ved sidelast, og en lenke som ikke lot seg lese blir
    // lastet FØR brukeren har åpnet noe som helst. Uten dette ville den
    // eneste forklaringen på et tomt skjema ligget gjemt bak en `<summary>`.
    // Bare `error`/`warning` åpner den: `info`-notene («et felt ble fylt fra
    // standarden») er en fotnote, ikke noe som skal slå opp en boks.
    if (notes.some((n) => n.severity === 'error' || n.severity === 'warning')) {
      const box = host.closest('details');
      if (box) box.open = true;
      host.scrollIntoView({ block: 'center' });
    }
    const described = describeWarnings(notes.map((n) => ({
      code: n.code,
      severity: n.severity,
      detail: n.field ? `field: ${n.field}` : '',
    })));
    host.innerHTML = described.map((w) => `<div class="flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${
      w.severity === 'error' ? 'border-rose-600/50 bg-rose-950/30 text-rose-200' : 'border-sky-600/50 bg-sky-950/20 text-sky-200'
    }"><span>${w.severity === 'error' ? '✕' : 'ℹ'}</span><span><b>${esc(w.severityLabel)}:</b> ${esc(w.message)}${
      w.hasDetail ? ` <span class="opacity-70">(${esc(w.detail)})</span>` : ''}</span></div>`).join('');
  }

  /**
   * ÉN VEI INN I STATEN FOR ET DOKUMENT, uansett om det kom fra en fil eller
   * fra en delt lenke.
   *
   * Dette var før kroppen av `loadJsonFile`. Den er løftet ut fordi
   * lenkelastingen i `main.js` skal gå NØYAKTIG samme vei — `replaceState`,
   * notene, den nullstilte `steelGradeCustom` og `revealNonDefaults()` FØR
   * `render()`. En andre, nesten-lik kopi av de fem linjene ville sakket etter
   * første gang noen la til et sjette trinn her.
   *
   * @param {{state: object|null, notes: Array<object>}} doc svaret fra
   *        `fromDocument` eller `fromLink` — begge har samme form, og begge
   *        kaster aldri
   */
  function applyDocument({ state, notes }) {
    if (state) {
      store.replaceState(state);
      // ALDRI et gammelt svar ved siden av et nytt snitt (sluttrunden): `replaceState`
      // nuller resultatet, men en kjøring som var i gang da fila/eksemplet kom, kan
      // lande etterpå — `main.js` forkaster den. `invalidate()` her i tillegg, så
      // stien har ett sted som sier det.
      invalidate();
      conversionNote = '';
      confirmWideBeam = false;
      editing = null;
    }
    renderDocNotes(notes);
    // §2.6: en innlastet fil med θ = 30° skal ikke skjule nettopp det som gjør
    // den fila spesiell. Kalles FØR `render()`, så den første opptegningen
    // allerede har boksene i riktig stilling — ellers ville de blinket opp
    // etterpå. Den låste `k`/`ε_uk`-tilstanden nullstilles samtidig: en fil
    // bærer tall, ikke en beslutning om å redigere dem.
    steelGradeCustom = false;
    if (state) revealNonDefaults();
    render();
  }

  async function loadJsonFile(file) {
    if (!file) return;
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      // `fromDocument` kaster aldri, men en fil som ikke engang er gyldig
      // JSON kommer ikke dit — samme kode, samme visning.
      renderDocNotes([{ code: 'document_not_recognised', severity: 'error' }]);
      return;
    }
    applyDocument(fromDocument(parsed));
  }

  async function loadExample(file) {
    const msg = $('#doc-examples-msg');
    if (msg) msg.textContent = '';
    // Egen melding for at fila ikke kunne HENTES: «document not recognised» sa at
    // fila var feil, når det var nettet (eller en 404) som sviktet.
    const fail = (why) => { if (msg) msg.textContent = `Could not load the example “${file}”: ${why}. Nothing was changed.`; };
    let res;
    try {
      res = await fetch(exampleUrl(file));
    } catch {
      fail('no connection to the server');
      return;
    }
    if (!res.ok) {
      fail(res.status === 404 ? 'file not found (404)' : `server answered ${res.status}`);
      return;
    }
    let parsed;
    try {
      parsed = await res.json();
    } catch {
      renderDocNotes([{ code: 'document_not_recognised', severity: 'error', field: file }]);
      return;
    }
    applyDocument(fromDocument(parsed));
  }

  function setupDocIO() {
    const save = $('#doc-save-json');
    if (save) save.onclick = saveJson;
    const examples = $('#doc-examples');
    if (examples) {
      examples.insertAdjacentHTML('beforeend', EXAMPLE_FILES
        .map((e) => `<option value="${esc(e.file)}">${esc(e.title)}</option>`).join(''));
      examples.addEventListener('change', () => {
        const file = examples.value;
        // Tilbake til «Examples…» med en gang: lista er en handling, ikke en tilstand —
        // står den på et eksempel etter at brukeren har endret alt, lyver den.
        examples.value = '';
        if (file) loadExample(file);
      });
    }
    const load = $('#doc-load-json');
    const input = $('#doc-load-input');
    if (load && input) {
      load.onclick = () => input.click();
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        loadJsonFile(file).finally(() => { input.value = ''; });
      });
    }
  }

  /* ---------------------------------------------------------------- *
   * Delbar lenke (oppgave C)
   * ---------------------------------------------------------------- */

  /**
   * ADRESSEFELTET SKAL ALDRI BESKRIVE NOE ANNET ENN SKJERMEN — og det skrives
   * likevel BARE på to tidspunkt: når brukeren trykker «Share», og ÉN gang
   * etter det, for å rydde.
   *
   * HVORFOR IKKE ÉN `replaceState` PER TASTETRYKK, som ville holdt adressa
   * alltid oppdatert: Safari struper `history.replaceState` til ~100 kall per
   * 30 sekunder og kaster `SecurityError` over det. Ett kall per tegn i et
   * `M_Ed`-felt passerer den grensa etter en halv brukerøkt — altså hos
   * brukeren, aldri i en test, og med et unntak fra en funksjon som bare
   * pusset på adressefeltet.
   *
   * KONSEKVENSEN ER AKSEPTERT: man kan ikke bokmerke gjeldende tilstand fra
   * adressefeltet. Man må trykke «Share». Til gjengjeld lyver adressefeltet
   * aldri.
   */
  let disarmHashClear = null;

  /**
   * Armerer ÉN opprydding: ved FØRSTE tilstandsendring etter dette fjernes
   * hashen, og lytteren melder seg AV.
   *
   * AVMELDINGEN ER EKSPLISITT, ikke en `if (alreadyCleared) return` inni
   * lytteren. En slik vakt ville latt lytteren bli liggende og kjøre ved hver
   * eneste endring resten av økta, og da hadde struping-regelen over vært et
   * spørsmål om når, ikke om.
   */
  function armHashClear() {
    // Armeres på nytt ved hvert «Share». Den forrige meldes AV først, slik at
    // det aldri finnes to lyttere som vil rydde samme hash.
    if (disarmHashClear) disarmHashClear();
    const off = store.subscribe(() => {
      off();
      disarmHashClear = null;
      // Ingen hash igjen: `pathname + search` er adressa uten fragmentet, og
      // `replaceState` bytter den uten en navigering (og uten en ny oppføring
      // i historikken, som ville gjort «tilbake» til en meningsløs knapp).
      history.replaceState(null, '', window.location.pathname + window.location.search);
    });
    disarmHashClear = off;
  }

  /** `#share-row`: reserveveien når utklippstavla ikke finnes, og klartekst
   *  når nettleseren er for gammel for `CompressionStream`. */
  function showShareRow(message, url) {
    const row = $('#share-row');
    const status = $('#share-status');
    const field = $('#share-url');
    if (!row || !status || !field) return;
    row.hidden = false;
    status.textContent = message;
    field.hidden = !url;
    field.value = url || '';
    // Boksen ÅPNES ALLTID når det står noe her. Raden bor inne i en lukket
    // `<details>`, og en beskjed om at knappen ikke virket er verdiløs hvis den
    // legger seg bak en `<summary>` brukeren aldri klikker.
    const box = row.closest('details');
    if (box) box.open = true;
    row.scrollIntoView({ block: 'center' });
    if (url) {
      field.focus();
      field.select();
    }
  }

  function hideShareRow() {
    const row = $('#share-row');
    if (row) { row.hidden = true; }
    const field = $('#share-url');
    if (field) { field.hidden = true; field.value = ''; }
  }

  /**
   * Kortvarig kvittering PÅ knappen.
   *
   * IKONET BYTTES, IKKE BARE TEKSTEN: ordet «Share» er skjult under 640 px
   * (målt — med det synlig ble topplinja 20 px for bred ved 390 px), og en
   * «Copied» ingen ser er ingen kvittering. Haken står i alle bredder.
   *
   * Teksten skrives i `#btn-share-label`, ALDRI i `btn.textContent`: det siste
   * ville slettet begge ikonene ut av knappen for godt.
   *
   * Én timer, som nullstilles: to raske trykk skal ikke gi en knapp som blir
   * stående på «Copied».
   */
  let shareFlashTimer = null;
  function flashShareButton(text, ok) {
    const label = $('#btn-share-label');
    const link = $('#share-icon-link');
    const check = $('#share-icon-ok');
    if (!label) return;
    if (shareFlashTimer) clearTimeout(shareFlashTimer);
    label.textContent = text;
    // `classList`, ikke `hidden`-attributtet — se kommentaren i `index.html`.
    if (link) link.classList.toggle('hidden', Boolean(ok));
    if (check) check.classList.toggle('hidden', !ok);
    shareFlashTimer = setTimeout(() => {
      label.textContent = 'Share';
      if (link) link.classList.remove('hidden');
      if (check) check.classList.add('hidden');
      shareFlashTimer = null;
    }, 1800);
  }

  async function shareCurrentState() {
    const fragment = await toLink(store.getState());
    if (!fragment) {
      // `toLink` gir `null` bare når `CompressionStream` mangler (under Safari
      // 16.4 / Chrome 103 / Firefox 113). Det sies i KLARTEKST; en stille
      // ukomprimert reservelenke ville vært lesbar i NØYAKTIG denne
      // nettleseren og ingen andre — se hodet i `share-link.js`.
      flashShareButton('Not supported');
      showShareRow(
        'This browser is too old to build a share link — it lacks CompressionStream '
        + '(added in Chrome 103, Firefox 113 and Safari 16.4). Use "Save JSON" instead, '
        + 'or open the page in a newer browser.',
        ''
      );
      return;
    }
    const url = `${window.location.origin}${window.location.pathname}`
      + `${window.location.search}#${fragment}`;
    history.replaceState(null, '', `#${fragment}`);
    armHashClear();
    try {
      await navigator.clipboard.writeText(url);
      hideShareRow();
      flashShareButton('Copied', true);
    } catch {
      // `navigator.clipboard` finnes ikke uten https, og løftet avvises når
      // fanen ikke er i fokus. Uten denne grenen ville brukeren trykt en knapp
      // og fått ingenting — lenka er bygget, den må bare hentes for hånd.
      flashShareButton('Copy it');
      showShareRow('Could not reach the clipboard. The link is selected below — copy it with Ctrl+C.', url);
    }
  }

  function setupShare() {
    const btn = $('#btn-share');
    if (btn) btn.onclick = () => { shareCurrentState(); };
  }

  /* ---------------------------------------------------------------- *
   * Motorstatus (plan §3.9)
   * ---------------------------------------------------------------- */

  /**
   * Motorstatusen står nå TRE steder, og hvert av dem svarer på sitt spørsmål:
   * `#engine-pill` i toppen (hvilken tilstand), `#bar-engine` i bunnlinja (hvor
   * langt, med punkttelleren), og `#engine-banner` øverst i resultatseksjonen —
   * KUN ved havari.
   *
   * FRAMDRIFTSLINJA ER BORTE med seksjon 6. Den fortalte i prosent det pilla og
   * bunnlinja sier i ord, og en fjerde visning av samme tall er en fjerde ting
   * som kan bli hengende etter. FEIL-TILSTANDEN er derimot flyttet, ikke
   * slettet: «Retry» var den ENESTE veien tilbake fra en havarert oppvarming,
   * og den bodde bare i `#engine-card`.
   */
  function renderEngine() {
    const st = client.getStatus();
    const pill = $('#engine-pill');
    const banner = $('#engine-banner');
    const barEng = $('#bar-engine');

    const dot = {
      idle: 'bg-slate-500', loading: 'bg-amber-400 animate-pulse',
      solving: 'bg-sky-400 animate-pulse', ready: 'bg-emerald-400', failed: 'bg-rose-500',
    }[st.state] || 'bg-slate-500';

    const short = st.state === 'ready' ? 'Engine ready'
      : st.state === 'failed' ? 'Engine failed'
      : st.state === 'idle' ? 'Engine not started'
      : st.state === 'solving' ? `${phaseLabel(st.phase)} …`
      : `${phaseLabel(st.phase)} · ≈ ${mb(st.bytes)} / ${mb(TOTAL_DOWNLOAD_BYTES)} MB`;

    // Punkttelleren fulgte framdriftslinja i `#engine-card`. Den er DEN ENESTE
    // meldingen om at en 20-punkts M–κ faktisk beveger seg, så den flyttes hit
    // i stedet for å forsvinne med seksjonen.
    const counter = st.done !== null && st.total
      ? ` · point ${fmtNumber(st.done, 0)} of ${fmtNumber(st.total, 0)}`
      : '';

    if (pill) {
      // `hidden sm:inline` PÅ ORDET, ikke på pilla: prikken skal stå i alle
      // bredder — den er det eneste som sier at motoren lever. Under 640 px er
      // det bare 40 px igjen til pilla i topplinja (regnestykket står ved
      // `#engine-pill` i `index.html`), og den lengste teksten her er
      // «Downloading the runtime · ≈ 4.2 / 10.2 MB» på 190 px.
      // `title` er derfor ikke pynt: den er stedet ordet fortsatt finnes når
      // det er skjult, og den tar med punkttelleren som ordet ikke har plass
      // til i noen bredde.
      pill.innerHTML = `<span class="w-2 h-2 shrink-0 rounded-full ${dot}"></span><span class="text-slate-300 num hidden sm:inline">${esc(short)}</span>`;
      pill.title = short + counter;
    }
    if (barEng) {
      barEng.innerHTML = st.state === 'ready'
        ? `<span class="text-emerald-400">● ready</span> · ${esc(st.ready?.runtime || '')}`
        : `<span class="num">${esc(short + counter)}</span>`;
    }
    if (!banner) return;

    if (st.state !== 'failed') { banner.innerHTML = ''; return; }

    // §3.9 krav 3: en feilet oppvarming skal ALDRI låse sida. Skjemaet og
    // tegningen virker; bare tallene mangler, og knappen er klikkbar.
    banner.innerHTML = `<div class="flex items-start gap-3 rounded-lg border border-rose-600/50 bg-rose-950/30 p-3 mb-3">
      <span class="text-rose-400 text-lg leading-none mt-0.5">⚠</span>
      <div class="flex-1 min-w-0">
        <p class="text-sm text-rose-300">${esc(messageForCode(st.error?.code, ''))}</p>
        ${st.error?.detail ? `<details class="mt-1"><summary class="text-[11px] text-slate-500">Technical detail</summary>
           <pre class="text-[10px] text-slate-500 whitespace-pre-wrap mt-1">${esc(st.error.detail)}</pre></details>` : ''}
        <p class="text-[11px] text-slate-500 mt-1">The form still works, and the section drawing is plain JS. Only the numbers are missing.</p>
      </div>
      <button type="button" id="engine-retry" class="shrink-0 px-3 py-1.5 text-xs rounded bg-rose-800 hover:bg-rose-700 border border-rose-600">Retry</button>
    </div>`;
    const retry = $('#engine-retry');
    if (retry) retry.onclick = () => onRetryWarmup();
  }

  /* ---------------------------------------------------------------- *
   * Validering
   * ---------------------------------------------------------------- */

  function renderValidation() {
    const host = $('#validation');
    if (!host) return;
    const s = store.getState();
    const issues = validate(s);
    if (!issues.length) { host.innerHTML = ''; return; }
    host.innerHTML = issues.map((i) => {
      const isError = i.severity === 'error';
      // `validate()` (section.js) svarer på norsk og er ikke B3-eid denne
      // runden — men den vises ALDRI rått. `messageForCode` slår opp den
      // engelske teksten for nøyaktig disse kodene (§1.3); `i.message` er
      // bare reserven for en kode ingen har oversatt ennå.
      return `<div class="flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${
        isError ? 'border-rose-600/50 bg-rose-950/30 text-rose-200' : 'border-amber-600/50 bg-amber-950/30 text-amber-200'
      }"><span>${isError ? '✕' : '⚠'}</span><span>${esc(messageForCode(i.code, i.message))}${
        detailHtml(i, s)}${gotoHtml(i, s)}</span></div>`;
    }).join('');
  }

  /** «— Ø12 (L3) and Ø16 (L2) have 14.0 mm clear …» etter den generelle teksten. */
  function detailHtml(i, s) {
    const d = validationDetail(i, s);
    return d ? ` <span class="opacity-90">— ${esc(d)}.</span>` : '';
  }

  /**
   * Lenke til laget/bøyleraden meldingen gjelder (rull dit og blink). Uten mål:
   * `validationWhere` som før.
   */
  function gotoHtml(i, s) {
    const t = issueTarget(i, s);
    if (!t) return validationWhere(i, s);
    const text = t.kind === 'layer' ? `layer ${t.id}` : t.kind === 'stirrup' ? `stirrup row ${t.id}` : 'stirrups';
    return ` <button type="button" class="underline decoration-dotted underline-offset-2 hover:text-white" `
      + `data-goto-kind="${t.kind}" data-goto-id="${esc(t.id)}" title="Show it in the form">(${esc(text)} ↗)</button>`;
  }

  /** Elementet i skjemaet et mål peker på. */
  function targetElement(kind, id) {
    if (kind === 'layer') return document.querySelector(`[data-open="${CSS.escape(id)}"]`)?.closest('.lrow') || null;
    if (kind === 'stirrup') return document.querySelector(`[data-stirrup-row="${CSS.escape(id)}"]`);
    if (kind === 'shear') return $('#stirrups');
    return null;
  }

  /**
   * Markerer radene meldingene gjelder (rød/gul ramme), på DOM-en som står — så det
   * virker også mens en bøylerad redigeres og ikke bygges om (`stirrupEditInFlight`).
   */
  function markIssueRows(s) {
    const flags = issueFlags(validate(s), s);
    for (const el of $$('[data-issue]')) { el.removeAttribute('data-issue'); el.classList.remove('issue-error', 'issue-warning'); }
    for (const [key, sev] of flags) {
      const at = key.indexOf(':');
      const el = targetElement(key.slice(0, at), key.slice(at + 1));
      if (!el) continue;
      el.setAttribute('data-issue', sev);
      el.classList.add(sev === 'error' ? 'issue-error' : 'issue-warning');
    }
  }

  function setupValidationLinks() {
    document.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-goto-kind]');
      if (!btn) return;
      const { gotoKind: kind, gotoId: id } = btn.dataset;
      // Bøylene ligger i en sammenfoldbar boks; den må være åpen for å kunne vises.
      if (kind !== 'layer') { const box = $('#adv-shear'); if (box) box.open = true; }
      const el = targetElement(kind, id);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('issue-flash');
      setTimeout(() => el.classList.remove('issue-flash'), 1600);
    });
  }

  /**
   * Ruller til valideringsboksen — det ENE stedet meldingene står etter at
   * seksjon 6 ble slettet. Både merket i bunnlinja og `main.js`, som stopper
   * kjøringen på en `error`, går hit.
   *
   * IKKE til feltet `issues[0].field` peker på, enda det ville vært bedre:
   * `validate()` gir feltstier (`'concrete.alpha_cc'`, `'layers.3.dc'`), men
   * det finnes ingen kobling fra en slik sti til en DOM-node. En tabell her
   * ville vært EN ANDRE kilde til paret `setupFields()` allerede eier — den
   * koblingen hører hjemme i `bindField`, ikke her.
   */
  function scrollToValidation() {
    const host = $('#validation');
    if (host) host.scrollIntoView({ block: 'center' });
  }

  /* ---------------------------------------------------------------- *
   * Resultat
   * ---------------------------------------------------------------- */

  function renderResult() {
    const body = $('#res-body');
    const summary = $('#res-summary');
    if (!body) return;
    const s = store.getState();
    // ÉN LINJE, OG ALT UNDER FØLGER DEN. Seksjon 6 leser ikke motorens svar
    // direkte, men svaret sett gjennom `s.resultView`: enten envelopen (verste
    // rad per grensetilstand, som før) eller én valgt lastkombinasjon.
    //
    // Projeksjonen ligger i `results.js` og ikke her, fordi den er en regel om
    // HVA et tall betyr, ikke om hvordan det tegnes — og fordi den da kan testes
    // uten en DOM. `s.result` står urørt ved siden av: rapporten bygges av den,
    // og skal alltid være envelopen uansett hvilken knapp som sist ble trykket.
    const result = withResultView(s.result, s.resultView);

    if (!result) {
      if (summary) summary.textContent = '';
      body.innerHTML = `<div class="rounded-lg border border-dashed border-slate-700 px-5 py-10 text-center">
        <p class="text-slate-400 text-sm">No calculation run yet.</p>
        <p class="text-slate-600 text-xs mt-1">Press <kbd>Ctrl</kbd> <kbd>Space</kbd> — or "Calculate" in the bottom bar.</p></div>`;
      return;
    }

    if (result.ok !== true) {
      // `{ok: false}` er et SVAR, ikke en krasj (plan §3.3). Det skal vises som
      // et resultat med tallene motoren faktisk klarte å oppgi.
      const code = result.error?.code || 'engine_error';
      // SLS-seksjonen leses UANSETT `result.ok` (spec §6.2): motoren setter
      // `sls` FØR aksialsjekken kan felle hele kjøringen (engine.py), så en
      // ferdig regnet rissvidde skal ikke gjemmes bak en ULS-feilboks. Har
      // brukeren bare SLS-rader, feiler ULS med `no_uls_combination`, og det
      // ville vært absurd å skjule svaret på det brukeren faktisk spurte om.
      if (summary) summary.innerHTML = `No capacity found${slsSummarySuffix(result)}`;
      body.innerHTML = `<div class="rounded-xl border border-rose-600/50 bg-rose-950/20 p-4 space-y-2">
        <div class="text-rose-200 font-medium">${esc(messageForCode(code, ''))}</div>
        ${result.error?.detail ? `<details><summary class="text-[11px] text-slate-400">Technical detail</summary>
           <pre class="text-[10px] text-slate-500 whitespace-pre-wrap mt-1">${esc(result.error.detail)}</pre></details>` : ''}
        <p class="text-[12px] text-slate-400">This is the engine's answer to the input, not a bug in the program.</p>
      </div>${slsSection(result)}${prestressSection(result)}`;
      wireSlsDerivation();
      return;
    }

    const block = analysisBlock(result) || {};
    const eta = headlineUtilisation(result);
    const status = utilisationStatus(eta);
    const mRd = momentCapacity(result);
    const props = result.section_props || {};
    const mats = result.materials || {};
    const bending = result.bending || block;
    const perMeter = s.sectionType === 'slab' ? '/m' : '';
    const gov = governingLabel(result);

    const etaV = shearHeadlineUtilisation(result);

    if (summary) {
      summary.innerHTML = `M<sub>Rd</sub> ${fmtMomentKNm(mRd)} kNm${perMeter} · η ${fmtRatio(eta, 2)}` +
        // η_V står med EGEN merkelapp også her. Uten den ville to tall stått
        // ved siden av hverandre uten å si hvilket spørsmål de svarer på.
        (shearGoverningCombo(result) ? ` · η<sub>V</sub> ${fmtRatio(etaV, 2)}` : '') +
        (gov ? ` · governing ${esc(gov)}` : '') +
        // SLS-suffikset (spec §6.2) — tomt uten en regnet rissvidde, aldri et
        // gjettet tall.
        slsSummarySuffix(result);
    }

    const chart = renderChart(result, s);
    const warnings = describeWarnings(result.warnings);

    body.innerHTML = `
      <!-- ÉN SPALTE. Sidespalta på 320 px sto med «Failure state», «Section fra
           motoren», skjærtabellen, kontrollista og materialverdiene — fem
           paneler som alle er OPPSLAG, ikke svar. De møtte brukeren samtidig
           med selve svaret og konkurrerte med det om oppmerksomheten.

           Nå ligger de nederst, etter figuren, plottene og lagtabellen: den som
           vil slå opp, ruller ned og finner dem samlet; den som bare vil vite om
           snittet holder, ser fire linjer og er ferdig. -->
      <div class="space-y-5 items-start">
        <div class="space-y-4">
          ${resultViewChips(result, s.resultView)}
          <div class="rounded-xl border p-4 ${esc(status.classes)}">
            <div class="flex flex-wrap items-end gap-x-8 gap-y-3">
              <div>
                <div class="text-[11px] uppercase tracking-wide opacity-80">Utilisation <span class="normal-case">η</span></div>
                <div class="text-4xl font-bold num">${fmtRatio(eta, 2)}</div>
                <div class="text-[11px] opacity-70 num">${esc(HEADLINE_UTILISATION_LABEL)}${gov ? ` · governing ${esc(gov)}` : ''}</div>
              </div>
              <div class="text-slate-100">
                <div class="text-[11px] text-slate-400 uppercase tracking-wide">M<sub>Rd</sub></div>
                <div class="text-2xl font-semibold num">${fmtMomentKNm(mRd)} <span class="text-sm text-slate-400">kNm${perMeter}</span></div>
                <div class="text-[11px] text-slate-400 num">M<sub>Ed</sub> = ${fmtMomentKNm(designMoment(result))} kNm${perMeter}</div>
              </div>
              <div class="text-slate-100">
                <div class="text-[11px] text-slate-400 uppercase tracking-wide">Failure mode</div>
                <div class="text-lg font-medium text-sky-300">${esc(failureModeLabel(bending.failure_mode))}</div>
                <div class="text-[11px] text-slate-400 num">x/d = ${fmtRatio(bending.x_over_d)}</div>
              </div>
              <div class="ml-auto text-right text-slate-100">
                <div class="text-[11px] text-slate-400 uppercase tracking-wide">Status</div>
                <div class="text-lg">${esc(status.label)}</div>
              </div>
            </div>
            ${limitStateHtml(result, s.resultView)}
            <p class="text-[11px] mt-2 opacity-70">${esc(failureModeNote(bending.failure_mode))}</p>
          </div>

          <div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
            <div class="text-xs text-slate-400 mb-1">Section with neutral axis and compression zone</div>
            <div class="svg-fit" id="draw-result"></div>
            <p class="text-[11px] text-slate-500 mt-1 num">
              ε(z) = ε<sub>a</sub> + χ<sub>y</sub>·z · compression at ${esc(compressionEdgeLabel(result.meta?.theta))} · compression negative
            </p>
          </div>

          ${chart}

          <div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
            <div class="text-xs text-slate-400 mb-2">Strain and stress per reinforcement layer</div>
            ${layerTable(bending, mats, s)}
          </div>

          ${slsSection(result)}

          ${prestressSection(result)}

          ${warnings.length ? `<div class="space-y-2">${warnings.map((w) => `
            <div class="rounded-lg border px-3 py-2 text-[12px] ${w.severity === 'error'
              ? 'border-rose-600/50 bg-rose-950/30 text-rose-200'
              : 'border-amber-600/50 bg-amber-950/30 text-amber-200'}">
              <b>${esc(w.severityLabel)}:</b> ${esc(w.message)}
              ${w.hasDetail ? `<details class="mt-1"><summary class="text-[11px] opacity-70">Technical detail</summary>
                <pre class="text-[10px] whitespace-pre-wrap mt-1 opacity-80">${esc(w.detail)}</pre></details>` : ''}
            </div>`).join('')}</div>` : ''}
        </div>

        <div class="grid md:grid-cols-2 gap-3 text-[12px] items-start">
          ${panel('Failure state', [
            ['Neutral axis x', fmtLength(bending.x), 'mm'],
            ['x / d', fmtRatio(bending.x_over_d), ''],
            ['ε<sub>c</sub> at compression face', fmtStrainPermille(bending.eps_c_top), '‰'],
            ['ε<sub>s,max</sub>', fmtStrainPermille(bending.eps_s_max), '‰'],
            [esc(EPS_A_LABEL), fmtStrainPermille(bending.eps_a, 3), '‰'],
            ['χ<sub>y</sub>', fmtCurvature(bending.chi_y), '10⁻⁶/mm'],
          ])}
          ${panel('Section (from the engine)', [
            ['A<sub>g</sub>', fmtArea(props.Ag), 'mm²'],
            ['ΣA<sub>s</sub>', fmtArea(props.As_total, 1), `mm²${perMeter}`],
            ['A<sub>s</sub> in tension', fmtArea(props.As_tension, 1), `mm²${perMeter}`],
            ['d (EC2, tension reinforcement)', fmtLength(props.d_eff), 'mm'],
            ['d (weighted over all layers)', fmtLength(props.d_eff_all), 'mm'],
            ['ρ = A<sub>s</sub>/(b<sub>t</sub>·d)', fmtPercent(props.rho, 3), '%'],
            ['A<sub>s,min</sub>', fmtArea(props.As_min, 1), 'mm²'],
            ['A<sub>s,max</sub>', fmtArea(props.As_max), 'mm²'],
            ['N<sub>min</sub> … N<sub>max</sub>', `${fmtNumber(toNum(props.n_min) / 1e3, 0)} … ${fmtNumber(toNum(props.n_max) / 1e3, 0)}`, 'kN'],
          ])}
          ${shearPanel(result, s.shear?.stirrups || [])}
          <div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
            <div class="text-xs text-slate-400 mb-1.5">Checks</div>
            ${(() => {
              // s_t-linja også for én bøylerad (sluttrunden): se `checksWithSingleRowSt`.
              const v = checksWithSingleRowSt(result.checks, singleRowStCheck(s, resultStMax(result)));
              return checkRows(v.checks, { ...linkShareCheckLabels(result), ...v.labels });
            })().map((r) => `<div class="flex items-start gap-2 py-1">
              <span class="${r.ok === true ? 'text-emerald-400' : r.ok === false ? 'text-rose-400' : 'text-slate-500'} mt-px">${r.ok === true ? '✓' : r.ok === false ? '✕' : '–'}</span>
              <span class="text-slate-200">${esc(r.label)}</span>
              <span class="text-slate-500 ml-auto num">${esc(r.text)}</span></div>`).join('')}
          </div>
          <details class="rounded-lg border border-slate-700 bg-slate-900/50">
            <summary class="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Material values ▸</summary>
            <div class="px-3 pb-3">${rows([
              ['f<sub>cd</sub>', fmtStress(mats.fcd), 'MPa'],
              ['f<sub>ctm</sub>', fmtStress(mats.fctm, 2), 'MPa'],
              ['E<sub>cm</sub>', fmtStress(mats.Ecm, 0), 'MPa'],
              [`ε<sub>${esc(String(mats.eps_c_name || '').replace('eps_', ''))}</sub>`, fmtStrainPermille(mats.eps_c), '‰'],
              [`ε<sub>${esc(String(mats.eps_cu_name || '').replace('eps_', ''))}</sub>`, fmtStrainPermille(mats.eps_cu), '‰'],
              ['f<sub>yd</sub>', fmtStress(mats.fyd), 'MPa'],
              ['f<sub>td</sub>', fmtStress(mats.ftd), 'MPa'],
              ['ε<sub>yd</sub>', fmtStrainPermille(mats.eps_yd, 3), '‰'],
              ['ε<sub>ud</sub>', fmtStrainPermille(mats.eps_ud, 1), '‰'],
              ['Concrete law', esc(lawLabel(mats.law_concrete)), ''],
              ['Steel law', esc(lawLabel(mats.law_steel)), ''],
            ])}</div>
          </details>
          <p class="text-[11px] text-slate-600 num leading-relaxed">
            ${esc(analysisLabel(result.analysis))} · ${esc(directionLabel(result.meta?.direction))}<br>
            structuralcodes ${esc(result.meta?.structuralcodes_version || '')} · ${esc(result.meta?.runtime || '')} ·
            integrator ${esc(result.meta?.integrator || '')} · scipy: ${esc(result.meta?.scipy || '')} ·
            ${fmtNumber(result.meta?.wall_time_ms, 0)} ms
          </p>
        </div>
      </div>`;

    const drawHost = $('#draw-result');
    if (drawHost) {
      const x = toNum(bending.x);
      drawHost.innerHTML = drawSection(s, {
        width: 460, unit: 'px', theme: 'dark', showDims: true, showLabels: true,
        // `s.direction` finnes ikke lenger (§7) — reserven er den AKTIVE
        // kombinasjonens egen θ, samme kilde som resten av skjemaet bruker
        // før et resultat foreligger.
        overlay: x === null ? null : { x, theta: toNum(result.meta?.theta) ?? activeComboTheta(s) },
      });
    }

    wireSlsDerivation();
  }

  /**
   * Åpen/lukket-tilstanden for `<details id="sls-derivation">` (spec §6.2),
   * gjenbruker det EKSISTERENDE DISCLOSURE-mønsteret (`DISCLOSURE_KEY`,
   * `readDisclosure`/`writeDisclosure` under) — ingen ny lagringsmekanisme.
   *
   * IKKE `DISCLOSURE_BOXES`/`setupDisclosure()`: den tabellen håndhever de TO
   * reglene for et INNDATAFELT (§2.6 — «åpnes av et valideringsavvik», «åpnes
   * av en verdi ulik standarden»). SLS-utledningen er et RESULTAT, ikke et
   * felt noen kan validere eller sette til en standardverdi, og den blir bare
   * skrevet inn i DOM-en NÅR `renderResult()` kjører — `setupDisclosure()`
   * sin ENGANGS-binding ved oppstart ville aldri truffet den. Denne kalles
   * derfor her, etter hver `body.innerHTML`, akkurat som `bindComboRows()`
   * kalles etter `renderCombos()`.
   */
  function wireSlsDerivation() {
    const el = document.getElementById('sls-derivation');
    if (!el) return;
    const saved = readDisclosure()['sls-derivation'];
    if (typeof saved === 'boolean') el.open = saved;
    el.addEventListener('toggle', () => {
      const map = readDisclosure();
      map['sls-derivation'] = el.open;
      writeDisclosure(map);
    });
  }

  function layerTable(bending, mats, state = {}) {
    const layers = Array.isArray(bending.layers) ? bending.layers : [];
    // DELTE RADER (v6 §5): et lag som deler rad merkes med raden og sin egen `d`,
    // så Ø16 og Ø12 i samme rad leses som to grupper med ULIK d. Et lag alene får
    // cellen som før.
    const stLayers = state.layers || [];
    const theta = activeComboTheta(state);
    // «same row as L1», ikke «row L2»: radens id er id-en til dens FØRSTE lag, så
    // det første laget sto som «L2 row L2» — en tautologi som ikke sa hvem det delte med.
    const rowNote = (id) => {
      const layer = stLayers.find((l) => l.id === id);
      if (!layer || !sharedRowId(layer, stLayers)) return '';
      const row = layerRows(stLayers).find((r) => r.layers.some((l) => l.id === id));
      const others = row.layers.filter((l) => l.id !== id).map((l) => l.id);
      const d = layerDepth(layer, sectionHeight(state), theta);
      return ` <span class="text-sky-300 text-[10px]">same row as ${esc(others.join(', '))} · d ${fmtLength(d, 0)}</span>`;
    };
    if (!layers.length) return `<p class="text-[12px] text-slate-500">${DASH}</p>`;
    const fyd = toNum(mats.fyd);
    return `<table class="w-full text-[12px] num">
      <thead><tr class="text-slate-400 text-left border-b border-slate-700">
        <th class="py-1 font-medium">Layer</th><th class="font-medium">z</th><th class="font-medium">ε</th>
        <th class="font-medium">σ<sub>s</sub></th><th class="font-medium">σ/f<sub>yd</sub></th>
        <th class="font-medium">State</th></tr></thead>
      <tbody>${layers.map((l) => {
        const sigma = toNum(l.sigma);
        // Spenntau (review F7): total tøyning ε+ε₀, σ_p/f_pd (motorens `utilisation`,
        // mot lagets egen f_pd) og tilstanden av spenningen, ikke tverrsnittstøyningen.
        const ratio = l.prestressed ? toNum(l.utilisation) : (sigma !== null && fyd ? sigma / fyd : null);
        const comp = l.prestressed ? (sigma !== null && sigma < 0) : l.compression;
        return `<tr class="border-b border-slate-800">
          <td class="py-1 text-amber-300">${esc(l.id)}${l.prestressed ? ' <span class="text-sky-300">tendon</span>' : ''}${rowNote(l.id)}</td>
          <td>${fmtLength(l.z, 0)} mm</td>
          <td>${fmtStrainPermille(l.prestressed ? l.eps_total : l.eps)} ‰${l.prestressed ? ' (ε+ε₀)' : ''}</td>
          <td>${fmtStress(l.sigma)} MPa</td>
          <td>${fmtRatio(ratio)}${l.prestressed ? ' (σ<sub>p</sub>/f<sub>pd</sub>)' : ''}</td>
          <td class="${comp ? 'text-sky-300' : 'text-amber-200'}">${comp ? 'compression' : 'tension'}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  /**
   * Figurene under resultatkortet.
   *
   * PÅ HVILKEN BLOKK SOM FINNES, IKKE PÅ `result.analysis`. «Kjør alle» (§D)
   * leverer ett resultat med FLERE analyseblokker, og da skal begge figurene
   * trykkes — akkurat som rapporten gjør. For de tre enkeltanalysene er dette
   * nøyaktig samme oppførsel som før: `bending` har ingen av blokkene, og de
   * to andre har bare sin egen.
   */
  function renderChart(result, s) {
    return [mcChart(result, s), nmChart(result, s)].filter(Boolean).join('');
  }

  function mcChart(result, s) {
    const perMeter = s.sectionType === 'slab' ? '/m' : '';
    if (result.moment_curvature) {
      const mc = result.moment_curvature || {};
      // Motoren regner moment–krumning for ÉN kombinasjon (§4.3, `meta.mc_active_combo`)
      // — kortet sier det med navn, slik at det aldri kan leses som «for alle».
      const comboId = result.meta?.mc_active_combo;
      const combo = comboId ? s.combos.find((c) => c.id === comboId) : null;
      // Lokalt navn, IKKE `comboLabel` — det er importert fra `results.js` og
      // ville blitt skygget bare inne i denne funksjonen.
      const mcCombo = combo ? `${combo.name || combo.id} (${combo.id})` : comboId || DASH;
      const nEdKN = toNum(mc.N_Ed) / 1e3;
      // Moment–krumning er UNNTATT fra auto-N–M-regelen (§2): M(κ) ved fast N er
      // én entydig kurve, ikke ett punkt plukket fra en flate. Men kortet
      // rapporterer likevel M_Rd/utnyttelse ved DENNE ene aksialkraften, så det
      // skal merkes når den er ≠ 0 — ellers leser man M_Rd som om den gjaldt
      // hele tverrsnittets kapasitet, ikke ett snitt av N–M-flaten.
      const axialNote = nEdKN !== 0
        ? `<p class="text-[11px] text-amber-300 mt-1 num">M<sub>Rd</sub> at N<sub>Ed</sub> = ${fmtNumber(nEdKN, 1)} kN — see the interaction domain for the full picture.</p>`
        : '';
      return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
        <div class="text-xs text-slate-400 mb-1">Moment–curvature for ${esc(mcCombo)} — the active combination only — at N<sub>Ed</sub> = ${fmtNumber(nEdKN, 1)} kN</div>
        ${axialNote}
        <div class="svg-fit">${momentCurvatureSvg(mc, { width: 620, unit: 'px', theme: 'dark' })}</div>
        <p class="text-[11px] text-slate-500 mt-1 num">
          ${fmtNumber((mc.kappa || []).length, 0)} points${mc.truncated ? ' — the curve is TRUNCATED' : ''}.
          ${mc.yield_index === null || mc.yield_index === undefined ? 'The yield point is not identified.' : `Yields at point ${fmtNumber(mc.yield_index + 1, 0)}.`}
          The final point should equal M<sub>Rd</sub> = ${fmtMomentKNm(mc.M_Rd)} kNm${perMeter}.
        </p></div>`;
    }
    return '';
  }

  function nmChart(result) {
    if (result.nm_domain) {
      const dom = result.nm_domain || {};
      const rad = radialUtilisation(dom, toNum(dom.N_Ed) / 1e3, toNum(dom.M_Ed) / 1e6);
      return `<div class="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
        <div class="text-xs text-slate-400 mb-1">M–N envelope with every load combination plotted, governing marked</div>
        <div class="svg-fit">${nmDomainSvg(dom, { width: 620, unit: 'px', theme: 'dark' })}</div>
        <p class="text-[11px] text-slate-500 mt-1 num">
          η is the VERTICAL utilisation M<sub>Ed</sub>/M<sub>Rd</sub>(N<sub>Ed</sub>) — the same figure in all three analyses.
          ${esc(RADIAL_UTILISATION_LABEL)} = ${fmtRatio(rad.eta, 3)}.
        </p></div>`;
    }
    return '';
  }

  /* ---------------------------------------------------------------- *
   * Bunnlinje med inspeksjonsstripe
   * ---------------------------------------------------------------- */

  /**
   * Inspeksjonsstripa (hentet fra mockup B).
   *
   * Uten den måtte man rulle ned til resultatseksjonen for å se hva en endring
   * gjorde — arbeidsarkets eneste alvorlige svakhet. η, η_V, M_Rd, x/d og
   * bruddform står derfor fast i bunnlinja ved siden av ΣA_s og d.
   *
   * SELVE CELLENE BYGGES AV `bottomBarStripHtml`, som er ren og testbar.
   * Denne funksjonen eier bare DOM-en rundt.
   *
   * ΣA_s og d hentes fra `result.section_props` etter en kjøring, og fra
   * `derived()` før den — men da MERKET som estimat, slik at ingen kan tro at
   * den geometriske `d` er EC2-`d` (plan §5.2).
   */
  function renderBottomBar() {
    const s = store.getState();
    const result = s.result && s.result.ok === true ? s.result : null;
    const est = derived(s);
    const perMeter = s.sectionType === 'slab' ? '/m' : '';

    const thumb = $('#bar-thumb');
    if (thumb) {
      thumb.innerHTML = drawSection(s, {
        width: 44, unit: 'px', theme: 'dark', showDims: false, showLabels: false,
      });
    }

    const geo = $('#bar-geo');
    if (geo) {
      // `s.direction` finnes ikke lenger (§7) — retningen som vises her er den
      // AKTIVE kombinasjonens egen, avledet fra dens `M_Ed`-fortegn.
      const dir = directionFromTheta(activeComboTheta(s)) || 'sagging';
      geo.innerHTML = `${esc(sectionTypeLabel(s.sectionType))} ${fmtNumber(sectionWidth(s), 0)}×${fmtNumber(s.geometry.h, 0)} · ` +
        `C${fmtNumber(s.concrete.fck, 0)} · ${esc(dir)}`;
    }

    const arm = $('#bar-arm');
    if (arm) {
      const As = result ? toNum(result.section_props?.As_total) : totalArea(s.layers);
      const d = result ? toNum(result.section_props?.d_eff) : est.d_eff;
      arm.innerHTML = `ΣA<sub>s</sub> ${fmtArea(As)} mm²${perMeter} · d ${fmtLength(d, 0)} mm` +
        (result ? '' : ' <span class="text-slate-600">(estimate)</span>');
    }

    const strip = $('#bar-inspect');
    // Samme fem celler med og uten resultat. Uten et gyldig resultat står de
    // med «–», ALDRI med gamle tall — alt som kunne gjort tallene ugyldige har
    // allerede kastet dem (`invalidate()`).
    if (strip) strip.innerHTML = bottomBarStripHtml(result, { perMeter });

    // Valideringsmerket. Det TELLER bare; teksten står i `#validation`, som
    // klikket ruller til. To steder som skriver ut den samme meldingen ville
    // vært to steder å glemme å oppdatere.
    const issuesBtn = $('#bar-issues');
    if (issuesBtn) {
      const issues = validate(s);
      const errors = issues.filter((i) => i.severity === 'error').length;
      const warnings = issues.length - errors;
      issuesBtn.hidden = issues.length === 0;
      if (issues.length) {
        const bad = errors > 0;
        // `tap24` MÅ stå her OG i `index.html`. Denne linja setter `className`,
        // altså HELE lista, så klassen fra markupen er borte fra første
        // opptegning. Målingen viste nøyaktig det: merket ble stående igjen som
        // eneste flate under 24 px (42 × 21) etter at de tolv andre var rettet.
        issuesBtn.className = 'tap24 shrink-0 px-2 py-1 rounded border text-[11px] leading-none num ' +
          (bad ? 'border-rose-600/50 bg-rose-950/40 text-rose-200 hover:bg-rose-900/50'
               : 'border-amber-600/50 bg-amber-950/40 text-amber-200 hover:bg-amber-900/50');
        issuesBtn.textContent = `${bad ? '✕' : '⚠'} ${errors || warnings}`;
        issuesBtn.title = bad
          ? `${errors} error${errors === 1 ? '' : 's'} block the calculation — click to see them`
          : `${warnings} warning${warnings === 1 ? '' : 's'} — click to see them`;
      }
    }
  }

  /* ---------------------------------------------------------------- *
   * Knapper
   * ---------------------------------------------------------------- */

  /**
   * ÉN «Beregn» og ÉN «Avbryt», ikke to av hver. Løkkene over selektorlister
   * er borte sammen med seksjon 6: så lenge det fantes to knapper med samme
   * oppgave, var det også to steder en tilstand kunne bli hengende igjen.
   */
  function renderButtons() {
    const s = store.getState();
    const cancellable = busy && isCancellable(s.analysis);

    const run = $('#btn-run-bar');
    if (run) {
      run.disabled = busy;
      run.classList.toggle('opacity-60', busy);
      run.classList.toggle('cursor-wait', busy);
      // «Beregn» sier hva den kjører (endringsrunde 2 §6) — kort i knappen,
      // helt ut i `title`, fra samme oppføring.
      const verb = CALC_VERB[s.analysis];
      const label = $('#btn-run-bar-label');
      if (label) label.textContent = verb ? verb.short : 'Calculate';
      run.title = verb ? verb.long : 'Calculate';
    }

    const cancel = $('#btn-cancel-bar');
    if (cancel) {
      // «Avbryt» er DEAKTIVERT for bøyekapasitet og M–N-diagram (plan §3.7):
      // de tar 30–140 ms, og eneste måten å angre dem på er å rive ned en
      // 10 MB runtime. En knapp som koster mer enn jobben den avbryter er
      // verre enn ingen knapp.
      cancel.style.display = busy ? '' : 'none';
      cancel.disabled = !cancellable;
      cancel.classList.toggle('opacity-40', !cancellable);
      cancel.title = !cancellable
        ? 'This analysis takes under a tenth of a second and cannot be cancelled.'
        // «Kjør alle» ER avbrytbar fordi den inneholder moment–krumning
        // (`CANCELLABLE_ANALYSES` i `solver-client.js`), men den stopper
        // mellom faser — «punktene» er bare det halve svaret der.
        : s.analysis === RUN_ALL
        ? 'Cancel the run. The phases that already finished are kept.'
        : 'Cancel the moment–curvature run. Points already calculated are kept.';
    }
  }

  /* ---------------------------------------------------------------- *
   * Full opptegning
   * ---------------------------------------------------------------- */

  /**
   * ADRESSEN til et felt, uavhengig av DOM-noden det bor i akkurat nå.
   *
   * `render()` bygger `#layers`, `#stirrups` og `#combos` på nytt med
   * `innerHTML`. Noden som hadde fokus finnes da ikke lenger — den er erstattet
   * av en helt lik node — og nettleseren flytter fokus til `<body>`. En `id`
   * eller et `data-cf`/`data-sf`-par peker derimot på det SAMME feltet i den
   * nye oppbyggingen, og det er det denne strengen er.
   *
   * `null` betyr «ikke verdt å hente tilbake»: kroppen, eller et felt uten
   * adresse. Da skal vi ikke gjette.
   */
  function focusAddress(el) {
    if (!el || el === document.body) return null;
    if (el.id) return `#${el.id}`;
    // Radfeltene bærer BEGGE delene av adressen selv: hvilket felt (`data-cf`
    // for en kombinasjon, `data-sf` for en bøyle, `data-f` for et armeringslag)
    // og hvilken rad (`data-c`/`data-s`/`data-l`). De tre parene er de eneste
    // stedene `render()` bygger om med `innerHTML`, og derfor de eneste som
    // trenger en adresse i det hele tatt.
    for (const [field, row] of [['cf', 'c'], ['sf', 's'], ['f', 'l']]) {
      const name = el.dataset?.[field];
      const id = el.dataset?.[row];
      if (name && id) return `[data-${field}="${name}"][data-${row}="${id}"]`;
    }
    return null;
  }

  /** Finner feltet en `focusAddress()` peker på, i den NYE DOM-en. */
  function elementAt(address) {
    return address ? $(address) : null;
  }

  /**
   * ⚠ FOKUS SKAL OVERLEVE EN OPPTEGNING.
   *
   * MÅLT FØR DENNE: `Ctrl+Mellomrom` i `M_Ed`-feltet kastet fokus til `<body>`,
   * og veien tilbake kostet **46 tab-trykk**. Selve regnestykket tar 9 ms. Det
   * er altså navigasjonen, ikke matematikken, som er dyr i ekspertsløyfa — og
   * den sløyfa er hele poenget med at verktøyet skal kunne styres fra
   * tastaturet.
   *
   * Fikset her og ikke i `calculate()`, fordi `render()` er stedet fokus
   * FAKTISK forsvinner: den bygger radlistene på nytt med `innerHTML`. Hver
   * eneste kaller — beregning, typebytte, en ny kombinasjon — arver dermed
   * rettelsen, og den neste som legger til en radliste trenger ikke vite om
   * dette i det hele tatt.
   *
   * VI TAR BARE TILBAKE FOKUS SOM FALT TIL `<body>`. Flyttet noe annet fokus
   * med vilje — `refocusRow` når editoren åpnes, `f.focus()` når `F` hopper til
   * et felt — skal det valget stå. Vi reparerer et tap, vi overstyrer ikke en
   * beslutning.
   *
   * Markørposisjonen følger med: å komme tilbake til feltet med markøren
   * plutselig i posisjon 0 er en halv rettelse.
   */
  /**
   * DET TAPTE FØRSTE KLIKKET (✕ på et lag rett etter å ha skrevet i f_ywk,
   * «Calculate» rett etter å ha slettet et lag).
   *
   * ÅRSAK: et klikk er `mousedown` + `mouseup` på SAMME element. `mousedown` på
   * knappen flytter fokus, feltet får `blur`, `blur` lagrer verdien og kaller
   * `render()` — og `render()` bygger radlistene på nytt med `innerHTML`. Knappen
   * brukeren holder nede, er da byttet ut med en ny; `mouseup` lander på den nye,
   * og nettleseren sender aldri `click`.
   *
   * RETTING: mens en knapp holdes nede, venter omtegningen til knappen er sluppet og
   * klikket er levert (`setTimeout(0)` etter `pointerup` kommer etter `click`).
   * Bare for knapper/lenker: et dra i figuren eller CAD-editoren skal fortsatt tegne
   * om underveis.
   */
  let pointerHeld = false;
  let renderPending = false;
  function setupDeferredRender() {
    const PRESSABLE = 'button, a[href], [role="button"], summary';
    document.addEventListener('pointerdown', (e) => {
      pointerHeld = !!(e.button === 0 && e.target?.closest?.(PRESSABLE));
    }, true);
    const release = () => {
      if (!pointerHeld) return;
      pointerHeld = false;
      setTimeout(() => {
        if (renderPending && !pointerHeld) { renderPending = false; render(); }
      }, 0);
    };
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
  }

  function render() {
    if (pointerHeld) { renderPending = true; return; }
    renderPending = false;
    const before = document.activeElement;
    const address = focusAddress(before);
    const caret = before && typeof before.selectionStart === 'number'
      ? [before.selectionStart, before.selectionEnd] : null;

    renderAll();

    if (!address) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const el = elementAt(address);
    if (!el || el.disabled) return;
    el.focus();
    if (caret && typeof el.setSelectionRange === 'function') {
      try {
        el.setSelectionRange(caret[0], caret[1]);
      } catch {
        // `setSelectionRange` kaster på inndatatyper som ikke har markør
        // (f.eks. `number`). Fokuset er hentet tilbake uansett, og det er
        // hovedsaken — markøren er bonusen.
      }
    }
  }

  function renderAll() {
    const s = store.getState();
    syncFields();

    renderSegment('#type-seg', s.sectionType, (v) => {
      if (v === s.sectionType) return;
      store.setSectionType(v);
      // Lagene er konvertert mellom `bars` og `spacing`; `dc_auto` følger
      // laget (§3.4) og er fortsatt gyldig. Resultatet gjelder derimot et
      // annet tverrsnitt.
      invalidate();
      // Kvitteringen for «Calculate as wide beam» gjelder snittet den ble laget for.
      conversionNote = '';
      editing = null;
      render();
    });
    // `#dir-seg` (det GLOBALE retningsvalget) er fjernet (§7, plan-tabellen
    // `js/ui.js:1317-1318`) — sammen med kombinasjonsradens eget segment
    // (§7, `693-694`) var det den ANDRE av de to kontrollene som måtte bort.
    // Retningen finnes nå BARE som fortegnet på hver kombinasjons `M_Ed`.

    // `#fck-chips` og `#fyk-chips` er borte (runde 6 §2.2). Brikkeraden for
    // stål skrev `fyk`, `k` OG `epsuk` samtidig som `k` og `ε_uk` hadde egne
    // felt rett under — to skrivere til samme verdi. Nedtrekkene er ren
    // AVLEDNING av tilstanden og settes i `syncFields()`.
    // Auto-N–M-regelen (§2): med aksialkraft er «Bending resistance» ETT punkt
    // plukket fra en flate, ikke et selvstendig svar. `allowedAnalyses` er den
    // ENE kilden til hvilke analyser som er lovlige — samme funksjon tast `1`
    // under sjekker, og som `serialize.js` normaliserer en lastet fil mot.
    // `RUN_ALL` er ALLTID lovlig: den kjører nettopp de analysene
    // `allowedAnalyses` slipper gjennom, så regelen kan ikke brytes av å velge
    // den. Unntaket står også i `store.js:enforceAnalysis` — begge to skal bort
    // den dagen `section.js:allowedAnalyses` kjenner verdien selv.
    const allowedAna = allowedAnalyses(s).concat(RUN_ALL);
    renderChips('#ana-chips', ANALYSES.map(([value, desc]) => ({
      value,
      label: value === RUN_ALL ? RUN_ALL_LABEL : analysisLabel(value),
      disabled: !allowedAna.includes(value),
      title: allowedAna.includes(value)
        ? desc
        : 'A resistance quoted at a single axial force is one point on a curve. ' + desc,
    })), s.analysis, (v) => { store.setState({ analysis: v }); invalidate(); render(); });
    const anaDesc = $('#ana-desc');
    if (anaDesc) anaDesc.textContent = (ANALYSES.find((a) => a[0] === s.analysis) || ['', ''])[1];
    const anaActive = $('#ana-active-combo');
    if (anaActive) {
      const active = s.combos.find((c) => c.id === s.activeCombo);
      const label = active ? `${active.name || active.id} (${active.id})` : s.activeCombo;
      // M–κ skal ALDRI kunne leses som «for alle kombinasjoner» (endringsrunde
      // 2 §6) — derfor navngis den aktive kombinasjonen her, ikke bare i
      // kombinasjonstabellen.
      //
      // LINJA ER DELT I TO (runde 8 §4), og skillet er ikke lengde, men
      // levetid: NAVNET endrer seg når brukeren bytter kombinasjon og må
      // derfor stå framme, mens REGELEN bak det — hvorfor M–κ bare kjører én
      // — er den samme for alltid og ligger nå bak `HINTS.analysis`. Samme
      // grunn til at `data-m-interp` ikke ble flyttet noe sted: et tall som
      // svarer på det du nettopp skrev, er en bedre lærer enn et avsnitt.
      anaActive.textContent = `Active combination: ${label} — used for moment–curvature.`;
    }

    const mats = derivedMaterials(s);
    const matSum = $('#mat-summary');
    if (matSum) {
      // SAMME oppslag som nedtrekkene bruker. Linja sto før med sin egen
      // `CONCRETE_GRADES.find(...)` og skrev stålkvaliteten som `B${fyk}` —
      // altså «B500» for BÅDE B500NA og B500NC, som er to ulike kvaliteter med
      // ε_uk 2,5 % mot 7,5 %. Sammendraget kunne dermed ikke skille dem, mens
      // nedtrekket kunne: to kilder til samme opplysning, og den kortere av
      // dem var den som løy.
      const cGrade = matchConcreteGrade(s.concrete.fck);
      const sGrade = matchSteelGrade(s.steel);
      matSum.innerHTML = `${esc(cGrade ? cGrade.label : `f_ck ${fmtNumber(s.concrete.fck, 0)} MPa`)} · ` +
        `${esc(sGrade ? sGrade.label : `f_yk ${fmtNumber(s.steel.fyk, 0)} MPa (custom)`)} · ` +
        `${esc(lawLabel(s.concrete.law))}`;
    }
    const facSum = $('#fac-summary');
    if (facSum) {
      // §2.6: EN SAMMENFOLDET BOKS MÅ TRYKKE VERDIENE SINE I SUMMARY. Alle sju
      // tallene som bor bak dette klikket står her, så en avvikende γ_c eller
      // en E_s som ikke er 200 GPa kan ses UTEN å åpne boksen. Det er
      // forskjellen på å skjule og å skjule bort.
      facSum.innerHTML = `Factors and material model — γ<sub>c</sub> ${fmtNumber(s.concrete.gamma_c, 2)} · ` +
        `α<sub>cc</sub> ${fmtNumber(s.concrete.alpha_cc, 2)} · γ<sub>s</sub> ${fmtNumber(s.steel.gamma_s, 2)} · ` +
        `γ<sub>ε</sub> ${fmtNumber(s.steel.gamma_eps, 2)} · k ${fmtNumber(s.steel.k, 2)} · ` +
        `ε<sub>uk</sub> ${fmtPercent(s.steel.epsuk, 1)} % · E<sub>s</sub> ${fmtNumber(s.steel.Es, 0)} MPa`;
    }
    const spacingSum = $('#spacing-summary');
    if (spacingSum) {
      // Samme regel. `cover_side` er ikke med for plata — den har ingen
      // sidekant å måle fra, og feltet er skjult (`syncFields`). Et tall i
      // sammendraget for et felt som ikke finnes ville vært et tall ingen kan
      // rette.
      const side = s.sectionType === 'slab' ? '' : `c<sub>side</sub> ${fmtNumber(s.cover_side, 0)} mm · `;
      spacingSum.innerHTML = `${side}k<sub>1</sub> ${fmtNumber(s.spacing.k1, 2)} · ` +
        `k<sub>2</sub> ${fmtNumber(s.spacing.k2, 2)} · d<sub>g</sub> ${fmtNumber(s.spacing.d_g, 0)} mm`;
    }
    const matDer = $('#mat-derived');
    if (matDer) {
      const cell = (k, v, u) => `<div><span class="text-slate-500">${k}</span> <span class="text-slate-200">${v}</span> <span class="text-slate-600">${u}</span></div>`;
      // KRYPTALLET STÅR HER, blant de andre AVLEDEDE materialverdiene — ikke
      // bare inne i folden som lager det. φ er et resultat på linje med f_cd og
      // E_cm: noe som FØLGER av det du har valgt, og som du må kunne lese uten
      // å åpne noe. `E_c,eff` står ved siden av, fordi det er den størrelsen
      // som faktisk går inn i beregningen — φ alene sier ikke hvor mye
      // stivheten falt.
      //
      // SAMME `resolveCreep` som skjemaet og `payload.js` bruker. Tre steder
      // viser tallet; alle tre leser det fra én funksjon.
      const creep = resolveCreep(s);
      const ecEff = creep.phi === null ? null : mats.Ecm / (1 + creep.phi);
      matDer.innerHTML =
        cell('f<sub>cd</sub>', fmtStress(mats.fcd), 'MPa') +
        cell('f<sub>ctm</sub>', fmtStress(mats.fctm, 2), 'MPa') +
        cell('E<sub>cm</sub>', fmtStress(mats.Ecm, 0), 'MPa') +
        cell('φ(t,t<sub>0</sub>)', creep.phi === null ? DASH : fmtNumber(creep.phi, 2),
          creep.source === 'manual' ? 'manual' : '') +
        cell('E<sub>c,eff</sub>', ecEff === null ? DASH : fmtStress(ecEff, 0), 'MPa') +
        cell('f<sub>yd</sub>', fmtStress(mats.fyd), 'MPa') +
        cell('ε<sub>ud</sub>', fmtStrainPermille(mats.eps_ud, 1), '‰');
    }

    const geoSum = $('#geo-summary');
    if (geoSum) {
      const holes = (sectionPolygon(s) || { holes: [] }).holes.length;
      geoSum.innerHTML = s.sectionType === 'custom'
        ? `Custom · ${fmtNumber(sectionWidth(s), 0)} × ${fmtNumber(sectionHeight(s), 0)} mm bounding box`
          + (holes ? ` · ${holes} hole${holes === 1 ? '' : 's'}` : '')
        : `${fmtNumber(sectionWidth(s), 0)} × ${fmtNumber(s.geometry.h, 0)} mm`;
    }
    renderCustomStatus(s);

    // Tegningen er REN JS og skal stå ferdig lenge før motoren finnes (§3.9).
    // Den kalles derfor her, i den vanlige opptegningen, uten noen som helst
    // sjekk mot motorstatus.
    const drawGeo = $('#draw-geo');
    if (drawGeo) {
      // Bjelke og fritt tverrsnitt: figuren er inngangen til editoren
      const editable = canEditGeometry(s);
      const geoEdit = $('#geo-edit');
      if (geoEdit) geoEdit.hidden = !editable;
      const geoMsg = $('#geo-edit-msg');
      if (geoMsg) {
        if (s.sectionType !== 'custom' && geoEditMessage.startsWith('The section is now custom')) geoEditMessage = '';
        geoMsg.textContent = editable ? geoEditMessage : '';
      }
      drawGeo.classList.toggle('cursor-pointer', editable);
      drawGeo.title = editable ? 'Click to edit the geometry' : '';
      drawGeo.innerHTML = drawSection(s, {
        width: GEO_DRAW_WIDTH, height: GEO_DRAW_HEIGHT,
        unit: 'px', theme: 'dark', showDims: true, showLabels: true,
      });
    }

    renderLayers();
    renderStirrups();
    const conv = $('#convert-note');
    if (conv) {
      conv.innerHTML = conversionNote
        ? `<div class="flex items-start gap-2 rounded-lg border border-sky-600/50 bg-sky-950/30 px-3 py-2">`
          + `<span class="flex-1">${esc(conversionNote)}</span>`
          + `<button type="button" id="convert-note-close" class="text-slate-400 hover:text-white" title="Dismiss">✕</button></div>`
        : '';
      const x = conv.querySelector('#convert-note-close');
      if (x) x.onclick = () => { conversionNote = ''; render(); };
    }
    renderCombos();

    const shearSum = $('#shear-summary');
    if (shearSum) {
      // `list`, ikke `rows` — se `renderStirrups`.
      const list = s.shear?.stirrups || [];
      // `totalAswPerSpacing` fra `rebar.js` — SAMME funksjon `section.js` sin
      // minstekrav-kontroll og motoren summerer med. Regnes den om her, kan
      // skjemaet og feilmeldingen komme til å si to ulike ting.
      // §2.6: boksen er nå sammenfoldbar, og da må sammendraget bære ALLE
      // verdiene bak klikket — også θ og z_factor, som avgjør V_Rd,s og
      // V_Rd,max. Uten dem kunne en fil med θ = 30° sett ut som en fil med 45°.
      // θ og z_factor styrer bare V_Rd,s/V_Rd,max, som ikke regnes for en
      // plate (§A1 i store.js) — sammendraget skal derfor ikke vise dem for
      // en plate, det ville påstått at trykkstavvinkelen betydde noe den ikke gjør.
      const strut = `θ ${fmtNumber(s.shear.strut_angle_deg, 1)}° · ` +
        `z ${fmtNumber(s.shear.z_factor, 2)}·d`;
      // Antall bein (v6 §5) står med når det er mer enn én rad: Σ A_sw/s alene sier
      // ikke om 2,36 mm²/mm er tre Ø10-bøyler eller én Ø16.
      // Bein fra rader med ULIK c/c summeres ikke stille (`stirrupLegsText`).
      shearSum.innerHTML = list.length
        ? `${list.length} row${list.length === 1 ? '' : 's'} · ΣA<sub>sw</sub>/s ` +
          `${fmtNumber(totalAswPerSpacing(list), 3)} mm²/mm` +
          (list.length > 1 ? ` · ${stirrupLegsText(list)}` : '') + ` · ${strut}`
        : s.sectionType === 'slab'
          ? `V<sub>Rd</sub> = V<sub>Rd,c</sub> · no shear reinforcement (slab)`
          : `No stirrups · V<sub>Rd</sub> = V<sub>Rd,c</sub> · ${strut}`;
    }
    // Hintlinja forklarer noe brukeren ennå ikke har å se på — den hører til FØR
    // raden finnes, ikke etter. `render()` kjører på hver endring
    // (også fjerning av raden), så synligheten må settes her, ikke bare ved
    // oppstart. En plate skal ALDRI se knappen eller hintet: den får aldri
    // bøyler (§A1 i store.js), og knappen ville uansett vært en no-op.
    const hasStirrups = (s.shear?.stirrups || []).length > 0;
    const isSlabSection = s.sectionType === 'slab';
    const addStirrupBtn = $('#add-stirrup');
    // v6: knappen står også når det finnes rader — den legger nå til en indre bøyle.
    if (addStirrupBtn) {
      addStirrupBtn.classList.toggle('hidden', isSlabSection);
      addStirrupBtn.textContent = hasStirrups ? '+ Add inner stirrup / link' : '+ Add stirrups';
    }
    const shearHint = $('#shear-hint');
    if (shearHint) {
      shearHint.classList.toggle('hidden', hasStirrups || isSlabSection);
      shearHint.innerHTML = hasStirrups
        ? ''
        : 'The legs are drawn in the section, bent around the bars they meet.';
    }

    const est = derived(s);
    const perMeter = s.sectionType === 'slab' ? '/m' : '';
    const armSum = $('#arm-summary');
    if (armSum) {
      armSum.innerHTML = `${s.layers.length} layers · ΣA<sub>s</sub> ${fmtArea(est.As_total)} mm²${perMeter}`;
    }
    const armTot = $('#arm-total');
    if (armTot) {
      armTot.innerHTML = `ΣA<sub>s</sub> ${fmtArea(est.As_total)} mm²${perMeter} · ` +
        `d ≈ ${fmtLength(est.d_eff, 0)} mm · ρ ≈ ${fmtPercent(est.rho, 3)} % ` +
        `<span class="text-slate-600">(estimate until the engine has run)</span>`;
    }
    const armWarn = $('#arm-warn');
    if (armWarn) {
      // ⚠ `NaN` GLIR GJENNOM `<` OG LANDER I «ALT ER I ORDEN».
      //
      // `A_s,min` er `NaN` når ingen armering står på strekksiden — et
      // støttemoment på en bjelke med bare underkantjern. Det er det ærlige
      // svaret fra `derived()`, men `NaN < NaN` er `false`, så hintet forsvant
      // STILLE og så ut som en bestått kontroll. Samme feilform som resten av
      // runden: et manglende svar som leses som et godkjent.
      // Fritt tverrsnitt: A_s,min er NaN av en ANNEN grunn (b_t finnes ikke), og
      // den grunnen skal stå — ikke «ingen strekkarmering», som ville vært usant.
      armWarn.innerHTML = s.sectionType === 'custom'
        ? '<span class="text-amber-200/80">A<sub>s,min</sub> not available for a custom section — '
          + 'the tension-zone width b_t is not defined for an arbitrary polygon</span>'
        : !Number.isFinite(est.As_min)
        ? '<span class="text-amber-200/80">A<sub>s,min</sub> can\'t be checked — '
          + 'no layer is on the tension side for this moment direction</span>'
        : est.As_total < est.As_min
          ? `⚠ below A<sub>s,min</sub> ≈ ${fmtArea(est.As_min)} mm²`
          : '';
    }

    const shInput = $('#sh-input');
    if (shInput) shInput.placeholder = s.sectionType === 'slab' ? 'Ø12 c113 b 31' : '3Ø20 b 50';
    const shHint = $('#sh-hint');
    if (shHint) {
      // `stackedDc`, ikke `suggestedDc`: hjelpeteksten skal vise hva EC2 8.2
      // faktisk gir NESTE lag på kanten (§2.2), ikke bare tallet for et lag
      // uten nabo.
      // ÉN kort linje (to eksempler og veien til resten); hele grammatikken står i
      // `?`-hjelpen, som bygges fra `SHORTHAND_HELP`.
      shHint.innerHTML = s.sectionType === 'slab'
        ? `<span class="font-mono text-slate-400">Ø12 c150 b</span> · <span class="font-mono text-slate-400">+ Ø10 c150 b</span> same row · ` +
          `d<sub>c</sub> omitted = ${fmtNumber(stackedDc(s, 'bottom', 12), 1)} mm 🔒 · <button type="button" data-sh-help class="underline decoration-dotted hover:text-sky-300" title="Show the whole shorthand"><kbd>?</kbd> all shorthand</button>`
        : `<span class="font-mono text-slate-400">4Ø16 b</span> · <span class="font-mono text-slate-400">+ 3Ø12 b</span> same row · ` +
          `d<sub>c</sub> omitted = ${fmtNumber(stackedDc(s, 'bottom', 20), 1)} mm 🔒 · <button type="button" data-sh-help class="underline decoration-dotted hover:text-sky-300" title="Show the whole shorthand"><kbd>?</kbd> all shorthand</button>`;
    }

    const loadSum = $('#load-summary');
    if (loadSum) {
      const active = s.combos.find((c) => c.id === s.activeCombo);
      const n = s.combos.length;
      // `s.direction` finnes ikke lenger (§7) — vises her er den AKTIVE
      // kombinasjonens EGEN retning, avledet fra dens `M_Ed`-fortegn.
      const dir = directionFromTheta(activeComboTheta(s));
      loadSum.innerHTML = `${n} combination${n === 1 ? '' : 's'} · active ` +
        `${esc(active ? (active.name || active.id) : s.activeCombo)} · ${esc(directionLabel(dir))}`;
    }

    // REGEL 1 (§2.6), og den kjøres FØR `renderValidation()` med vilje: står
    // meldingen «α_cc må være større enn 0» i boksen mens feltet den peker på
    // er sammenfoldet, er kalkulatoren en kalkulator som lyver. `openBoxes`
    // kan bare ÅPNE — se der for hvorfor det aldri er lov å lukke.
    openBoxes(boxesForIssues(validate(s)));
    // …og §2.1: felt som skal være ALLTID synlige kan ikke ligge i en lukket
    // boks bare fordi de ble lagt inn utenom UI-et.
    openBoxes(boxesAlwaysOpen(s));
    renderValidation();
    markIssueRows(s);
    renderResult();
    renderBottomBar();
    renderButtons();
    renderEngine();
  }

  /* ---------------------------------------------------------------- *
   * Progressiv avdekking — DOM-siden (§2.6)
   * ---------------------------------------------------------------- */

  /**
   * Hvilke bokser som står åpne lagres i `sessionStorage`, IKKE i `store.js`.
   *
   * `store.js:20` slår fast at lagring er kuttet med vilje, og tilstanden der
   * er MODELLEN — det som havner i payloaden til motoren og i den lagrede
   * fila. Om en boks er foldet ut er en visningspreferanse: den skal ikke bli
   * med i en delt fil, den skal ikke kaste resultatet, og den skal ikke måtte
   * versjoneres i `SCHEMA_VERSION`. `sessionStorage` og ikke `localStorage`
   * fordi preferansen hører til ØKTEN — neste gang er det gjerne et annet snitt.
   */
  const DISCLOSURE_KEY = 'csc:disclosure';

  function readDisclosure() {
    // Privat modus og blokkerte informasjonskapsler KASTER på `sessionStorage`.
    // Et skjema som ikke lar seg fylle ut fordi en visningspreferanse ikke kunne
    // leses ville vært en absurd feil, så all lagring er «best effort».
    try {
      return JSON.parse(sessionStorage.getItem(DISCLOSURE_KEY)) || {};
    } catch {
      return {};
    }
  }

  function writeDisclosure(map) {
    try {
      sessionStorage.setItem(DISCLOSURE_KEY, JSON.stringify(map));
    } catch {
      /* ingen lagring tilgjengelig — boksene oppfører seg som en fersk økt */
    }
  }

  /**
   * AUTOMATIKKEN FÅR BARE ÅPNE, ALDRI LUKKE (§2.6 regel 2).
   *
   * Å lukke en `<details>` som inneholder fokus flytter fokus til `<body>` midt
   * i en Tab — og `render()` kjøres fra hvert eneste felt, altså nettopp mens
   * brukeren tabber. Det er den ENESTE måten avdekkingen kan ødelegge
   * tastaturnavigasjonen på, og derfor finnes det ingen `closeBoxes`.
   *
   * `el.open` settes bare når den er `false`: en tilordning av `true` til en
   * allerede åpen `<details>` fyrer riktignok ingen `toggle`, men en sjekk her
   * er billigere enn å stole på det.
   */
  function openBoxes(ids) {
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el && !el.open) el.open = true;
    }
  }

  /** REGEL 3 (§2.6): avvik fra standarden skal ikke kunne gjemme seg. Kjøres
   *  ved oppstart og etter hver lasting — ikke ved hver opptegning, ellers
   *  ville en boks med et avvik vært umulig å lukke igjen. */
  function revealNonDefaults() {
    openBoxes(boxesForNonDefaults(store.getState()));
  }

  function setupDisclosure() {
    for (const box of DISCLOSURE_BOXES) {
      const el = document.getElementById(box.id);
      if (!el) continue;
      const saved = readDisclosure()[box.id];
      if (typeof saved === 'boolean') el.open = saved;
      // `toggle` og ikke `click` på summary: `<details>` kan også åpnes av
      // tastatur, av «finn på siden» i nettleseren, og av `openBoxes` over.
      // `toggle` er det ene stedet alle de veiene møtes.
      el.addEventListener('toggle', () => {
        const map = readDisclosure();
        map[box.id] = el.open;
        writeDisclosure(map);
      });
    }
    revealNonDefaults();
  }

  /* ---------------------------------------------------------------- *
   * Tastatur
   * ---------------------------------------------------------------- */

  const inField = () => {
    const a = document.activeElement;
    return Boolean(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  };

  /**
   * `<details>`-boksene i én seksjon — eller alle, uten argument.
   *
   * LESER `DISCLOSURE_BOXES`, ikke DOM-en: den lista er allerede den ene
   * kilden til hvilke bokser som er «Advanced» (regel 1 og 3 leser den), og en
   * `document.querySelectorAll('details')` ville i tillegg fanget
   * forutsetningsboksen nederst i resultatseksjonen — som ikke er et
   * inndatafelt og ikke har noe i `E` å gjøre.
   */
  function advancedBoxes(sectionId) {
    const sec = sectionId ? document.getElementById(sectionId) : null;
    return DISCLOSURE_BOXES
      .map((b) => document.getElementById(b.id))
      .filter((el) => el && (!sec || sec.contains(el)));
  }

  /**
   * ALLE ELLER INGEN. Geometriseksjonen har to bokser; vekslet `E` dem hver
   * for seg, ville andre trykk lukket den ene og åpnet den andre, og tredje
   * trykk gitt utgangsstillingen igjen — en bryter uten av-stilling.
   *
   * Lukking flytter fokus til `<summary>` FØRST når fokus står inne i boksen.
   * Regel 2 (§2.6) forbyr AUTOMATIKKEN å lukke, nettopp fordi en lukket
   * `<details>` kaster fokus til `<body>`. Her er det brukeren selv som
   * lukker, men prisen er den samme, og den er betalt med to linjer.
   */
  function toggleBoxes(list) {
    if (!list.length) return;
    const open = list.some((el) => !el.open);
    for (const el of list) {
      if (!open && el.contains(document.activeElement)) {
        const sum = el.querySelector('summary');
        if (sum) sum.focus();
      }
      el.open = open;
    }
  }

  /** Står rapporten åpen? */
  const reportOpen = () => { const r = $('#report-overlay'); return Boolean(r && !r.hidden); };

  /** SAMME DØR SOM MUSEKLIKKET. `main.js` eier lukkingen av rapporten; et
   *  `overlay.hidden = true` her ville vært en andre kilde til den samme
   *  tilstandsovergangen, og den ville sluttet å følge med den dagen lukkingen
   *  fikk noe mer å gjøre. */
  const closeReport = () => $('#report-close')?.click();


  /** Overlegget som ligger øverst nå, eller `null`. `Escape` lukker ETT om
   *  gangen: rapporten kan stå åpen bak hjelpelista. */
  function topOverlay() {
    // HINTET LIGGER ØVERST, og det er gratis: `Escape` har allerede en lytter,
    // og et låst hint er det siste brukeren åpnet. Sto sjekken lenger ned,
    // ville Escape lukket rapporten UNDER en hint som ble stående igjen og
    // pekte på et merke som ikke lenger var på skjermen. En fjerde
    // tastelytter ville dessuten vært en andre kilde til «hva lukker hva».
    if (hints.isOpen()) return hints.close;
    const help = $('#help');
    if (help && !help.classList.contains('hidden')) return () => help.classList.add('hidden');
    return reportOpen() ? closeReport : null;
  }

  /** Handlingene, slått opp på navn. Tabellen `SHORTCUTS` sier HVILKEN tast;
   *  denne sier HVA den gjør. Ingen tast er skrevet her. */
  const ACTIONS = {
    calc: () => onCalculate(),
    runAll: () => {
      // «Kjør alle» er en analyse som alle andre (`RUN_ALL` i `ANALYSES`), og
      // den er ALLTID lovlig. Samme tre linjer som chippen gjør — velg, kast
      // det gamle svaret, tegn — og så kjør.
      if (store.getState().analysis !== RUN_ALL) {
        store.setState({ analysis: RUN_ALL });
        invalidate();
        render();
      }
      onCalculate();
    },
    duplicate: () => duplicateLast(),
    advancedAll: () => toggleBoxes(advancedBoxes()),
    toggleAdvanced: () => toggleBoxes(advancedBoxes(visibleSection)),
    closeOverlay: () => { const close = topOverlay(); if (close) close(); },
    focusShorthand: () => {
      const f = $('#sh-input');
      if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); }
    },
    focusSection: () => {
      // Overgangen fra mus til tastatur: man har rullet dit med musa, og vil
      // skrive. Bare ekte inndatafelt teller — en knapp er ikke noe å skrive i,
      // og `F` i resultatseksjonen skal derfor ikke flytte fokus i det hele
      // tatt framfor å lande på «Print».
      const sec = document.getElementById(visibleSection);
      const f = sec && sec.querySelector('input:not([readonly]):not([disabled]), select:not([disabled]), textarea:not([readonly])');
      if (f) f.focus();
    },
    toggleType: () => {
      // EN SYKLING OVER EN LISTE, ikke en if/else (§2.3). Lista er segmentets
      // egne knapper — den SAMME lista musa klikker i. Kommer T-tverrsnittet
      // veikartet lover, får det tasten sin av å finnes i markupen, og ingen
      // her må huske å utvide en `if`.
      //
      // Og `.click()` framfor `store.setSectionType(...)`: knappens egen
      // handler nullstiller også radeditoren (`editing = null`). Den gamle
      // `B`/`P`-koden gjorde det IKKE, så en åpen radeditor ble stående igjen
      // over et tverrsnittsbytte som hadde skrevet om alle lagene under den.
      const btns = $$('#type-seg button[data-v]');
      if (!btns.length) return;
      const cur = btns.findIndex((b) => b.dataset.v === store.getState().sectionType);
      btns[(cur + 1) % btns.length].click();
    },
    toggleReport: () => { if (reportOpen()) closeReport(); else onReport(); },
    help: () => $('#help')?.classList.toggle('hidden'),
    analysis: (hit) => {
      const entry = ANALYSES[hit.index];
      if (!entry) return;
      // Samme dør som chippen (§2): tast `1` skal IKKE kunne sette
      // `analysis: 'bending'` når en kombinasjon har aksialkraft. Uten denne
      // sjekken var snarveien den ANDRE veien inn regelen ellers glemte å
      // stenge.
      if (allowedAnalyses(store.getState()).concat(RUN_ALL).includes(entry[0])) {
        store.setState({ analysis: entry[0] }); invalidate(); render();
      }
    },
  };

  /* -- Hurtigtastmerker: hold Alt, se tastene ------------------------ */

  /** Hvor lenge `Alt` må holdes. Kort nok til å føles umiddelbart, langt nok
   *  til at `Alt+D` og `Alt+Tab` ikke blinker merker på skjermen. */
  const KEYTIP_HOLD_MS = 300;
  let keyTipTimer = null;
  let keyTipsOn = false;

  /**
   * Merkene leser `SHORTCUTS`. Det er hele poenget med dem: står tasten i
   * tabellen, står den på kontrollen, og en snarvei kan ikke bli udokumentert.
   *
   * MERKET HENGES PÅ FORELDEREN til et `<input>`/`<select>`: `::after` finnes
   * ikke på erstattede elementer, så et merke på selve feltet ville vært
   * usynlig — den tause varianten av å ikke ha merket i det hele tatt.
   *
   * En DEAKTIVERT kontroll får ikke merke. Et merke er et løfte om at tasten
   * virker, og på en grå chip ville løftet vært falskt.
   */
  function showKeyTips() {
    for (const s of SHORTCUTS) {
      if (!s.mark) continue;
      const key = markKey(s);
      if (!key) continue;
      const el = $(s.mark);
      if (!el || el.disabled) continue;
      const host = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? el.parentElement : el;
      if (host) host.setAttribute('data-key', key);
    }
    keyTipsOn = true;
  }

  /** Ryddes på `keyup` OG på `window.blur` — uten den siste henger merkene
   *  igjen etter `Alt+Tab`, fordi `keyup` for Alt da aldri kommer til sida. */
  function hideKeyTips() {
    if (keyTipTimer !== null) { clearTimeout(keyTipTimer); keyTipTimer = null; }
    if (!keyTipsOn) return;
    for (const el of $$('[data-key]')) el.removeAttribute('data-key');
    keyTipsOn = false;
  }

  /* -- Hjelpelista og hintene på knappene ---------------------------- */

  /**
   * Hjelpeoverlegget BYGGES av `SHORTCUTS`, det skrives ikke i `index.html`.
   * Den håndskrevne tabellen der lovet `B`/`P` lenge etter at tastene var
   * omdiskutert, og tidde om `Alt+E` — en hjelpetekst er den eneste
   * dokumentasjonen ingen test leser, med mindre den er avledet.
   */
  function renderHelp() {
    const sh = $('#help-shorthand');
    if (sh) {
      sh.innerHTML = SHORTHAND_HELP.map((r) => `<tr><td class="whitespace-nowrap align-top font-mono text-sky-300">${esc(r.line)}</td>`
        + `<td class="text-slate-300">${esc(r.help)}</td></tr>`).join('');
    }
    const body = $('#help-rows');
    if (!body) return;
    body.innerHTML = shortcutHelpRows().map((r) => {
      const keys = r.keys
        .map((k) => k.map((n) => `<kbd>${esc(n)}</kbd>`).join(' '))
        .join(' <span class="text-slate-600">/</span> ');
      return `<tr><td class="whitespace-nowrap align-top">${keys}</td>` +
             `<td class="text-slate-300">${esc(r.help)}</td></tr>`;
    }).join('');
  }

  /** De faste hintene på knappene («⌃Space» i bunnlinja) fylles fra samme
   *  tabell. Sto de i markupen, ville de vært en tredje kilde til tasten. */
  function renderShortcutHints() {
    for (const s of SHORTCUTS) {
      if (!s.kbd) continue;
      const el = $(s.kbd);
      if (el) el.textContent = comboShort(hintCombo(s));
    }
  }

  function setupKeyboard() {
    renderHelp();
    renderShortcutHints();

    document.addEventListener('keydown', (e) => {
      // Geometrieditoren (#93) eier tastaturet mens den er åpen.
      if (cadOverlay.isOpen()) return;
      // `Alt` alene: hold den, og merkene kommer. `e.repeat` filtrerer bort
      // autogjentakelsen — uten den ville timeren blitt satt på nytt for hvert
      // gjentatte keydown og merkene aldri kommet.
      if (e.key === 'Alt' && !e.ctrlKey) {
        if (!e.repeat && !keyTipsOn && keyTipTimer === null) {
          keyTipTimer = setTimeout(() => { keyTipTimer = null; showKeyTips(); }, KEYTIP_HOLD_MS);
        }
        return;
      }

      const hit = shortcutFor(e, { inField: inField() });
      if (!hit) return;
      // `preventDefault()` på ALT som treffer: det er dette som holder
      // `Alt+Mellomrom` unna Windows' vindusmeny, og `Mellomrom` unna å rulle
      // sida. Ligger den bare på noen av grenene, er forskjellen usynlig helt
      // til den ene tasten som manglet den gjør noe annet enn den lover.
      e.preventDefault();
      hideKeyTips();
      const run = ACTIONS[hit.action];
      if (run) run(hit);
    });

    // EN NEDTREKKSLISTE MED FOKUS (sluttrunden): Chrome lar `<select>` ta mellomrom selv
    // (lista åpnes), også med Ctrl, før hendelsen når `document`. MÅLT før: velg et
    // eksempel i «Examples», trykk Ctrl+Space — ingenting ble regnet. Her fanges
    // hurtigtastene MED modifikator i fangstfasen, før lista får tasten. Bare de: en
    // tast uten modifikator er listas egen (piltaster, bokstavsøk).
    window.addEventListener('keydown', (e) => {
      if (cadOverlay.isOpen()) return;
      if (!(e.target && e.target.tagName === 'SELECT')) return;
      if (!(e.ctrlKey || e.metaKey || e.altKey)) return;
      const hit = shortcutFor(e, { inField: true });
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      hideKeyTips();
      const run = ACTIONS[hit.action];
      if (run) run(hit);
    }, true);

    document.addEventListener('keyup', (e) => {
      if (e.key === 'Alt' || !e.altKey) hideKeyTips();
    });
    window.addEventListener('blur', hideKeyTips);
  }

  /* ---------------------------------------------------------------- *
   * Oppstart
   * ---------------------------------------------------------------- */

  function setupButtons() {
    const run = $('#btn-run-bar');
    if (run) run.onclick = () => onCalculate();
    const cancel = $('#btn-cancel-bar');
    if (cancel) cancel.onclick = () => onCancel();
    // Merket er en snarvei TIL forklaringen, ikke forklaringen selv.
    const issues = $('#bar-issues');
    if (issues) issues.onclick = () => scrollToValidation();
    const report = $('#btn-report');
    if (report) report.onclick = () => onReport();
    const help = $('#btn-help');
    if (help) help.onclick = () => $('#help')?.classList.toggle('hidden');
    const helpClose = $('#help-close');
    if (helpClose) helpClose.onclick = () => $('#help')?.classList.add('hidden');
    const helpBg = $('#help');
    if (helpBg) helpBg.onclick = (e) => { if (e.target === helpBg) helpBg.classList.add('hidden'); };
  }

  function setupNav() {
    /**
     * SEKSJONSANKRENE MÅ IKKE FÅ OVERSKRIVE EN DELT LENKE.
     *
     * Navigasjonen er `<a href="#s-mat">` … `#s-res`, og ett klikk ville skrevet
     * `#s-geo` over `#d1.…` — trykk F5 etterpå, og snittet er borte. Det er en
     * lenke som slutter å virke fordi man BRUKTE sida den peker på.
     *
     * Løsningen er ÉN DELEGERT LYTTER, ikke seks: `render()` bygger radlister
     * med `innerHTML`, og selv om navlenkene er statiske i dag, er «én lytter
     * i oppsettet» regelen i denne fila.
     *
     * OG DEN ER NOK, fordi lysmerket settes av IntersectionObserver-en under —
     * ikke av hashen. Ruller vi selv med `scrollIntoView`, gjør observatøren
     * nøyaktig det den ellers ville gjort.
     *
     * BARE VENSTREKLIKK UTEN MODIFIKATORTASTER. Ctrl/⌘-klikk og midtklikk
     * åpner i ny fane, og et `preventDefault()` der ville drept en helt vanlig
     * nettleserhandling for å beskytte en hash som uansett følger med over.
     */
    document.querySelector('nav')?.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target.closest?.('a.navlink');
      if (!link) return;
      const target = document.getElementById(link.getAttribute('href').slice(1));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ block: 'start' });
    });

    if (!('IntersectionObserver' in window)) return;
    // `s-calc` er borte (seksjon 6 slettet). Lista må følge navigasjonen i
    // `index.html`: en id som ikke finnes gir ingen feil, bare en lenke som
    // aldri lyser opp — den tause varianten.
    const ids = ['s-mat', 's-geo', 's-arm', 's-last', 's-ana', 's-res'];

    /**
     * ÉN OBSERVATØR OVER ALLE SEKSJONENE, og svaret er den ØVERSTE som er i
     * båndet.
     *
     * Før var det seks observatører, én per seksjon, og hver av dem skrev
     * navlenkene når NETTOPP DEN krysset inn. Vinneren var altså «den som
     * fyrte sist», og båndet (110 px til 45 % av høyden ≈ 300 px) rommer to
     * seksjoner om gangen. MÅLT i nettleseren, 1440×900, rulling gjennom alle
     * seks og tilbake: 5 av 11 stillinger lyste på feil lenke, og ved oppstart
     * — med brukeren øverst på sida — lyste «2 Geometry».
     *
     * Verre: en seksjon som ALLEREDE krysser og fortsetter å gjøre det, får
     * ingen ny hendelse. Rullet man til en slik seksjon, ble svaret stående
     * på den forrige uten at noe skjedde.
     *
     * Det var til å leve med så lenge svaret bare farget en lenke. Fra nå av
     * er det svaret `F` og `E` handler på — «fokuser første felt i seksjonen
     * du ser på» som lander i en annen seksjon er ikke en unøyaktighet, det er
     * en snarvei som gjør noe annet enn den sier. Derfor ett sett, én
     * avgjørelse, og en regel som ikke avhenger av rekkefølgen hendelsene kom
     * i: dokumentrekkefølgen.
     */
    const inView = new Set();
    const obs = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) inView.add(en.target.id);
        else inView.delete(en.target.id);
      }
      // Ingen seksjon i båndet (man ruller mellom to): BEHOLD forrige svar.
      // Et tomt svar ville gjort både navlenkene og `F` blinde i mellomrommet.
      //
      // ÉN KJENT BEGRENSNING, MÅLT: nederst på sida (scrollY = maks) kan de to
      // siste seksjonene ikke nå opp i båndet i det hele tatt, og svaret blir
      // stående på «4 Loads» enda man ser på resultatet. Å rette det krever en
      // rulle-lytter i tillegg til observatøren — altså en ANDRE kilde til det
      // samme spørsmålet, som er nøyaktig feilformen denne funksjonen nettopp
      // ble kvitt. Den dagen seksjonene får mer innhold under seg, forsvinner
      // tilfellet av seg selv.
      const id = ids.find((i) => inView.has(i));
      if (!id) return;
      visibleSection = id;
      $$('.navlink').forEach((a) => { a.dataset.on = String(a.getAttribute('href') === `#${id}`); });
    }, { rootMargin: '-110px 0px -55% 0px', threshold: 0 });

    for (const id of ids) {
      const node = document.getElementById(id);
      if (node) obs.observe(node);
    }
  }

  return {
    /** Kobler opp alt som bindes én gang. */
    mount() {
      setupFields();
      setupShorthand();
      setupDeferredRender();
      setupValidationLinks();
      setupShear();
      setupCombos();
      setupDocIO();
      setupShare();
      setupButtons();
      setupKeyboard();
      setupNav();
      // FØR `render()`: `setupDisclosure` leser den lagrede stillingen og
      // åpner det som avviker fra standarden. Kjørte den etterpå, ville
      // boksene stått feil gjennom den første opptegningen.
      setupDisclosure();
      // Pekerboblene henges på resultatseksjonen én gang. Figurene byttes ut
      // ved hver beregning, men lytteren sitter over dem og overlever det.
      attachChartTips(document.getElementById('s-res'));
      // PÅ `document.body`, ikke på hver seksjon. Merkene står i statisk
      // markup i dag, men et merke inne i en radliste ville dødd ved neste
      // `innerHTML` hvis lytteren satt lenger inn — og «klikk utenfor lukker»
      // krever uansett at klikk hvor som helst på sida når fram hit.
      setupRowFieldSelect();
      setupResultView();
      hints = attachHints(document.body, HINTS);
      render();
    },
    render,
    renderEngine,
    /**
     * Et dokument inn i staten — fra en fil eller fra en delt lenke. `main.js`
     * bruker den for `#d1.…` i adressa ved oppstart, slik at en lenke går
     * NØYAKTIG samme vei som «Load JSON», `revealNonDefaults()` inkludert.
     */
    applyDocument,
    /** Armerer den ENE oppryddingen av hashen — se `armHashClear`. `main.js`
     *  kaller den etter at en delt lenke er lastet: hashen skal STÅ til
     *  brukeren endrer noe (en delt lenke skal tåle F5), og forsvinne da. */
    armHashClear,
    /** Ruller til valideringsboksen. `main.js` bruker den når `validate()`
     *  stoppet kjøringen — boksen flyttet med seksjon 6, og et hardkodet
     *  `#s-calc` i `main.js` ville bare rullet til ingenting. */
    scrollToValidation,
    /** Beregningen er i gang / ferdig — styrer «Beregn» og «Avbryt». */
    setBusy(value) {
      busy = Boolean(value);
      renderButtons();
    },
  };
}
