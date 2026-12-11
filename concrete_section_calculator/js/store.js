/**
 * store.js — tilstanden (plan §4.1) med subscribe/notify.
 *
 * HVORFOR EN STORE OG IKKE BARE ET OBJEKT
 * Tre ting skal reagere på hver eneste endring: tverrsnittstegningen (som
 * oppdateres LIVE uten motor, plan §7), de avledede gråtallene i
 * armeringstabellen, og «Beregn»-knappens tilstand. Uten ett varslingspunkt
 * måtte hver av dem kalles for hånd fra hvert felt, og den som ble glemt ville
 * bare tegnet noe gammelt — uten feilmelding.
 *
 * INVARIANTEN SOM BESKYTTES HER
 * Tilstanden er FLAT og serialiserbar (bare tall, strenger, lister). Ingen
 * DOM-noder, ingen funksjoner, ingen klasser. Det er det som gjør at
 * `payload.js` kan være en ren funksjon av `state`, og at `setInputs`/
 * `getInputs` i arbeidsflyt-API-et (plan §9) kan være en ren kopi.
 *
 * `state.result` er det ENESTE feltet motoren skriver til. Alt annet eies av
 * brukeren.
 *
 * Lagring/serialisering til localStorage er bevisst KUTTET (plan §1.2) — ingen
 * akseptkriterium, ingen UI-affordanse. Ikke legg det inn «mens du er i gang».
 *
 * DOM-fri og ren (plan §2.3 punkt 2): ingen `document`, ingen `window`,
 * ingen `localStorage`.
 */

import { SCHEMA_VERSION } from './meta.js';
import {
  createCombo, createLayer, createStirrup, DEFAULT_STIRRUP_DIA, spacingLayerToBars,
  COMBO_TYPES, recomputeAutoDc, stackedDc, stirrupCoverDia, stirrupSideDia,
  autoComboName,
  isAutoComboName,
  barArea, layerArea, layerRows, normaliseRowFields,
} from './rebar.js';
import { allowedAnalyses, barGeometry, derived, SLAB_WIDTH } from './section.js';
import { normalizePolygon, polygonBounds, rectanglePolygon } from './polygon.js';
import {
  CEMENT_CLASSES, CREEP_DEFAULTS, EXPOSURE_CLASSES, PRESTRESS_STAGE_DEFAULTS, SLS_DEFAULTS,
} from './materials.js';

/**
 * «Kjør alle» (endringsrunde 5 §D). Er ALLTID lovlig: den kjører nettopp de
 * analysene `allowedAnalyses` slipper gjennom, så auto-N–M-regelen (§2) kan
 * ikke brytes av å velge den.
 *
 * ⚠ REGELEN BOR EGENTLIG I `section.js:allowedAnalyses`, som er den ENE kilden
 * til hvilke analyser som er lovlige. Den fila eies av en annen arbeidsstrøm
 * denne runden, så unntaket står her og i `ui.js` inntil `'all'` kan legges
 * inn der. Til da vil `serialize.js` ikke kjenne verdien heller — den
 * normaliserer riktignok bare `'bending'`, så en lagret fil runder likevel
 * tilbake uendret.
 */
export const RUN_ALL = 'all';

/**
 * «Envelope» som verdi for `state.resultView`. SAMME streng som `results.js`
 * eksporterer som `RESULT_VIEW_ENVELOPE`, skrevet av her av nøyaktig samme grunn
 * som `RUN_ALL` er skrevet av DER: `results.js` skal bare avhenge av
 * `materials.js`, og `store.js` skal ikke dra formateringslaget inn i
 * tilstandslaget. Duplikatet er låst av en test som importerer begge og påstår
 * at de er like.
 */
export const RESULT_VIEW = 'envelope';

/*
 * Standardoverdekningen og standard bøylediameter STÅR ETT STED. `dc` for
 * standardlaget sto tidligere som `35 + 8 + 10` — en tredje kopi av de samme
 * tallene, og da bøylediameteren ble endret til 12 mm ble jernene stående
 * igjen på en overdekning ingen bøyle lenger har. Regnestykket er
 * `suggestedDc` sitt: cover + bøylediameter + dia/2.
 */
const DEFAULT_COVER = 35;
// `DEFAULT_STIRRUP_DIA` importeres fra `rebar.js`: bøyla finnes bare ett sted nå,
// og konstanten hører hjemme hos fabrikken som lager raden.

/*
 * Platas standardhøyde. Bjelkens står i `defaultState().geometry.h`, men plata
 * hadde ingen hjemplass i det hele tatt — den ARVET bjelkens 600 ved typebytte,
 * og en 1000×600 «plate» er et dekke ingen har bygget. 200 mm er en svært
 * vanlig dekketykkelse, og det er tykkelsen regresjonsfixturene
 * `payload-slab-1000x200*.json` allerede er målt med, så standarden og
 * regresjonsgrunnlaget kommer i takt.
 *
 * Bredden har ingen konstant her med vilje: den er `SLAB_WIDTH` i `section.js`,
 * som er den ene kilden `sectionWidth` og `enforceSlabWidth` begge leser.
 */
const DEFAULT_SLAB_HEIGHT = 200;

/**
 * Standardbøylerada. Bygges ikke gjennom `createStirrup`, fordi den trenger en
 * `state` som ennå ikke finnes når `defaultState()` kjører — og fordi de to
 * ville vært to kilder til den samme raden. `createStirrup` bruker de samme
 * konstantene.
 */
function defaultStirrup() {
  return { id: 'S1', dia: DEFAULT_STIRRUP_DIA, spacing: 150, legs: 2, fywk: 500, alpha: 90 };
}

/**
 * Standardtilstand. Tallene er norsk praksis: α_cc = 0,85 (NA), γ_c = 1,5,
 * γ_s = 1,15, B500NC med k = 1,08 og ε_uk = 7,5 %.
 *
 * MERK at regresjonsgrunnlaget i plan §3.6 er målt med α_cc = 1,0. Fixturene
 * bærer derfor 1,0, ikke standarden her — det er ikke en uoverensstemmelse,
 * det er to ulike inndatasett.
 */
export function defaultState() {
  return {
    schema: SCHEMA_VERSION,
    sectionType: 'beam',
    geometry: { b: 300, h: 600 },
    concrete: {
      fck: 30,
      gamma_c: 1.5,
      alpha_cc: 0.85,
      law: 'parabolarectangle',
    },
    steel: {
      fyk: 500,
      Es: 200000,
      k: 1.08,
      epsuk: 0.075,
      gamma_eps: 0.9,
      gamma_s: 1.15,
      law: 'elasticperfectlyplastic',
    },
    cover: DEFAULT_COVER,
    cover_side: DEFAULT_COVER,
    // EC2 8.2(2). k1/k2 er NA-parametere (anbefalt 1 og 5); d_g er ikke det,
    // men inngår i samme formel. 16 mm er vanlig, 8/22/32 forekommer.
    spacing: { k1: 1.0, k2: 5.0, d_g: 16 },
    layers: [
      { id: 'L1', mode: 'bars', dia: 20, count: 3, edge: 'bottom',
        dc: DEFAULT_COVER + DEFAULT_STIRRUP_DIA + 20 / 2, dc_auto: true },
    ],
    // kN, kNm og kN. TRYKK er NEGATIV N. `M_Ed` er SIGNERT etter
    // `structuralcodes` sin egen konvensjon: sagging er NEGATIV, IKKE norsk
    // praksis (endringsrunde 4 §1). `direction` finnes ikke lenger — retningen
    // ER fortegnet, se `section.js:thetaFor`. `V_Ed` er en STØRRELSE: fortegnet
    // på skjærkraften betyr ingenting for kapasiteten (§4.1c).
    combos: [{ id: 'C1', name: 'ULS 1', type: 'uls', N_Ed: 0, M_Ed: 0, V_Ed: 0 }],
    activeCombo: 'C1',
    // HVILKEN RAD SEKSJON 6 VISER. `'envelope'` er verste av alle
    // kombinasjonene, per grensetilstand hver for seg — standardsvaret, fordi
    // det er slik man ser med én gang om snittet holder. En id her viser den
    // ene raden alene.
    //
    // IKKE det samme som `activeCombo`, som er raden MOTOREN regner
    // moment–krumning for. Den må være én konkret rad (en kurve har ingen
    // envelope) og er en del av payloaden; denne er ren visning og når aldri
    // motoren.
    resultView: RESULT_VIEW,
    analysis: 'bending',
    // Skjær (endringsrunde 4 §3.4). Tom `stirrups`-liste = ingen
    // skjærarmering ⇒ V_Rd,c-veien — standard for både plate og en fersk
    // bjelke, helt til brukeren legger inn bøyler. `strut_angle_deg`, IKKE
    // `theta`: det navnet betyr bøyeretning i radianer overalt ellers i denne
    // kodebasen, og en strøket 45 ville lest som feltmoment uten feilmelding.
    //
    // Bøylediameteren finnes BARE her. Lista forblir en LISTE selv om UI-et
    // i v1 bare tilbyr én rad: veikartet lover flere soner, og radformen skal
    // ikke låses til nøyaktig én.
    // BJELKEN HAR EN BØYLERAD FRA START. EC2 9.2.2 krever
    // minimumsskjærarmering i bjelker, så en bjelke uten bøyler er en tilstand
    // som ikke finnes i virkeligheten — og det var nettopp derfor
    // `stirrup_dia` sto som et eget felt i geometripanelet: for å beskrive en
    // bøyle før raden fantes. Nå finnes raden, og bøyla har ÉN kilde.
    // Plata får ingen rad; `stirrupCoverDia` gir da 0, som er riktig.
    shear: { strut_angle_deg: 45, z_factor: 0.9, stirrups: [defaultStirrup()] },
    // Det finnes BEVISST ingen `options.integrator`: marin er hardkodet i
    // `payload.js`, og `fiber` er kuttet med begrunnelse i plan §1.2.
    options: { subtract_bar_area: false, mc_pre_yield: 10, mc_post_yield: 10 },
    // SLS (concrete_section_calculator-sls.md §5). `exposure_class: null` og
    // `w_max_override: null` er BEVISST: uten en valgt klasse finnes ingen
    // anbefalt grense, og vi finner ALDRI på en — en ubesvart kontroll med en
    // grunn er tryggere enn en stille gjetning. `phi_ef = 2,0` er en INNDATA
    // med en fornuftig standard, på linje med `gamma_c`/`alpha_cc` over — ikke
    // en avledning (§5). De tre faktorene er EC2 7.2(2)/(3)/(5).
    // De fire tallene kommer fra `SLS_DEFAULTS` (materials.js) og står ikke
    // skrevet ut her: standarden og gjenopprettingen i `enforceSlsParams`
    // skal ALDRI kunne bli to ulike tall.
    sls: {
      exposure_class: null,
      w_max_override: null,
      // `phi_ef: null` betyr UTLED, ikke «mangler». Tallet kommer av
      // krypinndataene under, gjennom `resolveCreep` (materials.js). Skriver
      // brukeren et eget tall her, vinner det — og en gammel lagret fil, som
      // bærer `phi_ef: 2.0` fra den gang tallet var fast, blir dermed lest som
      // en overstyring på 2,0 og gir NØYAKTIG samme svar som den gjorde da.
      phi_ef: null,
      h0_override: null,
      ...CREEP_DEFAULTS,
      // STADIUM II PÅ FORESPØRSEL. Et snitt som ikke risser av lasten alene kan
      // likevel risse — svinn, fastholding og temperatur ligger ikke i `M_Ed`.
      // Haken lar brukeren spørre «hvilken rissvidde ville jeg fått da» uten å
      // måtte dikte opp et større moment, som ville flyttet ALLE tallene.
      assume_cracked: false,
      sigma_c_char_factor: SLS_DEFAULTS.sigma_c_char_factor,
      sigma_c_qp_factor: SLS_DEFAULTS.sigma_c_qp_factor,
      sigma_s_char_factor: SLS_DEFAULTS.sigma_s_char_factor,
    },
    doc: { project: '', title: '', author: '', date: '', note: '' },
    // FORSPENNING (sak #84): stegdataene. Brukes BARE når et lag har `prestress`;
    // uten spennlag når ingenting herfra payloaden, og svaret er det samme som før.
    prestress: { ...PRESTRESS_STAGE_DEFAULTS },
    /*
     * BJELKEN OG PLATA ER TO UAVHENGIGE SNITT (runde 8 §1).
     *
     * `state.geometry`/`layers`/`shear`/`cover`/`cover_side`
     * beskriver ALLTID det AKTIVE snittet, med nøyaktig samme betydning som
     * før. Det er derfor `payload.js`, `report.js`, `section-draw.js` og de 14
     * rå leserne av `geometry.b`/`geometry.h` ikke måtte røres: de ser fortsatt
     * én geometri. `sectionWidth` er fortsatt den ene porten.
     *
     * Her ligger det INAKTIVE snittet, urørt til brukeren kommer tilbake til
     * det. Før dette var geometrien delt: `setSectionType` satte `b = 1000` på
     * vei inn til plata og rørte den ikke på vei ut, så bjelkens 300 kom aldri
     * tilbake, og høyden lakk begge veier. Lagene ble konvertert destruktivt
     * (målt: 5 jern ble til 3), og bøylene fulgte med over på plata der de
     * ikke hører hjemme og forskjøv platas `dc` med 12 mm.
     *
     * NØYAKTIG ÉN AV DE TRE ER LEVENDE: den typen som er aktiv, står i
     * toppnivåfeltene og har `null` her. To kopier av samme snitt ville vært
     * to kilder til samme tall — den feilformen denne modulen har blitt bitt
     * av i hver eneste runde.
     *
     * Stashet når ALDRI motoren: `payload.js` bygger fra det aktive snittet.
     */
    stash: { beam: null, slab: null, custom: null },
    result: null,
  };
}

/**
 * Den TYPEN tilstanden er, klemt til de tre lovlige. Alt annet enn `'slab'` og
 * `'custom'` er en bjelke — samme regel som før det frie tverrsnittet kom til.
 */
function sectionKind(type) {
  return type === 'slab' || type === 'custom' ? type : 'beam';
}

/** Dyp kopi av geometrien: polygonets ringer er arrays, og skal ikke deles mellom tilstander. */
function cloneGeometry(g) {
  if (!g || typeof g !== 'object') return g;
  const out = { ...g };
  if (Array.isArray(g.outer)) out.outer = g.outer.map((p) => [p[0], p[1]]);
  if (Array.isArray(g.holes)) out.holes = g.holes.map((ring) => ring.map((p) => [p[0], p[1]]));
  return out;
}

/**
 * Standardsnittet for et FERSKT fritt tverrsnitt: bjelkens 300 × 600 som polygon. Ikke
 * tomt, fordi en tom figur og en feilmelding er et dårlig førsteinntrykk av en funksjon
 * — og fordi rektangelet gir NØYAKTIG bjelkens M_Rd (akseptkriteriet), så brukeren ser
 * at de to veiene er enige før hen laster sitt eget snitt. `bw = 300` er rektangelets
 * EGEN stegbredde; den nullstilles når et nytt polygon lastes inn (`setCustomPolygon`).
 */
function defaultCustomGeometry() {
  const d = defaultState().geometry;
  return { ...rectanglePolygon(d.b, d.h), b: d.b, h: d.h, bw: d.b };
}

/**
 * Feltene som utgjør ETT tverrsnitt, kopiert ut av (eller inn i) tilstanden.
 * Alt som IKKE står her — materialer, lastkombinasjoner, EC2-parameterne i
 * `spacing`, `analysis`, `options`, `doc` — beskriver oppgaven og ikke snittet,
 * og skal derfor være felles for bjelke og plate. `spacing` er det som er
 * lettest å ta feil på: k1/k2/d_g er NA-parametere for betongen på byggeplassen,
 * ikke en egenskap ved snittformen.
 *
 * Kopiene er DYPE på samme nivåer som `cloneState`, slik at et stashet snitt
 * ikke kan deles med den aktive tilstanden. Deles `layers`-arrayen, ville
 * `applyAutoDc` på det aktive snittet flyttet jernene i det parkerte også.
 *
 * FELT SOM IKKE FINNES, FINNES IKKE ETTERPÅ HELLER. Funksjonen fyller ikke inn
 * standardverdier, og den finner ikke på `cover: undefined` for et stash som
 * mangler `cover`. Gjorde den det, ville `setSectionType` ikke lenger kunne se
 * forskjell på «fila sa ingenting» og «fila sa dette», og et halvt stash fra en
 * håndredigert fil ville blitt gjenopprettet med hull i stedet for standarder.
 * Tilstanden fra `defaultState`/`cloneState` har alltid alle seks, så et snitt
 * VI parkerer blir like fullt komplett.
 *
 * Ukjente felt tas IKKE med: et stash kommer fra en fil, og `fromDocument`
 * renser ikke innmaten i `stash`. Uten silen her ville et fremmed felt blitt
 * spredt rett inn i toppnivåtilstanden ved neste typebytte.
 *
 * Lista over feltene står ETT sted: her. En `SECTION_KEYS`-array ved siden av
 * ville vært en andre kilde til den samme lista, og den som ble glemt ville
 * lekket stille.
 */
function captureSection(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  if (s.geometry) out.geometry = cloneGeometry(s.geometry);
  if (Array.isArray(s.layers)) out.layers = s.layers.map((l) => ({ ...l }));
  if (s.shear) out.shear = { ...s.shear, stirrups: (s.shear.stirrups || []).map(cloneStirrup) };
  for (const key of ['cover', 'cover_side']) {
    if (key in s) out[key] = s[key];
  }
  return out;
}

/** Én bøylerad kopiert. `leg_y` (v6) er en liste og skal ikke deles mellom tilstander. */
function cloneStirrup(st) {
  return Array.isArray(st?.leg_y) ? { ...st, leg_y: st.leg_y.slice() } : { ...st };
}

/**
 * Tar laget `id` ut av raden det deler (v6 §1.1) — før det slettes, eller når
 * det flyttes til den andre kanten. Lagene som er igjen i raden SKAL forbli én
 * rad: de skrives om til kanonisk form, første gjenværende lag (i
 * `layers`-rekkefølge) uten `row_with` og de andre pekende på det. Å bare
 * slette pekerne til laget ville delt raden i to, og å peke dem videre kan gi
 * ring. En peker til laget fra et lag UTENFOR raden (en ugyldig peker) fjernes.
 */
function detachFromRow(layers, id) {
  const row = layerRows(layers).find((r) => r.layers.some((l) => l.id === id));
  const rest = row ? row.layers.filter((l) => l.id !== id).map((l) => l.id) : [];
  const drop = (l) => {
    const { row_with: _gone, ...o } = l;
    return o;
  };
  return layers.map((l) => {
    if (l.id === id) return drop(l);
    if (rest.length > 1 && rest.includes(l.id)) return l.id === rest[0] ? drop(l) : { ...l, row_with: rest[0] };
    if (rest.length === 1 && l.id === rest[0]) return drop(l);
    return l.row_with === id ? drop(l) : l;
  });
}

/**
 * Er den parkerte bjelken nøyaktig standardbjelken, slik `defaultState()` lager den?
 * Id-ene ses bort fra (løpenumrene kan ha gått), og `dc` regnes med tilstandens
 * egne EC2 8.2-parametere, som er felles for snittene.
 */
function isUntouchedDefaultBeam(beam, s = {}) {
  const d = defaultState();
  const fresh = captureSection({ ...d, spacing: s.spacing || d.spacing });
  fresh.layers = recomputeAutoDc({ ...d, spacing: s.spacing || d.spacing });
  const strip = (sec) => JSON.stringify({
    geometry: sec.geometry,
    cover: sec.cover,
    cover_side: sec.cover_side,
    layers: (sec.layers || []).map(({ id: _id, ...l }) => l),
    stirrups: ((sec.shear || {}).stirrups || []).map(({ id: _id, ...st }) => st),
    shear: { ...(sec.shear || {}), stirrups: undefined },
  });
  return strip(captureSection(beam)) === strip(fresh);
}

/** `stash` med begge halvdelene kopiert — se `captureSection`. */
function cloneStash(stash) {
  const src = stash || {};
  return {
    beam: captureSection(src.beam),
    slab: captureSection(src.slab),
    custom: captureSection(src.custom),
  };
}

/**
 * Et FERSKT snitt av `type`, for første gang brukeren går dit (eller etter at
 * en fil uten stash er lastet). Bjelken ER standardtilstanden; plata er den
 * samme med `SLAB_WIDTH × DEFAULT_SLAB_HEIGHT` og uten bøyler.
 *
 * Laget lages gjennom `createLayer`, ikke skrevet ut for hånd: den fabrikken
 * vet allerede at plata regnes som `Ø c/c s` og bjelken som `antall × Ø`, og
 * den eier platas Ø12 c/c 200. Skrev vi lagene her, ville modulen hatt to
 * steder å lese platas standardarmering fra — og det var nøyaktig den
 * duplikatet `setSectionType` bar på før denne runden.
 *
 * @param {'beam'|'slab'} type
 * @param {object} spacing EC2-parameterne, som er felles og derfor arves
 * @param {string} layerId id fra `nextLayerId()`, se kallstedet
 */
function freshSection(type, spacing, layerId) {
  const d = defaultState();
  // `shell` er nok tilstand til at `createLayer`/`suggestedDc` kan regne `dc`:
  // de leser `sectionType`, `cover` og `shear.stirrups`.
  const shell = {
    sectionType: type,
    geometry: type === 'slab' ? { b: SLAB_WIDTH, h: DEFAULT_SLAB_HEIGHT }
      : type === 'custom' ? defaultCustomGeometry() : { ...d.geometry },
    // Bjelken har bøyler, plata ikke. Se `defaultState`.
    shear: { ...d.shear, stirrups: type === 'slab' ? [] : [defaultStirrup()] },
    cover: d.cover,
    cover_side: d.cover_side,
    spacing,
  };
  return { ...captureSection(shell), layers: [createLayer(shell, { id: layerId })] };
}

/**
 * Høyeste løpenummer blant id-ene `L1`, `C1`, `S1` … i en liste.
 *
 * Løpenumrene ble tidligere utledet av ANTALL rader. Det holdt så lenge alle
 * lag i økten lå i én liste, men med `stash` finnes det lag i tre lister
 * samtidig (det aktive snittet og de to parkerte), og et antall sier da
 * ingenting om hvilke id-er som er i bruk: en bjelke med L1–L5 parkert og én
 * plate aktiv ville gitt `L2` til neste lag, og «L2» ville betydd to ulike lag
 * i samme økt — nøyaktig det `nextLayerId` er skrevet for å hindre.
 *
 * @param {Array<object>} list
 * @param {string} prefix `'L'`, `'C'` eller `'S'`
 */
function maxSeq(list = [], prefix) {
  let max = 0;
  for (const row of list || []) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(String((row || {}).id ?? ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

/** Alle lag i økten: det aktive snittet og begge de parkerte. */
function allLayers(s = {}) {
  const stash = s.stash || {};
  return [...(s.layers || []), ...((stash.beam || {}).layers || []), ...((stash.slab || {}).layers || []),
    ...((stash.custom || {}).layers || [])];
}

/** Alle bøylerader i økten — samme begrunnelse som `allLayers`. */
function allStirrups(s = {}) {
  const stash = s.stash || {};
  const rows = (sec) => ((sec || {}).shear || {}).stirrups || [];
  return [...rows(s), ...rows(stash.beam), ...rows(stash.slab), ...rows(stash.custom)];
}

/**
 * Grunn klone av tilstanden. Nok, fordi tilstanden er flat og serialiserbar.
 *
 * `combos` MÅ klones som array, ikke spres inn i et objekt. `{ ...s.combos }`
 * ville gjort `[{...}, {...}]` om til `{0: {...}, 1: {...}}` — stille, uten at
 * noe kaster — og det er nøyaktig slik denne feilen så ut før den ble rettet.
 */
function cloneState(s) {
  return {
    ...s,
    geometry: cloneGeometry(s.geometry) || {},
    concrete: { ...s.concrete },
    steel: { ...s.steel },
    spacing: { ...s.spacing },
    sls: { ...s.sls },
    // `stirrups` klones som ARRAY av nye objekter, av samme grunn som
    // `combos` under: `{ ...s.shear }` ville kopiert selve arrayen ved
    // REFERANSE, og en bøylerad endret utenfra ville mutert tilstanden.
    shear: { ...s.shear, stirrups: (s.shear?.stirrups || []).map(cloneStirrup) },
    options: { ...s.options },
    doc: { ...s.doc },
    prestress: { ...s.prestress },
    // `prestress` i et lag er et objekt, og klones av samme grunn som lagene selv.
    layers: (s.layers || []).map((l) => (l.prestress ? { ...l, prestress: { ...l.prestress } } : { ...l })),
    combos: (s.combos || []).map((c) => ({ ...c })),
    // Det parkerte snittet klones av samme grunn som `layers` over: uten dette
    // ville `{ ...s }` delt lag-arrayen med stashet, og `applyAutoDc` på det
    // aktive snittet ville flyttet jernene i det parkerte med seg — usynlig,
    // helt til brukeren byttet tilbake.
    stash: cloneStash(s.stash),
  };
}

/**
 * Tvinger `analysis` innenfor `allowedAnalyses(state)` (endringsrunde 4 §2,
 * hullet D3 fant). Planen navnga tre «dører» inn til `analysis: 'bending'`
 * med aksialkraft — chippen, tasten `1`, en lagret fil — men velger brukeren
 * «Bending resistance» FØR aksialkraften kommer inn, blir chippen nedtonet
 * ETTERPÅ mens `state.analysis` står urørt på `'bending'`, og `calculate()`
 * kjører den likevel. UI-dører er feil sted å lukke det: REGELEN GJELDER
 * TILSTANDEN, ikke inngangen til den. Kalles derfor etter ALT som kan gjøre
 * `analysis` ulovlig — i praksis alt som rører `combos`
 * (`addCombo`/`updateCombo`/`removeCombo`) og `setInputs` (`replaceState`),
 * som planen feilaktig kalte en bevisst tillatt omgåelse.
 *
 * KUN ÉN VEI: retter bare når `analysis` faktisk ER ulovlig. Går `N_Ed`
 * tilbake til 0 igjen, skal `analysis` IKKE hoppe tilbake til `'bending'` av
 * seg selv — å flytte brukeren to ganger er verre enn å flytte hen én gang.
 * `moment_curvature` er aldri ulovlig (`allowedAnalyses` fjerner bare
 * `'bending'`), så den berøres aldri av denne funksjonen.
 */
function enforceAnalysis(s) {
  if (s.analysis === RUN_ALL) return s;
  return allowedAnalyses(s).includes(s.analysis) ? s : { ...s, analysis: 'nm_domain' };
}

/**
 * Plata er ALLTID 1000 mm bred. `setSectionType` setter den, men `setInputs`
 * (`replaceState`) og et innlastet dokument er egne dører inn i staten, og en
 * plate med `geometry.b = 300` liggende igjen fra en bjelke ga tidligere en
 * stat der `sectionWidth()` sa 1000 til motoren mens `geometry.b` sa 300.
 * Normaliseringen her gjør at et lagret dokument runder tilbake til NØYAKTIG
 * samme stat. Samme énveis-prinsipp som `enforceAnalysis`: retter bare når
 * verdien faktisk er feil.
 */
function enforceSlabWidth(s) {
  if (s.sectionType !== 'slab') return s;
  if (Number(s.geometry?.b) === SLAB_WIDTH) return s;
  return { ...s, geometry: { ...s.geometry, b: SLAB_WIDTH } };
}

/**
 * FRITT TVERRSNITT (sak #83): polygonet er den ENE kilden, `geometry.b`/`geometry.h` er
 * AVLEDET — det omskrevne rektangelet — og polygonet ligger med det omskrevne
 * rektangelet sentrert i origo, som er kontrakten med motoren.
 *
 * Her og ikke bare ved innlasting, av samme grunn som `enforceSlabWidth`: en fil, en
 * delt lenke og `setInputs()` er egne dører, og et `patch('geometry', {h: 400})` på et
 * polygon skal ikke kunne gi en tilstand der figuren sier 265 og `d` regnes med 400.
 *
 * Énveis og idempotent: et polygon som allerede er sentrert (innenfor flyttallsstøy)
 * flyttes IKKE på nytt — ellers ville hver normalisering forskjøvet det med 1e-14 og en
 * lagret fil aldri rundet tilbake til nøyaktig samme tilstand.
 */
function enforceCustomGeometry(s) {
  if (s.sectionType !== 'custom') return s;
  const g = s.geometry || {};
  if (!Array.isArray(g.outer) || g.outer.length < 3) return s;
  const holes = Array.isArray(g.holes) ? g.holes : [];
  let bounds = polygonBounds({ outer: g.outer });
  const tol = 1e-9 * Math.max(bounds.b, bounds.h, 1);
  let outer = g.outer;
  let movedHoles = holes;
  if (Math.abs(bounds.yMin + bounds.yMax) > tol || Math.abs(bounds.zMin + bounds.zMax) > tol) {
    const n = normalizePolygon({ outer: g.outer, holes });
    outer = n.outer;
    movedHoles = n.holes;
    bounds = polygonBounds({ outer });
  }
  if (outer === g.outer && movedHoles === g.holes && g.b === bounds.b && g.h === bounds.h) return s;
  return { ...s, geometry: { ...g, outer, holes: movedHoles, b: bounds.b, h: bounds.h } };
}

/**
 * Plata får ALDRI bøyler. EC2 6.2.3 (V_Rd,s/V_Rd,max) og 9.2.2 (A_sw/s-minimum,
 * s_l,max, s_t,max) er BJELKEregler, og 9.3.2 tillater ikke skjærarmering i
 * plater tynnere enn 200 mm. V_Rd,c etter 6.2.2 gjelder derimot nettopp
 * «members not requiring shear reinforcement», og er gyldig per meter
 * platebredde — derfor fjernes BØYLENE her, ikke skjærberegningen: en tom
 * `stirrups`-liste er signalet motoren allerede bruker for å ta V_Rd,c-veien
 * (`engine.py` sin `governing_mode = 'no_stirrups'`), og `section.shear` skal
 * fortsatt sendes som et objekt — bare med tom liste — se `payload.js`.
 * Samme énveis-prinsipp som `enforceSlabWidth`: retter bare når det faktisk
 * står en bøylerad på en plate.
 */
function enforceSlabStirrups(s) {
  if (s.sectionType !== 'slab') return s;
  if (!(s.shear?.stirrups || []).length) return s;
  return { ...s, shear: { ...s.shear, stirrups: [] } };
}

/**
 * `activeCombo` skal peke på en ULS-rad når det finnes en. Alt UI som viser
 * «resultatet for aktiv rad» (M–N-diagrammet, moment–krumning) er bygget på
 * BRUDDGRENSE-kapasitet og gir ingen mening for en SLS-rad
 * (`characteristic`/`quasi_permanent`). SLS er implementert, men det er en
 * egen vurdering med egne tall: den bor i `result.sls` og har sin egen
 * seksjon i resultatet, ikke i disse to diagrammene.
 *
 * ÉNVEIS, akkurat som `enforceSlabWidth`/`enforceSlabStirrups`: flytter bare
 * når den aktive raden IKKE allerede er `uls`. Finnes det ingen `uls`-rad i
 * det hele tatt, står `activeCombo` URØRT — det er da motorens
 * `no_uls_combination`-feilboks som skal si det, ikke en stille omplassering
 * til en rad som likevel ikke blir kontrollert (planens B1).
 */
/**
 * Ugyldig `type` faller tilbake til `uls`, i ENHVER dør inn i staten.
 *
 * `createCombo` normaliserte, men `updateCombo`, `setState` og `replaceState`
 * gjorde det ikke. Målt: `updateCombo('C2', {type: 'søppel'})` ga `'søppel'`
 * både i staten og i payloaden — og da sa de tre lagene hver sin ting om samme
 * rad: motoren normaliserte til `uls` og satte `checked: true`, `ui.js` leste
 * `type === 'uls'` som false og tonet raden ned med «Not checked», og
 * `<select>`-en viste «ULS» fordi ingen `<option>` matchet.
 *
 * Kjøres FØR `enforceActiveCombo`: den leter etter første `uls`-rad, og en rad
 * med en ugyldig type skal telle som `uls` i den letingen — ikke hoppes over.
 */
/**
 * ET AUTOMATISK NAVN SKAL FØLGE TYPEN.
 *
 * Navnet ble laget av id-en alene (`C3` → «ULS 3»), så en kvasi-permanent rad
 * sto som «ULS 3» — i kombinasjonstabellen, i SLS-kortet («ULS 3
 * Quasi-permanent») og i advarslene som navngir den dimensjonerende raden.
 * Etiketten sa altså det motsatte av radens egen type, på de tre stedene
 * leseren stoler mest på den.
 *
 * ET NAVN BRUKEREN HAR SKREVET RØRES ALDRI. `isAutoComboName` spør om navnet er
 * ett modulen fant på selv — mot ALLE typene, ikke bare mot den raden har nå,
 * for det er nettopp i det øyeblikket typen endres at navnet henger igjen.
 * «Egenvekt + snø» står; «ULS 3» på en rad som akkurat ble kvasi-permanent
 * gjør det ikke.
 *
 * Her, i `normalise`, og ikke i `updateCombo`: en type kommer også inn gjennom
 * `replaceState`, en lastet fil og en delt lenke. Én regel ved alle dørene.
 * Kjøres ETTER `enforceComboTypes`, som er den som gjør en ugyldig type til
 * `uls` — ellers ville navnet blitt satt etter en type som ikke overlever.
 */
/**
 * En visning som peker på en rad som ikke finnes, faller til envelopen.
 *
 * Raden kan forsvinne på tre måter: brukeren sletter den, et lastet dokument
 * har andre id-er, eller en delt lenke er laget før raden ble til. Alle tre gir
 * det samme riktige svaret — vis envelopen — og ingen av dem skal gi en tom
 * seksjon 6 eller en visning låst til et navn ingen kan se.
 */
function enforceResultView(s) {
  if (s.resultView === RESULT_VIEW) return s;
  return (s.combos || []).some((c) => c.id === s.resultView)
    ? s
    : { ...s, resultView: RESULT_VIEW };
}

function enforceComboNames(s) {
  const combos = (s.combos || []).map((c) => (
    isAutoComboName(c.name, c.id) && c.name !== autoComboName(c.id, c.type)
      ? { ...c, name: autoComboName(c.id, c.type) }
      : c
  ));
  return combos.some((c, i) => c !== s.combos[i]) ? { ...s, combos } : s;
}

function enforceComboTypes(s) {
  const combos = s.combos || [];
  if (combos.every((c) => COMBO_TYPES.includes(c.type))) return s;
  return { ...s, combos: combos.map((c) => (COMBO_TYPES.includes(c.type) ? c : { ...c, type: 'uls' })) };
}

/**
 * Retter `state.sls` (§5) — ÉNVEIS, akkurat som `enforceComboTypes`: bytter
 * bare et felt når det faktisk ER ulovlig, aldri en gjetning der brukeren
 * ikke har lagt inn noe.
 *
 * `exposure_class` som ikke finnes i `EXPOSURE_CLASSES` ⇒ `null` — IKKE en
 * nærmeste-klasse-gjetning. Det er nøyaktig den stille feil-selekteringen
 * §11 advarer mot for XD3, ført videre til hele feltet: en ukjent klasse skal
 * lese som «ikke valgt», ikke som «valgt til noe tilfeldig».
 *
 * `w_max_override` som ikke er et TALL > 0 ⇒ `null` (bruk den avledede
 * grensa). `phi_ef` som ikke er et endelig tall ≥ 0 ⇒ 2,0. De tre faktorene:
 * ikke et endelig tall > 0 ⇒ standardverdien (§5).
 */
function enforceSlsParams(s) {
  const sls = s.sls || {};
  const validClass = EXPOSURE_CLASSES.some((c) => c.value === sls.exposure_class);
  const exposure_class = validClass ? sls.exposure_class : null;

  const overrideNum = Number(sls.w_max_override);
  const w_max_override = Number.isFinite(overrideNum) && overrideNum > 0 ? overrideNum : null;

  // `phi_ef` er en OVERSTYRING nå, ikke en verdi: `null` betyr «utled av
  // krypinndataene». Derfor legges den IKKE tilbake til en standard når den er
  // tom — et tomt felt er brukerens valg, ikke en feil.
  const phiNum = Number(sls.phi_ef);
  const phi_ef = sls.phi_ef === null || sls.phi_ef === undefined || sls.phi_ef === ''
    ? null
    : (Number.isFinite(phiNum) && phiNum >= 0 ? phiNum : null);

  const h0Num = Number(sls.h0_override);
  const h0_override = Number.isFinite(h0Num) && h0Num > 0 ? h0Num : null;

  // Krypinndataene. Alle fire holdes GYLDIGE her, slik at `resolveCreep` aldri
  // møter noe den må avvise: en levetid som ikke er større enn belastnings-
  // alderen ville gitt phi = 0, altså en tilnærmet permanent kontroll uten kryp
  // i det hele tatt — stille.
  const rhNum = Number(sls.RH);
  const RH = Number.isFinite(rhNum) && rhNum > 0 && rhNum < 100 ? rhNum : CREEP_DEFAULTS.RH;
  const t0Num = Number(sls.t0);
  const t0 = Number.isFinite(t0Num) && t0Num > 0 ? t0Num : CREEP_DEFAULTS.t0;
  const tNum = Number(sls.t_life);
  const t_life = Number.isFinite(tNum) && tNum > t0 ? tNum : Math.max(CREEP_DEFAULTS.t_life, t0 + 1);
  const cement = CEMENT_CLASSES.some((c) => c.value === sls.cement)
    ? sls.cement : CREEP_DEFAULTS.cement;

  const fixFactor = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const sigma_c_char_factor = fixFactor(sls.sigma_c_char_factor, SLS_DEFAULTS.sigma_c_char_factor);
  const sigma_c_qp_factor = fixFactor(sls.sigma_c_qp_factor, SLS_DEFAULTS.sigma_c_qp_factor);
  const sigma_s_char_factor = fixFactor(sls.sigma_s_char_factor, SLS_DEFAULTS.sigma_s_char_factor);

  if (
    exposure_class === sls.exposure_class
    && w_max_override === sls.w_max_override
    && phi_ef === sls.phi_ef
    && h0_override === sls.h0_override
    && RH === sls.RH
    && t0 === sls.t0
    && t_life === sls.t_life
    && cement === sls.cement
    && sigma_c_char_factor === sls.sigma_c_char_factor
    && sigma_c_qp_factor === sls.sigma_c_qp_factor
    && sigma_s_char_factor === sls.sigma_s_char_factor
  ) {
    return s;
  }
  return {
    ...s,
    sls: {
      ...sls,
      exposure_class,
      w_max_override,
      phi_ef,
      h0_override,
      RH,
      t0,
      t_life,
      cement,
      sigma_c_char_factor,
      sigma_c_qp_factor,
      sigma_s_char_factor,
    },
  };
}

function enforceActiveCombo(s) {
  const active = (s.combos || []).find((c) => c.id === s.activeCombo);
  if (active && active.type === 'uls') return s;
  const firstUls = (s.combos || []).find((c) => c.type === 'uls');
  if (!firstUls || firstUls.id === s.activeCombo) return s;
  return { ...s, activeCombo: firstUls.id };
}

/**
 * Lager en ny store.
 *
 * @param {object} [initial] slås sammen med `defaultState()`
 */
/**
 * ALLE INVARIANTENE, ÉN GANG, I FAST REKKEFØLGE.
 *
 * ⚠ HVER MUTERENDE METODE SKAL KALLE DENNE. Det var ikke slik før: hver dør
 * plukket sitt eget utvalg av enforcere, og da ble det som alltid blir av en
 * håndholdt liste — tre av dørene gikk klar av noe. MÅLT:
 *
 *   setState({sectionType: 'slab'})      → geometry.b = 300, sectionWidth() = 1000
 *   patch('geometry', {b: 300}) på plate → geometry.b = 300, sectionWidth() = 1000
 *
 * Den første er ORDRETT tilstanden `enforceSlabWidth` sin egen doc-kommentar
 * beskriver som umulig. Og den er forutsetningen figurfeilen trengte for å bli
 * synlig: `section-draw.js` leste `geometry.b` rått og tegnet jernene på
 * ±105 mm der motoren regnet ±455.
 *
 * Rekkefølgen er den `replaceState` allerede hadde, og den er ikke tilfeldig:
 * `enforceAnalysis` først (den leser `combos`), `enforceSlsParams` sist (den
 * leser `concrete`). Alle seks er ENVEIS og IDEMPOTENTE — de returnerer `s`
 * uendret når det ikke er noe å rette — så det koster ingenting å kjøre alle
 * seks hver gang, og det er nettopp derfor det er trygt å gjøre det.
 */
function normalise(s) {
  return enforceResultView(enforceSlsParams(enforceActiveCombo(enforceComboNames(
    enforceComboTypes(enforceSlabStirrups(enforceCustomGeometry(enforceSlabWidth(enforceAnalysis(s)))))
  ))));
}

export function createStore(initial) {
  let state = normalise(cloneState({ ...defaultState(), ...(initial || {}) }));
  const listeners = new Set();
  // Løpenummer for lag-id-er. Teller ALDRI ned når et lag slettes: «L2» skal
  // ikke kunne bety to ulike lag i samme økt, ellers peker en gammel
  // feilmelding på feil rad. Utledes av ID-ENE og ikke av antallet (`maxSeq`),
  // fordi lagene nå ligger i tre lister samtidig — det aktive snittet og de to
  // parkerte.
  let layerSeq = maxSeq(allLayers(state), 'L');
  // Samme prinsipp for kombinasjons-id-er, se `nextLayerId`. Kombinasjonene er
  // felles for begge snittene og finnes derfor bare i én liste.
  let comboSeq = maxSeq(state.combos, 'C');
  // …og for bøylerader. `shear.stirrups` er en LISTE fra dag én (veikartet
  // lover flere soner), så id-ene må være unike i hele økten på samme måte.
  let stirrupSeq = maxSeq(allStirrups(state), 'S');

  function notify() {
    for (const fn of listeners) fn(state);
  }

  function nextLayerId() {
    layerSeq += 1;
    return `L${layerSeq}`;
  }

  function nextComboId() {
    comboSeq += 1;
    return `C${comboSeq}`;
  }

  function nextStirrupId() {
    stirrupSeq += 1;
    return `S${stirrupSeq}`;
  }

  /** Kjører `recomputeAutoDc` og skriver resultatet inn i `state.layers`. */
  function applyAutoDc() {
    state = { ...state, layers: recomputeAutoDc(state) };
  }

  const store = {
    getState() {
      return state;
    },

    /** Kopi ut — brukes av `getInputs()` i arbeidsflyt-API-et (plan §9). */
    snapshot() {
      return cloneState(state);
    },

    /**
     * @param {(s: object) => void} fn kalles ved hver endring
     * @returns {() => void} avmelding
     */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Grunn sammenslåing på toppnivå. `cover` er inndata til `suggestedDc`, så
     * en endring her flytter ethvert `dc_auto`-lag som ikke er eksplisitt låst
     * (§3.4) — ellers viser tegningen en overdekning brukeren nettopp endret,
     * mens jernet står igjen på gammel plass.
     *
     * Bøylediameteren står IKKE lenger her: den finnes bare i `shear.stirrups`,
     * og `updateStirrup` er veien inn.
     */
    setState(patch) {
      // `normalise` og ikke et utvalg: dette var én av de tre dørene som gikk
      // klar av `enforceSlabWidth`, og `setState({sectionType:'slab'})` lot
      // `geometry.b` stå på 300 mens `sectionWidth()` sa 1000.
      state = normalise(cloneState({ ...state, ...patch }));
      if ('cover' in patch) applyAutoDc();
      notify();
      return state;
    },

    /**
     * Ny bøylerad. Bøyla er nå ENESTE kilde til diameteren, så en ny rad kan
     * flytte jernene: `stirrupCoverDia` tar den STØRSTE diameteren blant radene,
     * og `applyAutoDc` regner `dc` på nytt.
     */
    addStirrup(patch = {}) {
      // Plata får aldri bøyler (§A1) — knappen er skjult i UI-et (ui.js), men
      // dette er sperra for programmatiske kall (workflow-API, tester).
      // Eneste kallsted (`setupShear` i ui.js) ignorerer `null`.
      if (state.sectionType === 'slab') return null;
      // FLERE RADER (v6 §1.2). Den første raden er den ytre bøylen; en rad som
      // legges TIL er en indre, og får typen skrevet ut — ellers ville den
      // blitt den ytre i det stille om rad 0 ble slettet, og sideinnrykket
      // (`stirrupSideDia`) ville byttet bøyle uten at brukeren valgte det.
      const kind = (state.shear.stirrups || []).length && !('kind' in patch) ? { kind: 'inner' } : {};
      const row = createStirrup(state, { id: nextStirrupId(), ...kind, ...patch });
      state = cloneState({
        ...state,
        shear: { ...state.shear, stirrups: [...(state.shear.stirrups || []), row] },
      });
      applyAutoDc();
      notify();
      return state.shear.stirrups.find((st) => st.id === row.id);
    },

    /**
     * Én feltendring i en bøylerad. `dia` flytter ethvert `dc_auto`-lag: bøyla
     * ligger fysisk mellom overdekningen og hovedarmeringen, og raden er
     * eneste kilde til diameteren.
     */
    updateStirrup(id, values) {
      // `dc` avhenger av de AVLEDEDE bøylediameterne, ikke av feltet `dia` alene:
      // å gjøre en Ø12-rad om til `link` endrer `stirrupCoverDia` (bindere teller
      // ikke) uten at `dia` er nevnt. MÅLT før: ytre Ø8 + rad Ø12 gjort om til
      // `link` ga L1 dc = 57 der 53 er riktig, helt til noe annet trigget en
      // omregning. Sammenlikn før/etter, som `patch` gjør.
      const beforeCover = stirrupCoverDia(state);
      const beforeSide = stirrupSideDia(state);
      state = cloneState({
        ...state,
        shear: {
          ...state.shear,
          stirrups: (state.shear.stirrups || []).map((st) => (st.id === id ? { ...st, ...values } : st)),
        },
      });
      if ('dia' in values || stirrupCoverDia(state) !== beforeCover
        || stirrupSideDia(state) !== beforeSide) {
        applyAutoDc();
      }
      notify();
      return state;
    },

    /**
     * Fjerner en bøylerad. Fjernes den SISTE, faller `stirrupCoverDia` til 0 og
     * jernene flytter seg UT til `cover + Ø/2`. Det er riktig: uten bøyle er
     * det ingen bøyle å ligge innenfor. At tallet synlig endrer seg er dessuten
     * den ærlige tilbakemeldingen — før sto en usynlig diameter igjen og spiste
     * høyde ingen kunne se.
     */
    removeStirrup(id) {
      state = cloneState({
        ...state,
        shear: { ...state.shear, stirrups: (state.shear.stirrups || []).filter((st) => st.id !== id) },
      });
      applyAutoDc();
      notify();
      return state;
    },

    /**
     * Sammenslåing inne i én undergruppe (`geometry`, `concrete`, `steel`,
     * `spacing`, `options`, `doc`). Skrevet ut som egen metode fordi
     * `setState({concrete: {...}})` ellers ville slettet feltene man ikke nevnte.
     *
     * `spacing` går ALLTID via `recomputeAutoDc`: k1/k2/d_g styrer plasseringen
     * av ethvert `dc_auto`-lag, så en endring her er identisk i virkning med å
     * endre overdekningen.
     */
    patch(group, values) {
      const beforeDia = stirrupCoverDia(state);
      // `normalise` FØR `applyAutoDc`: `enforceSlabStirrups` kan fjerne en
      // bøylerad, og `dc` regnet med en bøylediameter som ikke finnes lenger ga
      // målt d = 543 der 555 er riktig (runde 8). `patch('geometry', {b})` på en
      // plate gikk dessuten klar av `enforceSlabWidth` helt til runde 11.
      state = normalise(cloneState({ ...state, [group]: { ...state[group], ...values } }));
      // `patch('shear', {stirrups})` er en lovlig, om enn uvanlig, vei inn, og
      // den kan flytte bøylediameteren like reelt som `updateStirrup`.
      // Sammenlikningen er på den AVLEDEDE diameteren, ikke på et felt: da kan
      // ingen ny vei inn i `shear` gå klar av omregningen.
      if (group === 'spacing' || stirrupCoverDia(state) !== beforeDia) {
        applyAutoDc();
      }
      notify();
      return state;
    },

    /**
     * Bytter tverrsnittstype: PARKERER snittet du forlater og PLUKKER OPP det
     * du går til, helt (geometri, lag, bøyler, overdekninger). Se `stash` i
     * `defaultState` for hvorfor.
     *
     * Lagene konverteres IKKE lenger mellom `bars` og `spacing`. Konverteringen
     * var destruktiv i begge retninger — «3Ø20» ble «Ø20 c/c 150» og tilbake
     * igjen ble det «3Ø20» uansett hva brukeren hadde skrevet (målt: 5 jern ble
     * til 3) — og den var uansett feil premiss: en plate er ikke bjelken din
     * regnet om, det er et annet snitt. Går du til en type du aldri har vært
     * på, får du et FERSKT snitt (`freshSection`), ikke en oversettelse.
     */
    setSectionType(type) {
      // TRE typer siden sak #83. Det frie tverrsnittet parkeres og hentes som de to
      // andre: et polygon brukeren har lastet inn skal ikke forsvinne fordi hen tittet
      // innom bjelken.
      const to = sectionKind(type);
      const from = sectionKind(state.sectionType);
      // Samme type som nå: ingenting å parkere og ingenting å hente. Den
      // gamle koden kjørte `applyAutoDc` + `notify` også her, men det var en
      // bivirkning av at den alltid konverterte lagene — ikke noe noen kaller
      // seg avhengig av: `renderSegment('#type-seg', …)` i `ui.js` returnerer
      // selv når verdien er uendret, og kaller aldri hit.
      if (to === from) {
        // MEN NORMALISER FOERST. `from` klemmes til 'beam' for alt som ikke er
        // 'slab', saa en fil med "sectionType": "Slab" (stor S — `fromDocument`
        // validerer ikke strengen) ville blitt staaende paa "Slab" for alltid:
        // brukeren trykker «Beam», `to === from === 'beam'`, og verdien settes
        // aldri. Alt leser `=== 'slab'`, saa snittet OPPFOERER seg som en bjelke
        // — men typevelgeren viser ingen valgt knapp, og verdien setter seg fast.
        // Den gamle koden normaliserte den som en bivirkning av at den alltid
        // skrev `sectionType`.
        if (state.sectionType !== to) {
          state = cloneState({ ...state, sectionType: to });
          notify();
        }
        return state;
      }

      const parked = captureSection(state);
      const stashed = (state.stash || {})[to];
      // Et stash kan være HALVT — det kommer fra en fil, og `fromDocument`
      // erstatter `stash` i sin helhet uten å normalisere innmaten. Feltene det
      // mangler skal komme fra et FERSKT snitt av riktig type, ikke bli stående
      // igjen fra typen du forlot: et platestash uten `layers` ville ellers
      // beholdt bjelkens `bars`-lag, og «3Ø20» ville blitt regnet som armering
      // PER METER — en A_s som er feil med en faktor, helt uten feilmelding.
      //
      // `nextLayerId()` kalles bare når det faktisk lages et lag, fordi
      // løpenummeret aldri teller ned.
      const blank = freshSection(to, state.spacing, Array.isArray((stashed || {}).layers) ? '' : nextLayerId());
      const restored = { ...blank, ...stashed };
      state = cloneState({
        ...state,
        ...restored,
        sectionType: to,
        // Snittet vi plukker opp SKAL nulles her: det lever nå i toppnivå-
        // feltene. Lot vi kopien ligge, ville modulen hatt to kilder til samme
        // geometri, og den som ikke ble oppdatert ville dukket opp ved neste
        // bytte som en stille tilbakerulling av brukerens arbeid.
        stash: { ...(state.stash || {}), [from]: parked, [to]: null },
      });
      // LAGENE NORMALISERES FØR BØYLENE, og av nøyaktig samme grunn.
      //
      // `{ ...blank, ...stashed }` slipper lagene RÅTT inn i toppnivåtilstanden.
      // Alle andre dører inn i `layers` går gjennom `createLayer`: `serialize.js`
      // gjør det for en lastet fil, og `addLayer` for et nytt lag. Denne gjorde
      // det ikke, og et stash kan komme fra en lagret fil som er håndredigert
      // eller skrevet av en eldre versjon.
      //
      // MÅLT: et platestash-lag uten `mode` — Ø12 c/c 200, altså 565 mm²/m —
      // nådde motoren som ETT jern med `area: null`, uten en eneste advarsel.
      // `validate()` sa ingenting, fordi den leser felt den forventer finnes.
      state.layers = (state.layers || []).map((l) => createLayer(state, { ...l }));
      // Bøyleradene normaliseres gjennom samme fabrikk som `addStirrup` og
      // `replaceState` bruker: et stash kan ha kommet inn med en lagret fil, og
      // en rad uten `alpha` ville gitt «kun α = 90° støttes. Har α = undefined°»
      // på hver eneste kjøring.
      state.shear = {
        ...state.shear,
        stirrups: (state.shear.stirrups || []).map((st) => createStirrup(state, { ...st })),
      };
      // INVARIANTENE KJØRES ETTER GJENOPPRETTING. Stashet er tilstand, ikke en
      // omgåelse av reglene: en plate er 1000 mm bred uansett hvilken dør den
      // kom inn gjennom.
      state = normalise(state);
      // `suggestedDc` er ikke uavhengig av tverrsnittstypen: plata har ingen
      // bøyle, så `dc = cover + dia/2` der bjelken har `cover + Ø_bøyle + dia/2`.
      // Uten denne omregningen blir `dc` stående fra den forrige typen — 12 mm feil
      // med Ø12. Målt: bjelke → plate ga d = 543 der 555 er riktig, og plate → bjelke
      // ga d 12 mm FOR STOR, altså M_Rd og A_s,min overvurdert. Det er den retningen
      // som er på usikker side, og den ville stått til brukeren tilfeldigvis rørte
      // `cover`, en diameter eller la til et lag — `h` og senteravstand utløser den ikke.
      //
      // Den er FORTSATT nødvendig med stash: et gjenopprettet snitt har riktig
      // `dc` allerede, men `spacing` (k1/k2/d_g) er FELLES, og er den endret mens
      // du var på den andre typen, skal jernene flytte seg med den.
      applyAutoDc();
      layerSeq = Math.max(layerSeq, maxSeq(allLayers(state), 'L'));
      stirrupSeq = Math.max(stirrupSeq, maxSeq(allStirrups(state), 'S'));
      notify();
      return state;
    },

    /**
     * Finnes det en parkert bjelke som «Regn som bred bjelke» ville erstattet?
     *
     * En URØRT standardbjelke teller ikke (sluttrunden): den ble parkert bare fordi
     * brukeren startet på «Beam» og byttet til «Slab», og «Replace earlier beam?»
     * spurte da om en bjelke brukeren aldri hadde laget.
     */
    hasParkedBeam() {
      const beam = (state.stash || {}).beam;
      return Boolean(beam) && !isUntouchedDefaultBeam(beam, state);
    },

    /**
     * «Regn som bred bjelke» (v6 §4, gjennomgangsrunden): plata blir en BJELKE med
     * `b = 1000`.
     *
     * - Hvert `Ø c/c s`-lag blir `count = round(1000/s)` jern. Arealet per meter er
     *   bevart opp til avrundingen (c150: 6,67 → 7 jern, +5 %); `summary` sier hvor mye.
     * - Et lag ALENE i sin rad beholder c/c `s` når jernene får plass innenfor bøylen
     *   (`(n−1)·s/2 + Ø/2 ≤ b/2 − c_side − Ø_bøyle`); ellers automatisk plassering.
     *   MÅLT før: c100 og c150 ga `row_bars_outside_stirrup` — et c/c-rutenett over
     *   hele meteren ligger utenfor bøylen i en bjelke.
     * - Lag som DELER rad gjøres om til automatisk fletting (uten c/c og offset): to
     *   c/c-rutenett med ett jern færre i det ene mistet areal (Ø12 c200: 565 → 452).
     * - Én ytre standardbøyle med c/c som oppfyller s_l,max = 0,75·d for det nye snittet
     *   (rundet NED til 25 mm, maks 200). Når Ø_standard ikke gir ρ_w,min (9.2.2(5)) på
     *   den c/c-en, tas neste diameter. Indre bøyler legges IKKE til: s_t-advarselen
     *   (9.2.2(8)) forteller brukeren at de trengs.
     *
     * Plata PARKERES i `stash.slab` som ved et vanlig typebytte. En parkert BJELKE
     * erstattes bare når kalleren sier det (`overwriteParkedBeam: true`): ellers
     * returneres `{converted: false, reason: 'parked_beam_exists'}` og ingenting endres —
     * brukerens bjelke skal ikke forsvinne i det stille. `hasParkedBeam()` sier på
     * forhånd om det er tilfellet.
     *
     * @param {{overwriteParkedBeam?: boolean}} [opts]
     * @returns {{converted: boolean, reason?: string, replacedParkedBeam?: boolean,
     *   layers?: Array<{id:string, dia:number, spacing_before:number, count:number,
     *   area_before:number, area_after:number, placement:'cc'|'auto',
     *   auto_reason:null|'shared_row'|'does_not_fit'}>,
     *   stirrup?: {id:string, dia:number, spacing:number, sl_max:number|null}}}
     */
    convertSlabToWideBeam({ overwriteParkedBeam = false } = {}) {
      if (state.sectionType !== 'slab') return { converted: false, reason: 'not_slab' };
      const parkedBeam = store.hasParkedBeam();
      if (parkedBeam && !overwriteParkedBeam) {
        return { converted: false, reason: 'parked_beam_exists' };
      }
      const parked = captureSection(state);
      const rows = layerRows(state.layers);
      const coverSide = Number(state.cover_side) || 0;
      // Bøylen først: den bestemmer om et c/c-rutenett får plass innenfor den.
      let stirrup = createStirrup({ ...state, sectionType: 'beam' }, { id: nextStirrupId() });
      const stDia = Number(stirrup.dia) || 0;
      const summary = [];
      const layers = state.layers.map((l) => {
        if (l.mode !== 'spacing') return { ...l };
        const row = rows.find((r) => r.layers.includes(l));
        const shared = Boolean(row && row.layers.length > 1);
        const s = Number(l.spacing);
        const dia = Number(l.dia);
        // `ceil`, ikke `round` (sluttrunden): arealet skal aldri gå NED. MÅLT før: c300
        // ga round(3,33) = 3 jern, −10 % armering uten annet enn en linje i kvitteringen.
        const count = Math.max(1, Math.ceil(SLAB_WIDTH / s - 1e-9));
        const fits = (count - 1) * s / 2 + dia / 2 <= SLAB_WIDTH / 2 - coverSide - stDia + 1e-9;
        const keepCc = !shared && fits;
        const out = { ...l, mode: 'bars', count };
        if (keepCc) out.spacing = s;
        else delete out.spacing;
        delete out.y_offset;
        const conv = createLayer({ sectionType: 'beam' }, out);
        summary.push({
          id: l.id, dia, spacing_before: s, count,
          area_before: layerArea(l), area_after: layerArea(conv),
          placement: keepCc ? 'cc' : 'auto',
          auto_reason: keepCc ? null : (shared ? 'shared_row' : 'does_not_fit'),
        });
        return conv;
      });
      const geometry = { b: SLAB_WIDTH, h: (state.geometry || {}).h };
      const shell = { ...state, sectionType: 'beam', geometry, layers };
      state = normalise(cloneState({
        ...shell,
        shear: { ...state.shear, stirrups: [stirrup] },
        stash: { ...(state.stash || {}), slab: parked, beam: null },
        result: null,
      }));
      applyAutoDc();
      // c/c fra s_l,max for DET NYE snittet (`d` er skjemaets estimat, som
      // `validate()` bruker), rundet ned til 25 mm og høyst 200.
      const d = derived(state).d_eff;
      const slMax = Number.isFinite(d) && d > 0 ? 0.75 * d : null;
      // Hvorfor Ø og c/c ble som de ble — kvitteringen skal forklare valget, ikke
      // bare oppgi det (sluttrunden).
      const why = { dia_reason: 'default', asw_s: null, asw_s_min: null, d: Number.isFinite(d) ? d : null };
      if (slMax !== null) {
        const sp = Math.max(25, Math.min(200, Math.floor(slMax / 25) * 25));
        // ρ_w,min (9.2.2(5)): neste standarddiameter til A_sw/s rekker.
        const need = (0.08 * Math.sqrt(Number((state.concrete || {}).fck)) / Number(stirrup.fywk))
          * SLAB_WIDTH;
        let dia = Number(stirrup.dia);
        for (const cand of [dia, 14, 16, 20]) {
          if (cand < dia) continue;
          dia = cand;
          if (!(Number(stirrup.legs) * barArea(dia) / sp < need)) break;
        }
        why.dia_reason = dia === stDia ? 'default' : 'rho_w_min';
        why.asw_s_min = need;
        why.asw_s = Number(stirrup.legs) * barArea(dia) / sp;
        why.default_dia = stDia;
        stirrup = { ...stirrup, spacing: sp, dia };
        state = cloneState({ ...state, shear: { ...state.shear, stirrups: [stirrup] } });
        applyAutoDc();
        if (dia !== stDia) {
          // En grovere bøyle flytter jernene inn og gjør `d` mindre: c/c må kanskje ned.
          const d2 = derived(state).d_eff;
          const sp2 = Math.max(25, Math.min(sp, Math.floor((0.75 * d2) / 25) * 25));
          if (Number.isFinite(sp2) && sp2 !== sp) {
            stirrup = { ...stirrup, spacing: sp2 };
            state = cloneState({ ...state, shear: { ...state.shear, stirrups: [stirrup] } });
          }
        }
      }
      notify();
      return {
        converted: true,
        replacedParkedBeam: parkedBeam,
        layers: summary,
        stirrup: {
          id: stirrup.id, dia: stirrup.dia, spacing: stirrup.spacing, sl_max: slMax, legs: stirrup.legs,
          ...why, asw_s: Number(stirrup.legs) * barArea(stirrup.dia) / Number(stirrup.spacing),
        },
      };
    },

    /**
     * Laster et nytt polygon inn i det frie tverrsnittet (fil eller innliming).
     *
     * Bare når typen ER `'custom'` — ellers `null`, og ingenting endres: et polygon som
     * havnet i en bjelkes `geometry` ville ligget der usynlig og blitt med i neste fil.
     *
     * `bw` NULLSTILLES. Stegbredden hørte til det forrige snittet, og et hulldekke som
     * arvet rektangelets 300 mm ville fått en skjærkapasitet regnet med en bredde ingen
     * har skrevet inn for det. Uten `bw` svarer skjær «ikke regnet» med grunn — det er
     * riktig til brukeren har tatt stilling.
     *
     * @param {{outer:number[][], holes?:number[][][]}} polygon allerede lest av
     *        `parseSectionDocument`; normaliseres her
     */
    setCustomPolygon(polygon, { cad = null } = {}) {
      if (state.sectionType !== 'custom' || !polygon || !Array.isArray(polygon.outer)) return null;
      const n = normalizePolygon({ outer: polygon.outer, holes: polygon.holes || [] });
      // `cad` er TEGNINGEN polygonet ble laget av i cad2d-editoren (#93), lagret så
      // formene kan redigeres igjen. Den er aldri en kilde til tall: polygonet er.
      // Kommer polygonet fra fil eller innliming, finnes ingen tegning, og en
      // gammel tegning må bort — ellers ville editoren vist former som ikke er
      // det snittet som regnes.
      const { cad: _old, ...geometry } = state.geometry || {};
      state = normalise(cloneState({
        ...state,
        geometry: { ...geometry, outer: n.outer, holes: n.holes, bw: null, ...(cad ? { cad: structuredClone(cad) } : {}) },
      }));
      notify();
      return state;
    },

    /** Nytt lag stables UTENFOR det ytterste på samme kant (EC2 8.2, §3.4). */
    addLayer(patch = {}) {
      const created = createLayer(state, { id: nextLayerId(), ...patch });
      const layer = { ...created, dc: stackedDc(state, created.edge, created.dia), dc_auto: true };
      state = cloneState({ ...state, layers: [...state.layers, layer] });
      applyAutoDc();
      notify();
      return state.layers.find((l) => l.id === layer.id);
    },

    /**
     * `dia`/`edge` flytter et `dc_auto`-lag (og alt som stables på det).
     * En eksplisitt `dc` i patchen er brukerens egen formulering (§3.1): den
     * låser laget FØRST, så `recomputeAutoDc` ikke overskriver den med det
     * samme.
     */
    updateLayer(id, values) {
      const touchesDc = 'dc' in values;
      const current = state.layers.find((l) => l.id === id);
      // Et lag som bytter KANT kan ikke dele rad med lagene det forlater (v6
      // §1.1) — de blir igjen som sin egen rad, og laget får sin egen.
      const moves = current && 'edge' in values && values.edge !== current.edge;
      const base = moves ? detachFromRow(state.layers, id) : state.layers;
      state = cloneState({
        ...state,
        layers: base.map((l) => {
          if (l.id !== id) return l;
          const next = normaliseRowFields({ ...l, ...values });
          if (touchesDc) next.dc_auto = false;
          return next;
        }),
      });
      // `row_with` flytter laget inn i (eller ut av) en rad, og dermed `dc`.
      if (touchesDc || 'dia' in values || 'edge' in values || 'dc_auto' in values || 'row_with' in values) {
        applyAutoDc();
      }
      notify();
      return state;
    },

    /**
     * ⧉-knappen. Dupliserer ALT unntatt id-en — der ligger gjentakelsen (plan
     * §7) — MEN kopien får ALLTID `dc_auto: true` og en frisk `dc` fra
     * `stackedDc`, uansett om kilden var låst. En kopi som arvet en låst `dc`
     * ville landet oppå originalen (bestillingens punkt 2).
     */
    duplicateLayer(id) {
      const src = state.layers.find((l) => l.id === id);
      if (!src) return null;
      const copy = {
        ...src,
        id: nextLayerId(),
        dc_auto: true,
        dc: stackedDc(state, src.edge, src.dia),
      };
      // Kopien STABLES som en ny rad (over); den blir ikke med i kildens rad.
      // Med `row_with` arvet ville den ha delt rad med kilden, men stått med en
      // `dc` regnet for raden innenfor.
      delete copy.row_with;
      const at = state.layers.indexOf(src) + 1;
      const layers = state.layers.slice();
      layers.splice(at, 0, copy);
      state = cloneState({ ...state, layers });
      // Et platelag (per meter) i en bjelke kopieres ikke som et NYTT platelag
      // (sluttrunden, punkt 1): kopien blir så mange jern som får plass.
      if (state.sectionType !== 'slab' && copy.mode === 'spacing') {
        const patch = spacingLayerToBars(copy, barGeometry(state), state);
        state = cloneState({
          ...state,
          layers: state.layers.map((l) => (l.id === copy.id ? normaliseRowFields({ ...l, ...patch }) : l)),
        });
      }
      notify();
      return state.layers.find((l) => l.id === copy.id);
    },

    removeLayer(id) {
      // Raden laget delte, holdes samlet (v6 §1.1) — se `detachFromRow`.
      state = cloneState({ ...state, layers: detachFromRow(state.layers, id).filter((l) => l.id !== id) });
      applyAutoDc();
      notify();
      return state;
    },

    /** Motorens svar (plan §5.2). Eneste feltet motoren eier. */
    setResult(result) {
      state = { ...state, result };
      notify();
      return state;
    },

    /** Ny rad i lastkombinasjonstabellen. Retningen arves fra `createCombo`. */
    addCombo(patch = {}) {
      const combo = createCombo(state, { id: nextComboId(), ...patch });
      state = normalise(cloneState({ ...state, combos: [...state.combos, combo] }));
      notify();
      return combo;
    },

    updateCombo(id, values) {
      state = normalise(
          cloneState({
            ...state,
            combos: state.combos.map((c) => (c.id === id ? { ...c, ...values } : c)),
          })
      );
      notify();
      return state;
    },

    /**
     * Den SISTE kombinasjonen kan ikke fjernes — det finnes alltid minst én
     * lastvirkning å regne på. Fjernes den AKTIVE, flytter aktiv til den
     * første gjenværende, ellers ville `activeCombo` pekt på et slettet id.
     */
    removeCombo(id) {
      if (state.combos.length <= 1) return state;
      const combos = state.combos.filter((c) => c.id !== id);
      const activeCombo = state.activeCombo === id ? combos[0].id : state.activeCombo;
      state = normalise(cloneState({ ...state, combos, activeCombo }));
      notify();
      return state;
    },

    /**
     * Bytter hvilken rad seksjon 6 viser.
     *
     * KASTER IKKE RESULTATET, og det er hele poenget: hvert toppnivåfelt finnes
     * allerede per rad i det svaret vi har, så dette er et oppslag og ikke en ny
     * kjøring. `invalidate()` er forbeholdt endringer i det resultatet ble
     * REGNET for — her er ingenting av det rørt.
     */
    setResultView(view) {
      state = normalise(cloneState({ ...state, resultView: view }));
      notify();
      return state;
    },

    setActiveCombo(id) {
      state = cloneState({ ...state, activeCombo: id });
      // STEG 2, B2: `setActiveCombo` var DET ANDRE hullet v5 §2.4 navnga.
      // Klikker brukeren en SLS-rad til aktiv, skal håndhevingen umiddelbart
      // flytte den videre til første ULS-rad — IKKE la den ukontrollerte
      // raden stå som «aktiv» og drive M–N-diagrammet.
      state = normalise(state);
      notify();
      return state;
    },

    /**
     * `setInputs()` i arbeidsflyt-API-et. Nullstiller resultatet: det gjelder
     * gamle tall. Planen (§2) kalte dette en BEVISST tillatt omgåelse av
     * auto-N–M-regelen — det var feil (D3 fant hullet som viste hvorfor): en
     * `M_Rd` ved én aksialkraft er like misvisende uansett hvordan tilstanden
     * kom dit, så `enforceAnalysis` gjelder her akkurat som for combo-endringer.
     */
    replaceState(next) {
      state = normalise(cloneState({ ...defaultState(), ...next, result: null }));
      // Bøyleradene normaliseres gjennom SAMME fabrikk som `addStirrup` bruker
      // — `serialize.js` gjør dette for `layers` og `combos`, men ikke for
      // `stirrups`, så en fil uten `alpha` ville ellers fått
      // «kun α = 90° støttes. Har α = undefined°» på hver eneste kjøring.
      state.shear = {
        ...state.shear,
        stirrups: (state.shear.stirrups || []).map((st) => createStirrup(state, { ...st })),
      };
      // Radfeltene (v6 §1.1) normaliseres her også — et `setInputs`-kall går
      // utenom `createLayer`. For et lag uten dem er dette ingenting.
      state.layers = state.layers.map((l) => normaliseRowFields({ ...l }));
      // En lastet fil skal runde tilbake til NØYAKTIG samme tilstand, så `dc`
      // røres ikke her. Bøyla er eneste kilde til diameteren nå, så fila kan
      // ikke lenger være uenig med seg selv om hvilken bøyle jernene ligger
      // etter — den uenigheten var hele grunnen til at dette sto her.
      // Et lag med `dc_auto: true` MEN uten `dc` har ingen plassering i det hele
      // tatt. `layerCentroidZ` gir da `null`, tegningen forkaster jernet fra
      // snappingen OG plasserer det i `py(z || 0)` — altså midt i tverrsnittet,
      // stille. Målt: seks jern havnet i midthøyden i stedet for i under- og
      // overkant. En lagret fil har alltid `dc`, så dette rører ikke rundturen;
      // det er `setInputs()` fra et arbeidsflyt-kall som kan komme uten.
      // `l.dc == null` FØRST: `Number(null)` er 0, og 0 er et endelig tall, så
      // `Number.isFinite(Number(l.dc))` alene sier «har en verdi» om et lag som
      // ikke har noen.
      if (state.layers.some((l) => l.dc_auto
        && (l.dc == null || !Number.isFinite(Number(l.dc))))) {
        applyAutoDc();
      }
      // Løpenumrene leses av ID-ENE, og lagene/bøylene TELLES OGSÅ I STASHET:
      // en fil med bjelken L1–L5 parkert og én plate aktiv ville ellers gitt
      // `L2` til neste lag, og «L2» ville betydd to ulike lag i samme økt.
      // ETTER EN LASTET FIL fortsetter løpenumrene fra fila (sluttrunden), ikke fra
      // økten: fila erstatter alt, så ingen gammel id kan bety noe lenger. MÅLT før: en
      // økt som hadde vært oppe i L12 ga L13 som neste lag i et eksempel med L1–L3.
      layerSeq = maxSeq(allLayers(state), 'L');
      comboSeq = maxSeq(state.combos, 'C');
      stirrupSeq = maxSeq(allStirrups(state), 'S');
      notify();
      return state;
    },
  };

  return store;
}
