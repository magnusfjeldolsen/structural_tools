/**
 * payload.js — tilstanden → motorens JSON-kontrakt (plan §5.1).
 *
 * HVORFOR ALL GEOMETRI SKJER HER
 * Motoren kjenner ikke «senteravstand», «overdekning» eller «bøyle». Den får
 * ferdige koordinater i mm, sentrert om origo. Ville vi delt regnestykket
 * mellom JS og Python, måtte begge sider hatt samme forståelse av
 * aksesystemet — og den ene ville før eller siden fått den motsatt. Derfor:
 * `payload.js` gjør ALT, `engine.py` gjør INGENTING med geometri.
 *
 * INVARIANTENE SOM BESKYTTES HER
 *
 * 1. `barPositions()` er eneste kilde til jernkoordinater. Denne fila regner
 *    dem IKKE selv — den kaller `rebar.js`, akkurat som tegningen gjør. Testen
 *    påstår at `payload.section.rebar[i].bars` er dypt lik `barPositions(...)`.
 *
 * 2. Enheter. Tilstanden er i kN og kNm fordi det er det ingeniører skriver;
 *    kontrakten er i N og Nmm fordi det er det `structuralcodes` regner i.
 *    Konverteringen skjer på ÉN linje hver, her, og ingen andre steder.
 *
 * 3. `alpha_cc`, `gamma_c` og `gamma_s` kan ikke være 0 eller tomme. I pakken
 *    er egenskapene `self._x or default`, så 0 blir STILLE 1,0 / 1,5 / 1,15 i
 *    stedet for en feil (plan §3.6). En rapport som trykker «α_cc = 0» ved
 *    siden av et tall regnet med 1,0 er verre enn ingen rapport, så vi kaster.
 *
 * 4. `integrator` er HARDKODET til `'marin'`. `fiber` er kuttet med begrunnelse
 *    (plan §1.2) og et ukjent integratornavn faller stille tilbake til marin —
 *    å tilby valget ville vært å tilby en løgn. Det finnes derfor ingen
 *    `options.integrator` i tilstanden heller.
 *
 * 5. `complete_domain` er ALLTID `true`: 69 punkter koster 28 ms, og uten den
 *    finnes ingen omhylling å treffe for et støttemoment.
 *
 * DOM-fri og ren (plan §2.3 punkt 2).
 */

import { SCHEMA_VERSION } from './meta.js';
import {
  ftkOf, isPrestressedLayer, notionalSize, prestressCreep, resolveCreep, selfWeightMoment, slsLimits,
} from './materials.js';
import {
  activeComboTheta, barGeometry, sectionHeight, sectionPolygon, sectionWidth, shearWidth, thetaFor,
} from './section.js';
import { polygonProps } from './polygon.js';
import {
  barPlacementOpts, barPositions, equivalentStrip, isSimpleStirrupSetup, layerArea, sharedRowId,
  stirrupKind, stirrupLegPositions,
} from './rebar.js';

/** kN → N. */
const KN_TO_N = 1000;
/** kNm → Nmm. */
const KNM_TO_NMM = 1e6;

function num(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Kaster hvis en faktor er 0, tom eller ikke et tall. Se invariant 3.
 * @param {number|string} value
 * @param {string} label norsk feltnavn til feilmeldingen
 */
function requirePositive(value, label) {
  const n = num(value);
  if (!(n > 0)) {
    throw new Error(
      `${label} må være et tall større enn 0. ` +
        'Verdien 0 eller et tomt felt gir en stille standardverdi i motoren, ' +
        'og et resultat som ikke stemmer med det rapporten trykker.'
    );
  }
  return n;
}

/**
 * Ett armeringslag oversatt til kontraktens form.
 *
 * `mode: 'spacing'` (plate) blir en UTSMURT stripe, ikke diskrete jern
 * (plan §4.3). Stripa er verifisert innenfor 0,17 % mot diskrete jern og er
 * standardmodellen — `smear_mode: 'bars'` er kuttet i plan §1.2.
 */
function rebarEntry(layer, state) {
  // `barGeometry` og ikke `{b, h}` skrevet ut her: for et fritt tverrsnitt bærer den
  // polygonet, og tegningen kaller den samme funksjonen (invariant 1).
  const geometry = barGeometry(state);
  const area = layerArea(layer);
  // RAD (v6 §2): `row` BARE når laget deler rad med andre — da kan motoren slå
  // sammen jernene i raden til SLS-senteravstanden. Et lag alene får ingen
  // nøkkel, så en gammel tilstand gir nøyaktig samme bytes som før.
  const row = sharedRowId(layer, state.layers || []);
  const rowField = row ? { row } : {};
  if (layer.mode === 'spacing') {
    const strip = equivalentStrip(layer, geometry.h);
    return {
      id: layer.id,
      kind: 'strip',
      area,
      ...rowField,
      strip: { width: strip.width, height: strip.height, z: strip.z },
    };
  }
  return {
    id: layer.id,
    kind: 'bars',
    area,
    ...rowField,
    // SPENNLAG (sak #84). Feltet finnes BARE for et spennlag, slik at et slakt lag gir
    // nøyaktig samme payload som før. Tallene sendes rått — fortegnet kontrolleres i
    // motoren (`csc_prestress.prestress_material`), som feiler høylytt på et negativt
    // σ_p0 i stedet for å ta absoluttverdien.
    ...(isPrestressedLayer(layer) ? { prestress: prestressEntry(layer.prestress) } : {}),
    // IKKE regn koordinatene her. Se invariant 1.
    //
    // `barPlacementOpts`: samme argumenter som figuren og valideringen — sideveis
    // innrykk fra den YTRE bøyla og søskenlagene i en delt rad (v6 §1.1).
    //
    // Historikk: `stirrup_dia` MAA overstyres. `barPositions` leser `opts.stirrup_dia` for
    // den vannrette innrykkingen, og det TILSTANDSFELTET finnes ikke lenger —
    // boeyla bor bare i `shear.stirrups`. Sendte vi `state` raatt, ville
    // payloaden regnet hvert jern med boeyle = 0 og lagt dem Ø_boeyle for langt
    // ut mot sidekanten, mens tegningen og `dc` brukte riktig tall.
    // MAALT paa standardbjelken: payloaden ga y = 105 der tegningen ga 93.
    // Ingenting krasjer, og `M_Rd` endrer seg knapt for enakset boeyning fordi
    // `z` er riktig — det er nettopp derfor den er farlig.
    bars: barPositions(layer, geometry, barPlacementOpts(state)),
  };
}

function prestressEntry(ps = {}) {
  return {
    area_per_tendon: num(ps.area_per_tendon),
    sigma_p0: num(ps.sigma_p0),
    Ep: num(ps.Ep),
    fp01k: num(ps.fp01k),
    fpk: num(ps.fpk),
    epsuk: num(ps.epsuk),
    gamma_s: num(ps.gamma_s),
    gamma_eps: 0.9,
    law: 'elasticplastic',
  };
}

/** Betongarealet [mm²]: polygonet med hull, eller b·h. Til egenvektsmomentet. */
export function concreteArea(state = {}) {
  const polygon = sectionPolygon(state);
  if (polygon) return polygonProps(polygon).area;
  return sectionWidth(state) * sectionHeight(state);
}

/**
 * Stegmomentene i kNm, med `null`-feltene utledet (se `PRESTRESS_STAGE_DEFAULTS`).
 * Én funksjon, brukt av både payloaden og skjemaet, slik at feltet som viser
 * «= egenvekt −65,9» og tallet motoren regner med er det samme tallet.
 *
 * @returns {{M_g:number|null, M_transfer:number, M_permanent:number,
 *            transfer_source:string, permanent_source:string}}
 */
export function prestressMoments(state = {}) {
  const ps = state.prestress || {};
  const mg = selfWeightMoment(concreteArea(state), ps.density, ps.span);
  const given = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  let M_transfer;
  let transfer_source;
  if (given(ps.M_transfer)) {
    M_transfer = Number(ps.M_transfer);
    transfer_source = 'manual';
  } else if (mg !== null) {
    M_transfer = mg;
    transfer_source = 'self_weight';
  } else {
    M_transfer = 0;
    transfer_source = 'zero';
  }
  const permanentGiven = given(ps.M_permanent);
  return {
    M_g: mg,
    M_transfer,
    M_permanent: permanentGiven ? Number(ps.M_permanent) : M_transfer,
    transfer_source,
    permanent_source: permanentGiven ? 'manual' : 'transfer',
  };
}

/**
 * `payload.prestress` (sak #84): stegdataene, med kryptallet og h₀ fra den SAMME
 * funksjonen skjemaet viser (`resolveCreep`), og svinnets inndata fra krypboksen
 * (RH, sementklasse, t₀ = alder ved overføring, levetid). Momentene i Nmm.
 */
function prestressPayload(state) {
  const ps = state.prestress || {};
  const sls = state.sls || {};
  const fckT0 = num(ps.fck_t0);
  const t0 = num(ps.t0_transfer);
  // PÅKREVD (review B3/F6). Et tomt felt ble før stille f_ck og 28 døgn — et svar
  // regnet med tall ingen valgte, på usikker side. `validate()` sier det i skjemaet;
  // dette er sikringen for den som bygger payloaden utenom skjemaet.
  if (!(fckT0 > 0)) {
    throw new Error('f_ck(t₀) at transfer must be given for a prestressed section.');
  }
  if (!(t0 > 0)) {
    throw new Error('The age of the concrete at transfer t₀ (days) must be given for a '
      + 'prestressed section.');
  }
  const m = prestressMoments(state);
  // φ(t∞, t₀,overføring), IKKE SLS-boksens φ_ef (review B3) — se `prestressCreep`.
  const creep = prestressCreep(state);
  const h0Over = num(sls.h0_override);
  const h0 = h0Over > 0 ? h0Over : notionalSize(state);
  const sigmaInf = num(ps.sigma_p_inf);
  return {
    fck_t0: fckT0,
    M_transfer: m.M_transfer * KNM_TO_NMM,
    M_permanent: m.M_permanent * KNM_TO_NMM,
    sigma_p_inf: Number.isFinite(sigmaInf) ? sigmaInf : null,
    phi: creep.phi,
    phi_source: creep.source,
    RH: num(sls.RH),
    cement: sls.cement || 'N',
    t0,
    t_life: num(sls.t_life),
    h0: Number.isFinite(h0) ? h0 : null,
    relaxation_class: num(ps.relaxation_class) || 2,
    rho_1000: null,
  };
}

/**
 * Skjærkonfigurasjonen → kontraktens `section.shear` (endringsrunde 3 §4.1,
 * feltnavnet oppdatert til `strut_angle_deg` per endringsrunde 4 §3.4 —
 * IKKE `theta`, det navnet betyr bøyeretning i radianer overalt ellers i
 * kontrakten, og en strøket 45 ville lest som feltmoment uten feilmelding).
 *
 * ALLTID med, også med tom `stirrups`-liste: endringsrunde 4 vil ha skjær
 * regnet for ALLE kombinasjoner i alle tre analysene (§3.4, §9), ikke bare
 * når brukeren har lagt inn bøyler — en tom liste ER signalet til motoren om
 * å ta `V_Rd,c`-veien (`governing_mode: 'no_stirrups'`), ikke et signal om å
 * hoppe over skjær.
 */
function shearSection(state) {
  const shear = state.shear || {};
  // FLERE RADER (v6 §2): `kind` og de FAKTISKE beinposisjonene `leg_y` (fra
  // `stirrupLegPositions`, samme bein som figuren tegner) sendes bare når
  // oppsettet ikke er det enkle fra før v6 — ellers ville hver gamle payload
  // fått to nye nøkler, og fixturene ville ikke lenger vært bit-identiske.
  // Motoren regner som før når feltene mangler.
  const simple = isSimpleStirrupSetup(state);
  const legs = simple ? [] : stirrupLegPositions(state, barGeometry(state));
  return {
    strut_angle_deg: num(shear.strut_angle_deg),
    z_factor: num(shear.z_factor),
    stirrups: (shear.stirrups || []).map((st, i) => ({
      id: st.id,
      dia: num(st.dia),
      spacing: num(st.spacing),
      legs: num(st.legs),
      fywk: num(st.fywk),
      alpha: num(st.alpha),
      ...(simple ? {} : {
        kind: stirrupKind(st, i),
        leg_y: legs.filter((l) => l.row_index === i).map((l) => l.y).sort((a, b) => a - b),
      }),
    })),
  };
}

/**
 * Bygger payloaden.
 *
 * @param {object} state tilstanden fra `store.js`
 * @param {{analysis?: string, mc_chi?: number|null}} [overrides]
 *        `mc_chi` settes når JS driver moment–krumning ett punkt om gangen
 *        (plan §3.7) — da er det den eneste forskjellen mellom to kall.
 * @returns {object} payload etter plan §5.1
 */
export function buildPayload(state = {}, overrides = {}) {
  const concrete = state.concrete || {};
  const steel = state.steel || {};
  const combos = state.combos || [];
  const options = state.options || {};

  const alpha_cc = requirePositive(concrete.alpha_cc, 'α_cc');
  const gamma_c = requirePositive(concrete.gamma_c, 'γ_c');
  const gamma_s = requirePositive(steel.gamma_s, 'γ_s');

  const b = sectionWidth(state);
  const h = sectionHeight(state);

  // FRITT TVERRSNITT (sak #83): polygonet i stedet for `b`/`h` — IKKE begge. Motoren
  // avleder det omskrevne rektangelet av polygonet selv; to kilder til høyden i samme
  // payload ville vært nettopp feilformen veikartet advarer mot. Polygonet er allerede
  // normalisert (omskrevet rektangel sentrert i origo) av `store.js`, som er kontrakten
  // `engine.py` krever. `bw` sendes bare når den er oppgitt: mangler den, regner motoren
  // ikke skjær, og et `null`-felt ville bare vært en andre måte å si det samme på.
  const polygon = sectionPolygon(state);
  const shape = polygon
    ? {
      type: 'custom',
      shape: 'polygon',
      outer: polygon.outer.map((p) => [p[0], p[1]]),
      holes: polygon.holes.map((ring) => ring.map((p) => [p[0], p[1]])),
      ...(shearWidth(state) > 0 ? { bw: shearWidth(state) } : {}),
    }
    : { type: state.sectionType === 'slab' ? 'slab' : 'beam', b, h };

  return {
    schema: SCHEMA_VERSION,
    analysis: overrides.analysis || state.analysis || 'bending',
    section: {
      ...shape,
      concrete: {
        // `fck` er et TALL, aldri strengen 'C30/37' (plan §3.6).
        fck: num(concrete.fck),
        gamma_c,
        alpha_cc,
        law: concrete.law,
      },
      steel: {
        fyk: num(steel.fyk),
        Es: num(steel.Es),
        // `ftk` har ingen standardverdi i pakken og er påkrevd for BEGGE
        // arbeidsdiagram — den mater `n_max` via `check_axial_load`, som
        // kjøres før hver eneste analyse.
        ftk: ftkOf(steel),
        k: num(steel.k),
        epsuk: num(steel.epsuk),
        gamma_eps: num(steel.gamma_eps),
        gamma_s,
        law: steel.law,
      },
      rebar: (state.layers || []).map((layer) => rebarEntry(layer, state)),
      shear: shearSection(state),
    },
    // Én kombinasjon per rad i lastkombinasjonstabellen (§4.2). Motoren
    // regner alle og finner selv hvilken som er GOVERNING (§4.3) — det er
    // derfor `active` er med og ikke bare en enkelt N_Ed/M_Ed slik det pleide.
    loads: {
      combinations: combos.map((c) => ({
        id: c.id,
        name: c.name || '',
        // STEG 2: rått felt, sendt uendret. Normaliseringen (en av
        // `COMBO_TYPES`, ellers `'uls'`) har ALLEREDE skjedd i `createCombo`
        // (rebar.js) — payload-laget skal ikke gjette en gang til.
        type: c.type,
        // Fortegn beholdes: n > 0 er STREKK, n < 0 er TRYKK (plan §3.6).
        N_Ed: num(c.N_Ed) * KN_TO_N,
        // `M_Ed` er SIGNERT, `structuralcodes` sin egen konvensjon —
        // endringsrunde 4 §1.2/§1.4: IKKE `abs` lenger, fortegnet ER
        // retningen. `theta` overlever likevel (§1.3), utledet fra RADENS
        // EGEN `M_Ed`, ikke fra tilstandens.
        M_Ed: num(c.M_Ed) * KNM_TO_NMM,
        // `V_Ed` er en STØRRELSE — fortegnet på skjærkraften betyr ingenting
        // for kapasiteten (§4.1c), så vi tar `abs` her, i motsetning til M_Ed.
        V_Ed: Math.abs(num(c.V_Ed)) * KN_TO_N,
        theta: thetaFor(c.M_Ed),
      })),
      active: state.activeCombo,
    },
    options: {
      // §1.3: DETTE ER IKKE en forenkling som kan fjernes. Seks
      // pytest-tilfeller driver støttemoment gjennom `options.theta` med
      // fixturer der `M_Ed = 0` — uten dette feltet finnes ingen måte å be om
      // en støttemoment-M–κ på. Utledes fra den AKTIVE kombinasjonens
      // `M_Ed`, IKKE fra en fjernet `state.direction`.
      theta: activeComboTheta(state),
      integrator: 'marin',
      subtract_bar_area: !!options.subtract_bar_area,
      complete_domain: true,
      mc_pre_yield: num(options.mc_pre_yield),
      mc_post_yield: num(options.mc_post_yield),
      mc_chi: overrides.mc_chi === undefined ? null : overrides.mc_chi,
    },
    // SLS (concrete_section_calculator-sls.md §4/§5). Payloaden bærer TALL,
    // ALDRI en klassestreng motoren skal slå opp — `slsLimits` (materials.js)
    // er den ENE JS-siden kilden som kjenner `EXPOSURE_CLASSES`. Motoren
    // gater selv `result.sls` på om det finnes en characteristic/
    // quasi_permanent-rad (§4); dette objektet sendes derfor UBETINGET, akkurat
    // som `section`/`loads` ellers er ubetinget selv når analysen ikke bruker
    // hele innholdet.
    sls: (() => {
      const sls = state.sls || {};
      const limits = slsLimits(state);
      // `phi_ef` er UTLEDET av krypinndataene (EC2 tillegg B) med mindre
      // brukeren har skrevet sitt eget tall — og det er `resolveCreep` som
      // avgjør hvilken av delene, ÉN gang. Skjemaet viser nøyaktig det samme
      // tallet fra den samme funksjonen, så det finnes ingen vei der skjermen
      // sier 2,35 mens beregningen bruker noe annet.
      const creep = resolveCreep(state);
      if (creep.phi === null) {
        // I praksis unåelig: `enforceSlsParams` holder krypinndataene gyldige,
        // og `validate()` stopper en geometri uten `h₀`. Men et stille fall
        // tilbake på 2,0 ville vært et tall rapporten trykte uten at noen
        // valgte det — og det er nøyaktig den feilformen `requirePositive`
        // finnes for.
        // Brukervendt, altsaa ENGELSK som resten av grensesnittet.
        throw new Error(`The creep coefficient could not be derived (${creep.reason}). `
          + 'Enter φ_ef manually, or correct the geometry.');
      }
      return {
        phi_ef: creep.phi,
        exposure_class: sls.exposure_class || null,
        w_max: limits.w_max,
        w_max_source: limits.w_max_source,
        w_max_reason: limits.w_max_reason,
        // Rå boolsk verdi: motoren eier hva antakelsen GJØR, dette laget bare
        // at brukeren ba om den.
        assume_cracked: Boolean(sls.assume_cracked),
        sigma_c_char_factor: num(sls.sigma_c_char_factor),
        sigma_c_qp_factor: num(sls.sigma_c_qp_factor),
        sigma_s_char_factor: num(sls.sigma_s_char_factor),
        sigma_c_char_required: limits.sigma_c_char_required,
      };
    })(),
    // FORSPENNING (sak #84): BARE når et lag er et spennlag. En tilstand uten spennlag —
    // og dermed enhver fil lagret før denne saken — gir nøyaktig samme payload som før,
    // og fixturene står urørt.
    ...((state.layers || []).some(isPrestressedLayer) ? { prestress: prestressPayload(state) } : {}),
  };
}
