/**
 * rebar.js — armeringslag: areal, dybde, og HVOR jernene ligger.
 *
 * HVORFOR DENNE FILA ER MODULENS VIKTIGSTE
 * `barPositions()` er den ENESTE kilden til jernkoordinater. Både `payload.js`
 * (som sender dem til motoren) og `section-draw.js` (som tegner dem) SKAL kalle
 * den. Regnet de hver for seg, ville tegningen kunne være uenig med tallet uten
 * at noen test feilet og uten at noe krasjet — den verste sviktformen som
 * finnes, fordi den ser helt riktig ut. `payload.test.mjs` påstår derfor
 * eksplisitt at `payload.section.rebar[i].bars` er dypt lik `barPositions(...)`.
 *
 * AKSESYSTEMET
 * `y` er horisontalt, `z` er VERTIKALT og positivt oppover, med origo i
 * tverrsnittets senter (plan §3.6). Shapely-koordinaten `(x, y)` betyr `(Y, Z)`.
 * Derfor heter funksjonen som gir vertikal koordinat `layerCentroidZ` — en
 * y/z-forveksling her er usynlig og katastrofal, så navnet bærer aksen.
 *
 * TO REGNEMÅTER, ETT AREAL
 * `mode: 'bars'` (bjelke) er `antall × Ø`. `mode: 'spacing'` (plate) er
 * `Ø c/c s` og gir areal PER METER: `A_s = (1000/s)·π·Ø²/4`. Antallet jern som
 * TEGNES er `Math.round(1000/s)` med minimum 1 — arealet regnes eksakt, men
 * tegningen må vise noe. Uten minimumet blir armeringen usynlig ved stor
 * senteravstand selv om kapasiteten er riktig (plan §4.2).
 *
 * DOM-fri og ren (plan §2.3 punkt 2).
 */

import { chordIntervals } from './polygon.js';

// Ligger her, ikke i `section.js`: `minClearDistance` under er selve
// forbrukeren, og `section.js` importerer FRA denne fila — å legge
// konstanten der ville laget en sirkel som i dag bare virker fordi den leses
// inne i funksjonskropper. `section.js` re-eksporterer den for at det
// offentlige API-et (og `MIN_CLEAR_SPACING`-navnet valideringen kjenner) skal
// stå uendret.
/** Minste fri avstand mellom jern i et lag, EC2 8.2. */
export const MIN_CLEAR_SPACING = 20;

/*
 * TO SENTERAVSTANDER SOM TILFELDIGVIS HADDE SAMME TALL.
 * Et nytt PLATELAG og en ny BØYLERAD sto begge med en naken `spacing: 150`, og
 * `store.js:setSectionType` bar en TREDJE kopi av platas tall. Tre steder sa
 * det samme uten å vite om hverandre, så da platas standard skulle bli 200
 * fantes det ingen måte å endre den ene uten å måtte lete opp alle kopiene av
 * den andre — og ingen test ville sagt fra om man glemte én. Nå er de to ulike
 * fysiske tingene to navngitte tall, og `store.js` har ingen kopi i det hele
 * tatt: `setSectionType` bygger et ferskt platesnitt gjennom `createLayer` i
 * stedet for å regne om lagene med sitt eget tall.
 *
 * Ø12 c/c 200 er valgt fordi det er en svært vanlig dekkearmering, og det er
 * tallene regresjonsfixturene `payload-slab-1000x200*.json` er målt med.
 * Bøylenes c/c 150 er UENDRET — den hører til en annen fysisk ting.
 */
/** Standard senteravstand for et nytt lag i en plate [mm]. */
const DEFAULT_SLAB_BAR_SPACING = 200;
/** Standard senteravstand for en ny bøylerad [mm]. */
const DEFAULT_STIRRUP_SPACING = 150;
/** Standard stangdiameter i en plate [mm] — bjelkens er Ø20. */
const DEFAULT_SLAB_BAR_DIA = 12;
/**
 * Standard bøylediameter [mm]. Bor HER, hos bøylefabrikken, fordi bøyla nå
 * bare finnes ett sted: i `shear.stirrups`. `store.js` importerer den for å
 * bygge standardbjelkens bøylerad og dens `dc`.
 */
export const DEFAULT_STIRRUP_DIA = 12;

/** Sikker tallkonvertering: tomt felt blir `NaN`, ikke 0. */
function num(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/** Arealet av ETT jern, `π·d²/4`. Motoren regner alltid slik for `PointGeometry`. */
export function barArea(dia) {
  const d = num(dia);
  return (Math.PI * d * d) / 4;
}

/**
 * Lagets armeringsareal [mm²]. For `mode: 'spacing'` er det PER METER, fordi
 * plata alltid er 1000 mm bred.
 *
 * @param {object} layer
 * @returns {number}
 */
export function layerArea(layer = {}) {
  // SPENNLAG (sak #84): arealet er antall × AREALET PER TAU, ikke π·Ø²/4. Et 12,5 mm
  // tau er 93 mm²; som massiv sirkel ville det blitt 122,7 — 32 % for mye stål.
  if (layer.prestress && typeof layer.prestress === 'object' && layer.mode !== 'spacing') {
    return num(layer.count) * num(layer.prestress.area_per_tendon);
  }
  const a = barArea(layer.dia);
  if (layer.mode === 'spacing') return (1000 / num(layer.spacing)) * a;
  return num(layer.count) * a;
}

/**
 * Antall jern som TEGNES. `Math.round`, minimum 1 — se hodekommentaren.
 * Merk at arealet IKKE regnes fra dette tallet: `layerArea` bruker den eksakte
 * brøken `1000/s`, så avrundingen påvirker bare figuren.
 *
 * @param {object} layer
 * @returns {number}
 */
export function layerBarCount(layer = {}) {
  const raw = layer.mode === 'spacing' ? 1000 / num(layer.spacing) : num(layer.count);
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.round(raw));
}

/**
 * Jernsenterets vertikale koordinat, med z = 0 i tverrsnittssenteret og
 * z positiv OPPOVER. `dc` måles fra kanten `edge` peker på.
 *
 * @param {object} layer
 * @param {number} h  tverrsnittshøyde [mm]
 * @returns {number} z [mm]
 */
export function layerCentroidZ(layer = {}, h) {
  const H = num(h);
  const dc = num(layer.dc);
  return layer.edge === 'top' ? H / 2 - dc : -H / 2 + dc;
}

/**
 * Lagets effektive høyde `d` — avstanden fra TRYKKANTEN til jernsenteret.
 *
 * `theta` ER PÅKREVD og har ingen standardverdi med vilje: θ = 0 gir trykksone
 * ØVERST (feltmoment), θ = π gir trykksone NEDERST (støttemoment). Et defaultet
 * θ ville gitt et stille feil `d` for støttemoment, som er nøyaktig den feilen
 * ingen oppdager.
 *
 * @param {object} layer
 * @param {number} h
 * @param {number} theta  0 eller Math.PI [rad]
 * @returns {number} d [mm]
 */
export function layerDepth(layer, h, theta) {
  if (!Number.isFinite(num(theta))) {
    throw new Error('layerDepth: theta er påkrevd (0 = feltmoment, π = støttemoment).');
  }
  const H = num(h);
  const z = layerCentroidZ(layer, H);
  // cos(θ) = +1 ved θ = 0 (trykk oppe), −1 ved θ = π (trykk nede).
  return Math.cos(num(theta)) >= 0 ? H / 2 - z : H / 2 + z;
}

/**
 * ENESTE kilde til jernkoordinater. Se hodekommentaren.
 *
 * Bjelke: `count` jern fordeles jevnt mellom `±(b/2 − cover_side −
 * stirrup_dia − dia/2)`. `count === 1` gir ett jern i `y = 0` — ikke i
 * ytterkant, som en naiv «fordel jevnt» ville gitt.
 *
 * Plate: `Math.round(1000/s)` jern, minimum 1, sentrert om `y = 0` med FAKTISK
 * senteravstand `s` (ikke utsmurt) — tegningen skal vise virkeligheten selv om
 * motoren får stripa fra `equivalentStrip()`.
 *
 * @param {object} layer
 * @param {{b:number, h:number}} geometry
 * @param {{cover_side?:number, stirrup_dia?:number}} [opts] hele `state` kan sendes inn
 * @returns {Array<{y:number, z:number, dia:number}>} sortert stigende på y
 */
export function barPositions(layer = {}, geometry = {}, opts = {}) {
  // JERNGRUPPER I SAMME RAD (v6 §1.1). Deler laget rad med andre lag, eller har
  // et bjelkelag fått sin egen c/c, er plasseringen et spørsmål om HELE raden —
  // `rowBarPositions` svarer for alle lagene i raden på én gang, og laget får sin
  // andel. Søsknene finnes bare i `opts.layers`; kallerne sender hele tilstanden
  // (eller `barPlacementOpts(state)`), så de er alltid med.
  //
  // Et lag ALENE i sin rad og uten c/c går den gamle veien under, linje for
  // linje uendret: det er det som holder gamle tilstander bit-identiske.
  const row = sharedRowOf(layer, opts.layers);
  if (row || hasOwnSpacing(layer)) {
    const members = row || [layer];
    const at = members.indexOf(layer);
    return rowBarPositions(members, geometry, opts)[at];
  }
  return singleLayerPositions(layer, geometry, opts);
}

/**
 * Dagens plassering for ett lag alene i sin rad uten c/c. Skilt ut fra
 * `barPositions` uten én endret linje — se kommentaren der.
 */
function singleLayerPositions(layer, geometry, opts) {
  const b = num(geometry.b);
  const h = num(geometry.h);
  const dia = num(layer.dia);
  const z = layerCentroidZ(layer, h);
  const n = layerBarCount(layer);

  if (layer.mode === 'spacing') {
    const s = num(layer.spacing);
    const out = [];
    for (let i = 0; i < n; i++) {
      // Sentrert om y = 0: for n = 1 gir dette eksakt 0, ikke s/2.
      out.push({ y: (i - (n - 1) / 2) * s, z, dia });
    }
    return out;
  }

  const coverSide = num(opts.cover_side) || 0;
  const stirrup = num(opts.stirrup_dia) || 0;

  // FRITT TVERRSNITT (sak #83): jernene fordeles over BETONGEN i lagets høyde, ikke over
  // det omskrevne rektangelet. Et underkantlag i en T havner da i steget, og et lag i
  // underflensen på et hulldekke over hele bredden. Krysser lagets høyde flere
  // betongpartier (to steg, eller gjennom hullene), finnes det ikke ett svar — da
  // fordeles det over det omskrevne rektangelet som før, og `validate()` sier fra med
  // `layer_span_ambiguous` i stedet for å velge et av partiene i det stille.
  const span = layerSpan(layer, geometry);
  if (span) {
    const yc = (span[0] + span[1]) / 2;
    const half = (span[1] - span[0]) / 2 - coverSide - stirrup - dia / 2;
    if (n === 1) return [{ y: yc, z, dia }];
    const stepP = (2 * half) / (n - 1);
    const outP = [];
    for (let i = 0; i < n; i++) outP.push({ y: yc - half + i * stepP, z, dia });
    return outP;
  }

  const yMax = b / 2 - coverSide - stirrup - dia / 2;
  if (n === 1) return [{ y: 0, z, dia }];
  const step = (2 * yMax) / (n - 1);
  const out = [];
  for (let i = 0; i < n; i++) out.push({ y: -yMax + i * step, z, dia });
  return out;
}

/* ------------------------------------------------------------------ *
 * RADER (v6 §1.1)
 *
 * Et lag er én gruppe LIKE jern. En RAD er et sett grupper som ligger side om
 * side i samme høyde i EC2 8.2-stakken — f.eks. Ø16 og Ø12 flettet i
 * underkant. Grupper finnes bare for å dele parametere; beregningen ser hvert
 * jern som et punkt med egne koordinater, og hvert lag beholder sin EGEN `dc`
 * (Ø16 og Ø12 med samme overdekning har ulik `d`).
 *
 * `layer.row_with` peker på et annet lag i samme rad. Raden er det lagene
 * henger sammen gjennom, transitivt. En peker som ikke kan følges (laget
 * finnes ikke, ligger på motsatt kant, peker på seg selv eller i ring, eller
 * et spennlag er med) KUTTES: laget blir sin egen rad, og `validate()` sier
 * fra med koden fra `rowLinkProblem`. Å gjette hvilken rad brukeren mente ville
 * flyttet jern i det stille.
 * ------------------------------------------------------------------ */

/** Er laget et spennlag? Samme test som `layerArea` bruker. */
function isPrestressLayer(layer) {
  return !!(layer && layer.prestress && typeof layer.prestress === 'object');
}

/** Har `row_with` en verdi i det hele tatt? Tom streng og `null` betyr egen rad. */
function hasRowWith(layer) {
  return !!layer && layer.row_with !== undefined && layer.row_with !== null && layer.row_with !== '';
}

/** Har et BJELKElag sin egen senteravstand (c/c-plassering)? Platelag har alltid c/c. */
function hasOwnSpacing(layer) {
  return !!layer && layer.mode !== 'spacing' && num(layer.spacing) > 0;
}

/**
 * Hvorfor `layer.row_with` ikke kan følges direkte, eller `null` når pekeren er
 * god (ring oppdages av `layerRows`, ikke her — den trenger hele kjeden).
 *
 * @returns {null|'row_with_dangling'|'row_with_cycle'|'row_with_other_edge'|'row_with_prestress'|'row_with_mode_mismatch'}
 */
export function rowLinkProblem(layer, layers = []) {
  if (!hasRowWith(layer)) return null;
  const target = (layers || []).find((l) => l && l.id === layer.row_with);
  if (!target) return 'row_with_dangling';
  if (target === layer || target.id === layer.id) return 'row_with_cycle';
  if (target.edge !== layer.edge) return 'row_with_other_edge';
  // Spennlag deler ikke rad i denne runden (§1.1): tauets plassering og
  // forspenningen regnes per lag i motoren, og en flettet rad med tau er ikke
  // gjennomtenkt der ennå.
  if (isPrestressLayer(layer) || isPrestressLayer(target)) return 'row_with_prestress';
  // `bars` og `spacing` er to regnemåter (antall mot per meter); en rad med
  // begge finnes ikke i noe snitt denne modulen kan tegne.
  if ((target.mode === 'spacing') !== (layer.mode === 'spacing')) return 'row_with_mode_mismatch';
  return null;
}

/**
 * Lagene delt i rader. Hvert lag er i nøyaktig én rad. Radene står i
 * rekkefølgen til sitt første lag i `layers`, og lagene i en rad i
 * `layers`-rekkefølge. `row.id` er id-en til radens FØRSTE lag i
 * `layers`-rekkefølge (payload-kontrakten §2), ikke nødvendigvis det lagene
 * peker på.
 *
 * `problems` gir koden for hvert lag hvis `row_with` ble kuttet.
 *
 * @param {Array<object>} layers
 * @returns {{rows: Array<{id:string, edge:string, layers:Array<object>}>, problems: Map<object,string>}}
 */
export function resolveRows(layers = []) {
  const list = (layers || []).filter(Boolean);
  const problems = new Map();
  const parent = new Map();
  for (const l of list) {
    if (!hasRowWith(l)) continue;
    const p = rowLinkProblem(l, list);
    if (p) problems.set(l, p);
    else parent.set(l, list.find((t) => t.id === l.row_with));
  }
  // Roten er laget kjeden ender i. En kjede som går i ring har ingen rot: da
  // blir hvert lag på (eller inn i) ringen sin egen rad, med feilkode.
  const rootOf = new Map();
  for (const l of list) {
    const seen = new Set([l]);
    let cur = l;
    let root = null;
    for (;;) {
      const next = parent.get(cur);
      if (!next) { root = cur; break; }
      if (seen.has(next)) break;
      seen.add(next);
      cur = next;
    }
    if (root) rootOf.set(l, root);
    else {
      rootOf.set(l, l);
      problems.set(l, 'row_with_cycle');
    }
  }
  const byRoot = new Map();
  const rows = [];
  for (const l of list) {
    const root = rootOf.get(l);
    let row = byRoot.get(root);
    if (!row) {
      row = { id: l.id, edge: l.edge, layers: [] };
      byRoot.set(root, row);
      rows.push(row);
    }
    row.layers.push(l);
  }
  return { rows, problems };
}

/** Bare radene — se `resolveRows`. */
export function layerRows(layers = []) {
  return resolveRows(layers).rows;
}

/**
 * Raden laget DELER med andre (lagene i `layers`-rekkefølge, med `layer` selv
 * på sin plass), eller `null` når laget er alene. Laget kjennes igjen på id,
 * fordi kallerne ofte sender en kopi.
 */
function sharedRowOf(layer, layers) {
  if (!Array.isArray(layers) || !layer || layer.id === undefined) return null;
  const at = layers.findIndex((l) => l && l.id === layer.id);
  if (at < 0) return null;
  const list = layers.slice();
  list[at] = layer;
  const row = layerRows(list).find((r) => r.layers.includes(layer));
  return row && row.layers.length > 1 ? row.layers : null;
}

/** Radens id når laget DELER rad, ellers `null` — det payloaden bærer som `row`. */
export function sharedRowId(layer, layers = []) {
  const row = layerRows(layers).find((r) => r.layers.some((l) => l.id === layer.id));
  return row && row.layers.length > 1 ? row.id : null;
}

/**
 * Hvilken gruppe som får hvilken plass når auto-jernene i en rad fordeles
 * samlet over bredden (v6 §1.1). Gir én gruppeindeks per plass, venstre mot
 * høyre.
 *
 * REGELEN
 *  1. Prioritet: størst Ø først, ved likhet først i `groups` (= `state.layers`).
 *  2. Hjørnene (plass 0 og N−1) går til første gruppe i prioritet med minst to
 *     jern. Hjørnejernene er de som ligger i bøylas bøy og bærer den, og det er
 *     dem man vil ha grovest.
 *  3. De andre gruppene velger, i prioritet, plasser nærmest sine IDEELLE
 *     plasser — gruppen spredd jevnt over hele raden, `t_k = (k + ½)·N/n − ½`.
 *     Plassene tas i speilpar utenfra og inn (plass `s` og `N−1−s`), så
 *     mønsteret blir symmetrisk om midten så langt antallene tillater det. Et
 *     ulikt antall gir et midtjern nærmest midten. Likt avstand: nærmest midten,
 *     deretter laveste plass.
 *  4. Hjørnegruppen fyller restene.
 *
 * Det gir 4Ø16+3Ø12 → 16-12-16-12-16-12-16, 2Ø25+1Ø16 → 25-16-25 og
 * 5Ø16+2Ø12 → 16-12-16-16-16-12-16 (låst i `rebar-rows.test.mjs`).
 *
 * @param {Array<{count:number, dia:number}>} groups
 * @returns {number[]} gruppeindeks per plass
 */
export function interleavePattern(groups = []) {
  const counts = groups.map((g) => Math.max(0, Math.round(num(g.count)) || 0));
  const N = counts.reduce((a, n) => a + n, 0);
  const slots = new Array(N).fill(-1);
  if (N === 0) return slots;
  const prio = groups.map((_, i) => i).sort((a, b) => {
    const da = num(groups[a].dia) || 0;
    const db = num(groups[b].dia) || 0;
    return db - da || a - b;
  });
  const corner = prio.find((i) => counts[i] >= 2);
  if (corner !== undefined) {
    slots[0] = corner;
    slots[N - 1] = corner;
  }
  const c = (N - 1) / 2;
  const nearest = (t, ok) => {
    let best = -1;
    for (let s = 0; s < N; s++) {
      if (slots[s] !== -1 || !ok(s)) continue;
      if (best < 0) { best = s; continue; }
      const d = Math.abs(s - t) - Math.abs(best - t);
      if (d < -1e-9 || (Math.abs(d) <= 1e-9 && Math.abs(s - c) < Math.abs(best - c) - 1e-9)) best = s;
    }
    return best;
  };
  for (const g of prio) {
    if (g === corner) continue;
    const n = counts[g];
    const ideal = (k) => ((k + 0.5) * N) / n - 0.5;
    for (let k = 0; k < Math.floor(n / 2); k++) {
      const s = nearest(ideal(k), (x) => x < N - 1 - x && slots[N - 1 - x] === -1);
      if (s >= 0) {
        slots[s] = g;
        slots[N - 1 - s] = g;
      } else {
        // Ingen ledig speilplass: symmetrien må gi etter, plassene gjør det ikke.
        slots[nearest(ideal(k), () => true)] = g;
        slots[nearest(ideal(n - 1 - k), () => true)] = g;
      }
    }
    if (n % 2 === 1) slots[nearest(c, () => true)] = g;
  }
  if (corner !== undefined) {
    for (let s = 0; s < N; s++) if (slots[s] === -1) slots[s] = corner;
  }
  return slots;
}

/**
 * Plasseringen av ALLE jern i én rad, ett array per lag i `members` (samme
 * rekkefølge). Eneste kilde til koordinatene for delte rader og c/c-grupper;
 * `barPositions` gir hvert lag sin andel herfra.
 *
 * BJELKE (`mode: 'bars'`):
 *  - Gruppe med `spacing` (c/c): `y_k = y_c + y_offset + (k − (n−1)/2)·s`.
 *  - Grupper uten («auto»): alle auto-jern fordeles SAMLET. Ytterjernene ligger
 *    an mot bøylen med sin EGEN Ø, `y_c ± (b/2 − cover_side − Ø_bøyle − Ø/2)`,
 *    de øvrige jevnt mellom ytterjernenes sentre; hvem som får hvilken plass
 *    avgjør `interleavePattern`. c/c-gruppene tas ikke hensyn til her — ligger
 *    de i veien, er det fri avstand-kontrollen i `validate()` som sier fra.
 *  - `y_c` og bredden er betongen i høyden til radens FØRSTE lag (`layerSpan`)
 *    i et fritt tverrsnitt, ellers rektangelets midte.
 *
 * PLATE (`mode: 'spacing'`): første lag som i dag. Lag nr. k ≥ 1 av m i raden
 * forskyves `k·s/m` mot det første, og tegnes med ett jern færre, sentrert —
 * for m = 2 er det nøyaktig «Ø16 c200 + Ø12 c200 forskjøvet s/2»: 5 + 4 jern
 * flettet, ikke et femte Ø12 ute på kanten av plata. Arealet regnes fortsatt
 * eksakt av `layerArea`; antallet er bare tegningens.
 *
 * Hvert jern får sitt EGET lags `z` og `dia`.
 *
 * @param {Array<object>} members lagene i raden
 * @param {{b:number, h:number, polygon?:object}} geometry
 * @param {{cover_side?:number, stirrup_dia?:number}} [opts]
 * @returns {Array<Array<{y:number, z:number, dia:number}>>}
 */
export function rowBarPositions(members = [], geometry = {}, opts = {}) {
  const h = num(geometry.h);
  const out = members.map(() => []);
  if (!members.length) return out;

  if (members[0].mode === 'spacing') {
    const m = members.length;
    members.forEach((layer, k) => {
      const z = layerCentroidZ(layer, h);
      const dia = num(layer.dia);
      const s = num(layer.spacing);
      const n = layerBarCount(layer);
      if (k === 0) {
        for (let i = 0; i < n; i++) out[k].push({ y: (i - (n - 1) / 2) * s, z, dia });
        return;
      }
      const nk = Math.max(1, n - 1);
      const shift = (k * s) / m - s / 2;
      for (let i = 0; i < nk; i++) out[k].push({ y: shift + (i - (nk - 1) / 2) * s, z, dia });
    });
    return out;
  }

  const coverSide = num(opts.cover_side) || 0;
  const stirrup = num(opts.stirrup_dia) || 0;
  const span = layerSpan(members[0], geometry);
  const yc = span ? (span[0] + span[1]) / 2 : 0;
  // Bøylas innerside, målt fra radens midte.
  const inner = (span ? (span[1] - span[0]) / 2 : num(geometry.b) / 2) - coverSide - stirrup;

  const auto = [];
  members.forEach((layer, k) => {
    const z = layerCentroidZ(layer, h);
    const dia = num(layer.dia);
    if (hasOwnSpacing(layer)) {
      const s = num(layer.spacing);
      const off = num(layer.y_offset) || 0;
      const n = layerBarCount(layer);
      for (let i = 0; i < n; i++) out[k].push({ y: yc + off + (i - (n - 1) / 2) * s, z, dia });
    } else {
      auto.push(k);
    }
  });

  if (auto.length) {
    const groups = auto.map((k) => ({ count: layerBarCount(members[k]), dia: num(members[k].dia) }));
    const pattern = interleavePattern(groups);
    const N = pattern.length;
    const diaAt = (s) => groups[pattern[s]].dia;
    const yL = yc - inner + diaAt(0) / 2;
    const yR = yc + inner - diaAt(N - 1) / 2;
    pattern.forEach((g, s) => {
      const k = auto[g];
      const y = N === 1 ? yc : yL + (s * (yR - yL)) / (N - 1);
      out[k].push({ y, z: layerCentroidZ(members[k], h), dia: num(members[k].dia) });
    });
  }
  for (const list of out) list.sort((a, b) => a.y - b.y);
  return out;
}

/**
 * Hvor mange jern med senteravstand `layer.spacing` som FÅR PLASS i laget sin rad
 * (sluttrunden, punkt 1). En bjelke har en bredde, og «Ø12 c/c 200» betyr der «så
 * mange Ø12 med c/c 200 som får plass» — ikke armering per meter.
 *
 * MÅLT før: `Ø12 c200` i en bjelke ble et platelag (`mode: 'spacing'`) med areal
 * 1000/s·A_jern uansett bredde: 565 mm² i en 400 mm bjelke, jern tegnet utenfor
 * betongen og alle kontroller grønne.
 *
 * - Grensene er de samme som `rowBarPositions` bruker for auto-plassering: jernsentrene
 *   ligger mellom `y_c ± (bredde/2 − c_side − Ø_bøyle − Ø/2)`, `W` er avstanden mellom
 *   dem, og `n = floor(W/s) + 1`, sentrert (`y_offset = 0`).
 * - Deler laget rad med en gruppe som har SAMME c/c, flettes det inn: jernene legges på
 *   rutenettet forskjøvet s/2 fra den gruppen, og `n` er antallet rutenettpunkter
 *   innenfor grensene. `y_offset` sentrerer gruppen på de punktene (eks. 1: Ø16 c200
 *   gir 5 jern, Ø12 c200 i samme rad gir 4 i ±100, ±300).
 *
 * @param {object} layer laget slik det står (eller vil stå) i `state.layers`, med `dc`
 * @param {{b:number, h:number, polygon?:object}} geometry `barGeometry(state)`
 * @param {object} state hele tilstanden (`cover_side`, bøylene, lagene i raden)
 * @returns {{count:number, y_offset:number, width:number, inner_width:number,
 *   interleaved_with:string|null}} `width` = W [mm]; `inner_width` = bredden mellom
 *   bøylas innersider [mm]
 */
export function barsFitAtSpacing(layer = {}, geometry = {}, state = {}) {
  const s = num(layer.spacing);
  const dia = num(layer.dia);
  const opts = barPlacementOpts(state);
  const coverSide = num(opts.cover_side) || 0;
  const stirrup = num(opts.stirrup_dia) || 0;
  const probe = { ...layer, mode: 'bars' };
  const span = layerSpan(probe, geometry);
  const yc = span ? (span[0] + span[1]) / 2 : 0;
  const inner = (span ? (span[1] - span[0]) / 2 : num(geometry.b) / 2) - coverSide - stirrup;
  const yL = yc - inner + dia / 2;
  const yR = yc + inner - dia / 2;
  const W = yR - yL;
  const out = { count: 1, y_offset: 0, width: W, inner_width: 2 * inner, interleaved_with: null };
  if (!(s > 0) || !(W >= 0)) return out;
  const row = sharedRowOf(probe, opts.layers) || [];
  // Bare en gruppe FORAN laget i raden (`layers`-rekkefølge) er referansen: den første
  // gruppen med en gitt c/c fyller bredden, de neste flettes inn mellom jernene dens.
  // Ellers ville `Ø16 c200 + Ø12 c200` latt Ø16 flette seg inn i Ø12 sitt rutenett.
  const before = row.slice(0, Math.max(0, row.indexOf(probe)));
  const partner = before.find((l) => hasOwnSpacing(l) && Math.abs(num(l.spacing) - s) < 1e-9);
  if (partner) {
    const np = layerBarCount(partner);
    // Første punkt på rutenettet forskjøvet s/2 fra partnerens jern.
    const a = yc + (num(partner.y_offset) || 0) - ((np - 1) / 2) * s + s / 2;
    const j0 = Math.ceil((yL - a) / s - 1e-9);
    const j1 = Math.floor((yR - a) / s + 1e-9);
    if (j1 >= j0) {
      out.count = j1 - j0 + 1;
      // Rundet til 0,1 mm: flyttallsstøy (1e-14) skal ikke bli en «forskyvning» i fila.
      out.y_offset = Math.round((a + ((j0 + j1) / 2) * s - yc) * 10) / 10;
      out.interleaved_with = partner.id;
      return out;
    }
  }
  out.count = Math.max(1, Math.floor(W / s + 1e-9) + 1);
  return out;
}

/**
 * Et `Ø c/c s`-lag (per meter) i en bjelke gjort om til `n` jern med c/c `s` — så mange
 * som får plass (`barsFitAtSpacing`). Endringen «Convert to n bars» i lagredigereren og
 * tallet i advarselen `spacing_layer_in_beam` kommer begge herfra.
 *
 * @returns {{mode:'bars', count:number, spacing:number, y_offset?:number}} patch til `updateLayer`
 */
export function spacingLayerToBars(layer = {}, geometry = {}, state = {}) {
  const probe = { ...layer, mode: 'bars' };
  const layers = (state.layers || []).map((l) => (l.id === layer.id ? probe : l));
  const fit = barsFitAtSpacing(probe, geometry, { ...state, layers });
  const patch = { mode: 'bars', count: fit.count, spacing: num(layer.spacing) };
  patch.y_offset = fit.y_offset ? fit.y_offset : undefined;
  return patch;
}

/**
 * Betongintervallet `[y0, y1]` et `bars`-lag fordeles over i et fritt tverrsnitt, eller
 * `null` — både for rektangelet (ingen `geometry.polygon`) og når lagets høyde krysser
 * mer enn ett betongparti. `validate()` leser den samme funksjonen, slik at tegningen,
 * payloaden og meldingen aldri kan være uenige om hvor laget ligger.
 *
 * @param {object} layer
 * @param {{h:number, polygon?: {outer:number[][], holes:number[][][]}}} geometry
 * @returns {[number, number]|null}
 */
export function layerSpan(layer = {}, geometry = {}) {
  if (!geometry.polygon || layer.mode === 'spacing') return null;
  const z = layerCentroidZ(layer, num(geometry.h));
  if (!Number.isFinite(z)) return null;
  const spans = chordIntervals(geometry.polygon, z);
  return spans.length === 1 ? spans[0] : null;
}

/**
 * Utsmurt platearmering (plan §4.3). Stripa har `høyde = Ø` og
 * `bredde = A_s/Ø`, slik at arealet blir eksakt `A_s` og tyngdepunktet havner i
 * `layerCentroidZ`. Verifisert innenfor 0,17 % mot diskrete jern — dette ER
 * platemodellen, ikke en tilnærming som skal unnskyldes.
 *
 * Stripa kan aldri bli bredere enn plata (`bredde ≥ 1000` krever
 * `s ≤ 0,785·Ø`, fysisk umulig), så det er BEVISST ingen vakt mot det.
 *
 * @param {object} layer
 * @param {number} h
 * @returns {{width:number, height:number, z:number}}
 */
export function equivalentStrip(layer = {}, h) {
  const dia = num(layer.dia);
  return {
    width: layerArea(layer) / dia,
    height: dia,
    z: layerCentroidZ(layer, h),
  };
}

/**
 * Sum armeringsareal [mm²] (per meter for plate).
 * @param {Array<object>} layers
 */
export function totalArea(layers = []) {
  return layers.reduce((sum, l) => sum + layerArea(l), 0);
}

/**
 * Arealvektet dybde over ALLE lag: `d = Σ(A_i·d_i) / ΣA_i`.
 *
 * DETTE ER MOTORENS `d_eff_all`, IKKE EC2 SIN `d`.
 * EC2 9.2.1.1 definerer `d` til tyngdepunktet i STREKKARMERINGEN, og hvilke
 * lag som står i strekk avgjøres av TØYNINGSPLANET ved brudd — ikke av
 * geometrien. Ligger nøytralaksen under begge lagene, står begge i strekk, og
 * EC2-`d` er tyngdepunktet av begge. JS-siden har ikke tøyningsplanet før
 * motoren har kjørt, så denne funksjonen kan og skal ikke prøve å gjengi
 * motorens `d_eff`. Etter en kjøring er `result.section_props.d_eff` fasiten.
 *
 * Navnet er beholdt fordi det er det `derived()`, `reinforcementRatio()` og
 * A3 allerede kaller. `effectiveDepthGeometric()` under er estimatet.
 *
 * @returns {number} d [mm], `NaN` uten armering
 */
export function effectiveDepth(layers = [], h, theta) {
  let sumA = 0;
  let sumAd = 0;
  for (const l of layers) {
    const a = layerArea(l);
    sumA += a;
    sumAd += a * layerDepth(l, h, theta);
  }
  return sumA > 0 ? sumAd / sumA : NaN;
}

/**
 * Lagene på den GEOMETRISKE strekksiden: θ = 0 (trykk oppe) ⇒ `z < 0`,
 * θ = π (trykk nede) ⇒ `z > 0`.
 *
 * Dette er et ESTIMAT, ikke motorens utvalg, og det er IKKE eksakt — heller
 * ikke for normalarmerte snitt. Motoren leser strekksiden av tøyningsplanet ved
 * brudd. Ligger nøytralaksen under BEGGE armeringslagene står begge i strekk,
 * og EC2-`d` blir tyngdepunktet av begge: A1 har målt 146,8 mm i et tilfelle
 * der denne geometriske regelen sier 550. Ikke «forbedre» JS-siden til å tro at
 * den er autoritativ — den kan ikke bli det uten tøyningsplanet.
 *
 * DEGENERERT TILFELLE: ligger ALLE lag på trykksiden (eller nøyaktig i `z = 0`)
 * faller vi tilbake på alle lagene i stedet for å svare `NaN`. Et `NaN` som
 * forplanter seg til ρ og `A_s,min` er vanskeligere å tolke enn et tall som
 * åpenbart er rart.
 *
 * @param {Array<object>} layers
 * @param {number} h
 * @param {number} theta 0 eller Math.PI [rad] — PÅKREVD
 * @returns {Array<object>}
 */
export function tensionLayers(layers = [], h, theta) {
  if (!Number.isFinite(num(theta))) {
    throw new Error('tensionLayers: theta er påkrevd (0 = feltmoment, π = støttemoment).');
  }
  const compressionOnTop = Math.cos(num(theta)) >= 0;
  return layers.filter((l) => {
    const z = layerCentroidZ(l, h);
    return compressionOnTop ? z < 0 : z > 0;
  });
  // ⚠ INGEN RESERVEGREN. Den sto her som `picked.length ? picked : layers` og
  // skulle «garantere et svar». Garantien VAR feilen — motoren fjernet den
  // tilsvarende grenen i `_effective_depth` (engine.py) og bruker 18 linjer på
  // å forklare hvorfor: reserven ga `d = 50 mm` og ρ = 6,28 % for et snitt som
  // ikke har ett eneste jern på strekksiden.
  //
  // Én av de to sidene ble rettet. MÅLT på det som sto igjen her:
  // standardbjelken 300×600 med bare underkantarmering, støttemoment, ga
  // `d = 57 mm` — altså TRYKKjernet lest som strekkarmering — og dermed
  // `s_l,max = 0,75·57 = 42,8 mm`, som `validate()` reiste som en HARD FEIL og
  // blokkerte hele kjøringen med. Motoren ville sagt `evaluated: false`.
  //
  // Tom liste gir `NaN` videre gjennom `effectiveDepth` og `derived()`, og det
  // er det ærlige svaret: det finnes ingen effektiv høyde uten en strekkside.
  // Kallerne må tåle `NaN` — se `validate()` og `asMin()`.
}

/** Armeringsareal på den geometriske strekksiden [mm²]. Estimat, se over. */
export function tensionArea(layers = [], h, theta) {
  return totalArea(tensionLayers(layers, h, theta));
}

/**
 * ESTIMAT av EC2-`d`: arealvektet over den geometriske strekksiden.
 *
 * HVA DEN ER TIL
 * `A_s,min` og ρ skal kunne vises i skjemaet FØR første beregning — ellers står
 * feltet tomt helt til brukeren har trykket «Beregn», og armeringsvalget gjøres
 * i blinde. Vektet over alle lag ville trykkarmeringen trukket `d` ned og gitt
 * et for lite minimum, altså på usikker side, så et rent `effectiveDepth()` er
 * ikke brukbart til dette.
 *
 * HVA DEN IKKE ER
 * Den er ikke motorens `d_eff` og skal ikke sammenlignes med den. Etter en
 * kjøring bruker UI og rapport `result.section_props.d_eff`, aldri dette tallet.
 *
 * Med bare ett lag er alle tre tallene like — derfor fanger referansefixturene
 * ingen av forskjellene, og derfor finnes det en egen test med to lag.
 *
 * @returns {number} d [mm], `NaN` uten armering
 */
export function effectiveDepthGeometric(layers = [], h, theta) {
  return effectiveDepth(tensionLayers(layers, h, theta), h, theta);
}

/**
 * EC2 sin ρ_l: `ρ = A_s,strekk/(b_t·d)`, der `b_t` er strekksonens bredde. For
 * et rektangulært snitt er `b_t = b`; for plata er `b_t = 1000` fordi alt
 * regnes per meter.
 *
 * TELLER OG NEVNER MÅ KOMME FRA SAMME UTVALG. Total armering delt på en dybde
 * som bare gjelder strekkarmeringen er innbyrdes inkonsistent og betyr
 * ingenting for et dobbeltarmert snitt — derfor `tensionArea` over
 * `effectiveDepthGeometric`, begge fra den geometriske strekksiden.
 *
 * Som alt annet her er dette et ESTIMAT før første kjøring. Etter en kjøring
 * gjelder `result.section_props.rho` fra motoren.
 *
 * @param {Array<object>} layers
 * @param {{b:number, h:number}} geometry
 * @param {number} theta
 */
export function reinforcementRatio(layers = [], geometry = {}, theta) {
  const d = effectiveDepthGeometric(layers, geometry.h, theta);
  return tensionArea(layers, geometry.h, theta) / (num(geometry.b) * d);
}

/**
 * Bøylediameteren som faktisk ligger MELLOM overdekningen og hovedarmeringen
 * [mm]. 0 når tverrsnittet ikke har bøyler.
 *
 * HVORFOR DETTE IKKE ER `state.stirrup_dia` DIREKTE
 * `dc` er avstanden til jernets SENTER, og bøyla teller bare fordi den fysisk
 * ligger utenpå hovedarmeringen. Plata har ingen bøyle — men `stirrup_dia`
 * står likevel med sin standardverdi (12 mm), og feltet er SKJULT for plata i
 * `ui.js`, så tallet spiste høyde uten at brukeren kunne se det. Målt på
 * 1000×200 med overdekning 35 og Ø12: `dc = 53` (35+12+6) ga `d = 147 mm` der
 * riktig er `dc = 41` (35+6) og `d = 159 mm`. 12 mm er 7,5 % av den indre
 * momentarmen, og feilen går BEGGE veier: en for liten `d` er konservativ for
 * `M_Rd`, men `A_s,min ∝ d`, så minstearmeringen ble for liten.
 *
 * ÉN KILDE: BØYLERADEN. `state.stirrup_dia` finnes ikke lenger.
 * Diameteren sto tidligere BÅDE i geometripanelet og i bøyleraden, holdt i takt
 * av en `syncStirrupDia`. To felt for ett fysisk jern er nøyaktig den feilformen
 * som har gitt gale tall i denne modulen runde etter runde, og synkroniseringen
 * er ikke en løsning — den er et vedlikeholdskrav.
 *
 * Innvendingen mot å fjerne geometrifeltet var at `dc` ville hoppet 12 mm i det
 * øyeblikket brukeren la inn den første bøyleraden. Svaret er at bjelken nå har
 * en bøylerad FRA START: den har alltid bøyler (EC2 9.2.2 krever
 * minimumsskjærarmering i bjelker), så en bjelke uten rad var en tilstand som
 * ikke finnes i virkeligheten. Plata har ingen rad, og får derfor 0 — som er
 * riktig, og som er det `section-draw.js:stirrupGeometry` allerede bruker for å
 * avgjøre om bøyla i det hele tatt skal tegnes.
 *
 * @param {{shear?:{stirrups?:Array<{dia?:number}>}}} state
 * @returns {number} Ø_bøyle [mm], 0 uten bøyle
 */
export function stirrupCoverDia(state = {}) {
  // STOERSTE diameter blant de LUKKEDE boeyleradene (v6 §1.2: `outer`/`inner`).
  // Jernene hviler paa de lukkede boeylene, saa den groveste av dem bestemmer
  // hvor langt inn jernet ligger loddrett. En `link` (enkeltbinder/S-krok)
  // griper rundt jernet og ligger ikke under det — den teller ikke.
  // «Stoerst» er dessuten den konservative lesningen: forskjellen mellom
  // boeyletykkelser er typisk 4-6 mm, og aa regne alle jern etter den groveste
  // koster lite og kan ikke bomme paa usikker side.
  const rows = (state.shear || {}).stirrups || [];
  let max = 0;
  for (let i = 0; i < rows.length; i++) {
    const st = rows[i];
    if (stirrupKind(st, i) === 'link') continue;
    const d = num(st && st.dia);
    // NaN forplanter seg med vilje: en uleselig diameter skal naa valideringen
    // som NaN, ikke bli stille borte i en `Math.max`.
    if (Number.isNaN(d)) return NaN;
    if (d > max) max = d;
  }
  return max;
}

/** De tre bøyletypene (v6 §1.2). */
export const STIRRUP_KINDS = Object.freeze(['outer', 'inner', 'link']);

/**
 * Radens type. Mangler `kind` (alle filer fra før v6), er rad 0 `outer` og de
 * øvrige `inner` — slik at en gammel tilstand med én rad er nøyaktig det den
 * alltid var: én lukket bøyle langs omkretsen.
 */
export function stirrupKind(st, index) {
  const k = st && typeof st.kind === 'string' ? st.kind : null;
  if (k && STIRRUP_KINDS.includes(k)) return k;
  return index === 0 ? 'outer' : 'inner';
}

/**
 * Antall bein en rad får når typen byttes til `kind` (sluttrunden, punkt 9):
 * - `link`: 1 — en binder er ett bein; et antall fra en lukket bøyle betyr noe annet.
 * - `inner`: beholdes når det er et partall ≥ 2 (hele lukkede bøyler), ellers 2.
 * - `outer`: beholdes når det er minst 2, ellers 2.
 */
export function legsForKind(kind, legs) {
  const n = Math.round(Number(legs));
  if (kind === 'link') return 1;
  if (kind === 'inner') return Number.isFinite(n) && n >= 2 && n % 2 === 0 ? n : 2;
  return Number.isFinite(n) && n >= 2 ? n : 2;
}

/** Indeksen til den (første) ytre bøyleraden, eller −1. */
export function outerStirrupIndex(state = {}) {
  const rows = (state.shear || {}).stirrups || [];
  return rows.findIndex((st, i) => stirrupKind(st, i) === 'outer');
}

/**
 * Bøylediameteren til SIDEVEIS innrykk [mm]: den ytre bøylas Ø (v6 §1.2). Det
 * er den ytre bøyla som ligger mellom sideoverdekningen og jernene; en indre
 * bøyle står inne i snittet og flytter ikke ytterjernene.
 *
 * Med én rad er dette nøyaktig `stirrupCoverDia` — og dermed samme tall som
 * før v6. Uten noen ytre rad (en valideringsfeil) faller den tilbake på
 * `stirrupCoverDia`, så jernene i det minste ligger innenfor den groveste bøyla.
 */
export function stirrupSideDia(state = {}) {
  const rows = (state.shear || {}).stirrups || [];
  if (!rows.length) return 0;
  const i = outerStirrupIndex(state);
  return i >= 0 ? num(rows[i].dia) : stirrupCoverDia(state);
}

/**
 * Argumentet `barPositions` skal ha som `opts`, bygd ÉN gang for payload,
 * validering, tegning og bøylebein. `stirrup_dia` er SIDEVEIS innrykk
 * (`stirrupSideDia`), og `layers` er med fordi et lag i en delt rad trenger
 * søsknene sine for å vite hvor det selv ligger.
 */
export function barPlacementOpts(state = {}) {
  return {
    sectionType: state.sectionType,
    cover: state.cover,
    cover_side: state.cover_side,
    stirrup_dia: stirrupSideDia(state),
    layers: state.layers || [],
  };
}

/**
 * Er bøyleoppsettet det enkle fra før v6 — én rad, ytre, uten manuelle bein?
 * Da sender payloaden ingen `kind`/`leg_y`, og valideringen regner benavstanden
 * med samme formel som før (v6 §2).
 */
export function isSimpleStirrupSetup(state = {}) {
  const rows = (state.shear || {}).stirrups || [];
  if (rows.length > 1) return false;
  if (!rows.length) return true;
  const st = rows[0] || {};
  const kindOk = st.kind === undefined || st.kind === null || st.kind === 'outer';
  const legYAbsent = st.leg_y === undefined || st.leg_y === null;
  return kindOk && legYAbsent;
}

/** Antall bein raden bidrar med, klemt til typens minimum (outer ≥ 2, ellers ≥ 1). */
function legCount(st, kind) {
  if (kind === 'outer') return Math.max(2, Math.round(Number(st && st.legs) || 2));
  const n = Math.round(Number(st && st.legs));
  return n >= 1 ? n : (kind === 'link' ? 1 : 2);
}

/**
 * Hvilken rad som eier hver automatiske beinplass, venstre mot høyre (v6 §1.2,
 * gjennomgangsrunden). Plassene selv ligger jevnt og symmetrisk om midten; denne
 * funksjonen bestemmer bare TILDELINGEN, slik at lukkede bøyler blir symmetriske:
 *
 * - Lukkede bein (`inner`-rader, og de ekstra beina i den ytre raden) deles ut i
 *   ENHETER à to bein — én lukket bøyle. Enhetene legges utenfra og inn, vekselvis
 *   venstre og høyre side, hver som to NABOBEIN (bøyla omslutter jernene mellom
 *   beina sine). Er antallet enheter odde, tar den siste det innerste speilparet,
 *   symmetrisk om midten. To indre bøyler → venstre og høyre bøyle (eks. 1:
 *   [−300, −100] og [100, 300]); én indre bøyle → [−x, +x].
 * - Enkeltbein — alle bein i `link`-rader og det odde beinet i en rad med odde
 *   antall — går til de MIDTERSTE plassene, nærmest midten først (ved likhet:
 *   venstre først), i radrekkefølge. Flere bindere blir dermed symmetriske om midten.
 *
 * MÅLT før: tildelingen var sammenhengende fra venstre i radrekkefølge, og én indre
 * bøyle sammen med en binder (b = 1000, 7Ø20) ga den indre bøyla beina
 * [−296,7, 0] og binderen 296,7 — en lukket bøyle som bare dekket venstre halvdel.
 *
 * Med bare ÉN rad som har automatiske bein (alle tilstander fra før v6) eier den
 * alle plassene, uansett regel — de gamle beina er uendret.
 *
 * @returns {number[]} radindeks per plass, venstre mot høyre
 */
function autoLegSlotOwners(rows, outerIdx, manualOf) {
  const pairs = [];
  const units = [];
  const singles = [];
  rows.forEach((st, i) => {
    if (manualOf(st)) return;
    const kind = stirrupKind(st, i);
    const n = legCount(st, kind);
    const extra = i === outerIdx ? n - 2 : n;
    if (extra <= 0) return;
    if (kind === 'link') {
      for (let k = 0; k < extra; k++) singles.push(i);
      return;
    }
    // Den ytre radens ekstra bein er ikke egne bøyler, men flere bein i den samme
    // lukkede bøyla langs omkretsen: de legges som SPEILPAR ytterst (ett bein på hver
    // side), slik at den ytre bøyla er symmetrisk for seg.
    const target = i === outerIdx ? pairs : units;
    for (let k = 0; k < Math.floor(extra / 2); k++) target.push(i);
    if (extra % 2 === 1) singles.push(i);
  });
  const U = units.length;
  const C = singles.length;
  const N = 2 * pairs.length + 2 * U + C;
  const owners = new Array(N).fill(-1);
  let L = 0;
  let R = N - 1;
  pairs.forEach((rowIdx) => {
    owners[L] = rowIdx;
    owners[R] = rowIdx;
    L += 1;
    R -= 1;
  });
  units.forEach((rowIdx, k) => {
    if (k === U - 1 && U % 2 === 1) {
      // Det innerste speilparet: én plass på hver side av midtblokken.
      owners[L] = rowIdx;
      owners[R] = rowIdx;
      L += 1;
      R -= 1;
    } else if (k % 2 === 0) {
      owners[L] = rowIdx;
      owners[L + 1] = rowIdx;
      L += 2;
    } else {
      owners[R] = rowIdx;
      owners[R - 1] = rowIdx;
      R -= 2;
    }
  });
  // Midtblokken: plassene som er igjen, nærmest midten først.
  const mid = (N - 1) / 2;
  const free = [];
  for (let j = 0; j < N; j++) if (owners[j] === -1) free.push(j);
  free.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
  singles.forEach((rowIdx, k) => { owners[free[k]] = rowIdx; });
  return owners;
}

/**
 * Minste senteravstand mellom to bøylebein [mm]: halve summen av diameterne pluss
 * minste fri avstand etter EC2 8.2(2) (`minClearBetween`, samme regel som for jern).
 * Brukes både når beina plasseres og når `validate()` kontrollerer dem, så de to
 * ikke kan være uenige om hva «for nær» er.
 */
export function legGap(diaA, diaB, spacing = {}) {
  return (Number(diaA || 0) + Number(diaB || 0)) / 2 + minClearBetween(diaA, diaB, spacing);
}

/**
 * ENESTE kilde til bøylebeinenes posisjoner (v6 §1.2) — figuren, payloadens
 * `leg_y` og `s_t`-kontrollen leser alle herfra.
 *
 * - Den ytre bøylas to ytterbein ligger i `±(b/2 − cover_side − Ø/2)`.
 * - De AUTOMATISKE indre beina — den ytre radens bein utover to, pluss alle
 *   bein i `inner`/`link`-rader uten `leg_y` — fordeles jevnt mellom
 *   ytterbeina, SAMLET for alle rader: `pitch = innerW/(antall + 1)`. Plassene
 *   deles ut SYMMETRISK etter `autoLegSlotOwners` (lukkede bøyler som nabopar
 *   utenfra og inn, vekselvis venstre/høyre; enkeltbein og bindere i midten).
 *   Snappingen går fortsatt venstre mot høyre over plassene.
 * - Hvert automatisk bein snappes til nærmeste lengdejern i den YTTERSTE raden
 *   i underkant (jernene med lavest `z`, og raden de hører til), aldri til et
 *   jern et annet bein allerede har tatt. Bein i `inner`/`link`-rader går til
 *   nærmeste ledige jern UTEN avstandsgrense (beinet omfar jernet); hjørnejern
 *   som ligger an mot den ytre bøyla regnes som tatt av den. Finnes det færre
 *   ledige jern enn bein, beholder resten sin jevne plass. De ekstra beina i en
 *   ytre rad med `legs > 2` snappes bare innenfor
 *   `min(pitch/2, 1,5·(Ø_jern + Ø_bøyle)/2)` — nøyaktig regelen `stirrupGeometry`
 *   hadde, flyttet hit så tegning og tall ikke kan være uenige.
 * - `leg_y` overstyrer ALLE bein i sin rad.
 *
 * Med én rad og `legs > 2` gir dette bit for bit de beina figuren tegnet før.
 *
 * @param {object} state
 * @param {{b:number, h:number, polygon?:object}} [geometry] `barGeometry(state)`;
 *        uten den brukes `state.geometry` (rektangel)
 * @returns {Array<{row_id:string, row_index:number, kind:string, y:number, dia:number,
 *   spacing:number, fywk:number, outer:boolean, snapped:boolean, manual:boolean}>}
 *   radene i tilstandsrekkefølge; i den ytre raden venstre ytterbein, de indre,
 *   høyre ytterbein; ellers venstre mot høyre
 */
export function stirrupLegPositions(state = {}, geometry) {
  const rows = (state.shear || {}).stirrups || [];
  if (!rows.length) return [];
  const g = geometry || { b: num((state.geometry || {}).b), h: num((state.geometry || {}).h) };
  const outerIdx = outerStirrupIndex(state);
  const frame = rows[outerIdx >= 0 ? outerIdx : 0] || {};

  const b = Math.max(1e-9, num(g.b) || 0);
  const coverSide = Number(state.cover_side) || 0;
  const frameDia = Math.max(0, Number(frame.dia) || 0);
  const insetY = coverSide + frameDia / 2;
  const y0 = -b / 2 + insetY;
  const y1 = b / 2 - insetY;
  const innerW = Math.max(0, y1 - y0);

  const manualOf = (st) => (Array.isArray(st && st.leg_y) ? st.leg_y.map((v) => num(v)) : null);

  const slots = autoLegSlotOwners(rows, outerIdx, manualOf);

  // Jernene beina kan snappe til. Samme koordinater som payloaden og figuren.
  const layers = state.layers || [];
  const opts = barPlacementOpts(state);
  const perLayer = layers.map((l) => (barPositions(l, g, opts) || [])
    .map((p) => ({ y: Number(p.y), z: Number(p.z), dia: Number(p.dia) }))
    .filter((p) => Number.isFinite(p.y) && Number.isFinite(p.z) && Number.isFinite(p.dia)));
  const bars = perLayer.flat();
  const hookZ = bars.reduce((lo, p) => (lo === null || p.z < lo ? p.z : lo), null);
  let hookable = bars.filter((p) => hookZ !== null && Math.abs(p.z - hookZ) < 1e-9);
  if (hookZ !== null) {
    // Hele den ytterste raden, ikke bare jernene i nøyaktig laveste `z`: i en
    // flettet rad Ø16 + Ø12 ligger Ø12 2 mm lavere, men begge ligger i bøyen.
    const lowest = layers.find((l, i) => perLayer[i].some((p) => Math.abs(p.z - hookZ) < 1e-9));
    const row = lowest ? layerRows(layers).find((r) => r.layers.includes(lowest)) : null;
    if (row && row.layers.length > 1) {
      const extra = row.layers.flatMap((l) => perLayer[layers.indexOf(l)]);
      hookable = [...hookable, ...extra.filter((p) => !hookable.includes(p))];
    }
  }

  const taken = [];
  rows.forEach((st) => {
    const m = manualOf(st);
    if (m) taken.push(...m.filter(Number.isFinite));
  });
  const auto = [];
  if (slots.length && innerW > 0) {
    const pitch = innerW / (slots.length + 1);
    const evenAt = (j) => y0 + (j + 1) * pitch;
    // Nærmeste ledige jern for plass `j`, eller `null`. `extraTaken` er et jern
    // speilmaken nettopp har valgt (ikke skrevet i `taken` ennå).
    const findSnap = (j, extraTaken) => {
      const rowIdx = slots[j];
      const even = evenAt(j);
      const dia = Math.max(0, Number(rows[rowIdx].dia) || 0);
      const touch = hookable.reduce((mx, p) => Math.max(mx, (p.dia + dia) / 2), 0);
      // Et bein i en `inner`/`link`-rad omfar et jern — det er det en lukket indre
      // bøyle og en binder ER til for — så det går ALLTID til nærmeste ledige jern,
      // uten avstandsvindu. Vinduet gjelder bare de ekstra beina i en ytre rad med
      // `legs > 2` (dagens regel, uendret: gamle tilstander tegnes som før).
      const wraps = stirrupKind(rows[rowIdx], rowIdx) !== 'outer';
      let snap = null;
      let best = wraps ? Infinity : Math.min(pitch / 2, 1.5 * touch);
      for (const bar of hookable) {
        // Et hjørnejern som ligger an mot den ytre bøylas bein, er allerede omfart av
        // den — det er «brukt». Uten dette ville et indre bein uten vindu vandret ut
        // til hjørnet (MÅLT: 2Ø12 i ±449 og fire indre bein ga bein i −449 og +449,
        // 11 mm fra ytterbeina, og to bein som byttet side).
        if (wraps && (Math.abs(bar.y - y0) <= (bar.dia + frameDia) / 2 + 1e-6
          || Math.abs(bar.y - y1) <= (bar.dia + frameDia) / 2 + 1e-6)) continue;
        if (extraTaken !== null && Math.abs(bar.y - extraTaken) < 1e-9) continue;
        const d = Math.abs(bar.y - even);
        if (d < best && !taken.some((y) => Math.abs(y - bar.y) < 1e-9)) {
          best = d;
          snap = bar.y;
        }
      }
      return snap;
    };
    // SPEILPAR, utenfra og inn, og midtplassen til slutt (gjennomgangsrunden). Et par
    // snappes BEGGE eller INGEN av dem: finnes det bare ett ledig jern til to bein, ville
    // det ene beinet omfart et jern og det andre stått i tom betong, og bøyla blitt
    // skjev. Nå står begge på sin jevne, symmetriske plass. MÅLT før: 3Ø16 og én indre
    // bøyle ga beina [0, 153,3]; nå [−153,3, 153,3].
    //
    // Med symmetriske jern og vinduet til en ytre rad (alle tilstander fra før v6) kan
    // to plasser aldri konkurrere om samme jern (vinduet er < pitch/2), og et jern finnes
    // for den ene plassen nøyaktig når speilet finnes for den andre — så de gamle beina
    // er uendret.
    // DET ENKLE OPPSETTET (én ytre rad, alle tilstander fra før v6): den gamle løkka,
    // linje for linje — figuren for gamle tilstander skal være bit-identisk.
    function snapSimple() {
      const result = new Array(n);
      for (let j = 0; j < Math.floor(n / 2); j++) {
        const k = n - 1 - j;
        const a = findSnap(j, null);
        const b2 = a === null ? null : findSnap(k, a);
        const both = a !== null && b2 !== null;
        result[j] = { y: both ? a : evenAt(j), snapped: both };
        result[k] = { y: both ? b2 : evenAt(k), snapped: both };
        taken.push(result[j].y, result[k].y);
      }
      if (n % 2 === 1) {
        const j = (n - 1) / 2;
        const s = findSnap(j, null);
        result[j] = { y: s === null ? evenAt(j) : s, snapped: s !== null };
        taken.push(result[j].y);
      }
      return result;
    }
    // FLERE RADER (sluttrunden): beina skal ALDRI falle oppå hverandre eller bytte
    // rekkefølge. MÅLT før: 169 av 3000 tilfeldige bjelker hadde to bein < 8 mm fra
    // hverandre uten en eneste melding (b = 400, 6Ø20, indre 4 bein + binder 2 bein ga
    // indre ±29/±87 og bindere ±22,9; en lukket bøyle ble 4,4 mm bred). Årsaken var at
    // hvert bein snappet til nærmeste jern uansett hvor naboene sto.
    //
    // Nå: speilparene tas utenfra og inn som før, men hvert bein må ligge minst
    // `legGap` fra naboen til venstre og la det være plass til ALLE beina som ennå
    // ikke er plassert mellom seg og naboen til høyre. Et bein som ikke får et eget
    // jern innenfor det vinduet, får en jevn plass mellom sine plasserte naboer. Paret
    // snappes begge eller ingen. Rekkefølgen kan da ikke snu, og to bein kan bare bli
    // for nære når det rett og slett er for mange bein for bredden — det sier
    // `validate()` fra om (`stirrup_legs_too_close`).
    function snapOrdered() {
      const result = new Array(n);
      const diaOf = (j) => (j < 0 || j >= n ? frameDia : Math.max(0, Number(rows[slots[j]].dia) || 0));
      const gap = (a, b2) => legGap(diaOf(a), diaOf(b2), state.spacing);
      const posOf = (j) => (j < 0 ? y0 : j >= n ? y1 : result[j].y);
      // Summen av minsteavstandene fra bein `a` til bein `b2` gjennom alle mellom.
      const chain = (a, b2) => {
        let sum = 0;
        for (let i = a; i < b2; i++) sum += gap(i, i + 1);
        return sum;
      };
      const manual = taken.slice();
      const pick = (j, target, lo, hi, also, prefer = target) => {
        const rowIdx = slots[j];
        const dia = diaOf(j);
        const wraps = stirrupKind(rows[rowIdx], rowIdx) !== 'outer';
        const touch = hookable.reduce((mx, p) => Math.max(mx, (p.dia + dia) / 2), 0);
        let best = wraps ? Infinity : Math.min(pitch / 2, 1.5 * touch);
        let snap = null;
        for (const bar of hookable) {
          if (wraps && (Math.abs(bar.y - y0) <= (bar.dia + frameDia) / 2 + 1e-6
            || Math.abs(bar.y - y1) <= (bar.dia + frameDia) / 2 + 1e-6)) continue;
          if (bar.y < lo - 1e-9 || bar.y > hi + 1e-9) continue;
          if (also !== null && Math.abs(bar.y - also) < 1e-9) continue;
          if (manual.some((y) => Math.abs(y - bar.y) < legGap(dia, dia, state.spacing) - 1e-9)) continue;
          const d = Math.abs(bar.y - target);
          // Like langt fra målet: ta jernet nærmest speilbildet av parets første bein,
          // så paret blir symmetrisk når jernene er det (målt før: 15Ø20 ga en indre
          // bøyle i [−98,6, 49,3] fordi to jern lå nøyaktig like langt fra målet).
          const tie = snap !== null && Math.abs(d - best) < 1e-6;
          if (tie ? Math.abs(bar.y - prefer) < Math.abs(snap - prefer) - 1e-9 : d < best) {
            best = Math.min(best, d);
            snap = bar.y;
          }
        }
        return snap;
      };
      let j = 0;
      let k = n - 1;
      while (j <= k) {
        const L = posOf(j - 1);
        const R = posOf(k + 1);
        const c = k - j + 1;
        const even = (i) => L + ((i - j + 1) * (R - L)) / (c + 1);
        if (j === k) {
          const s = pick(j, even(j), L + gap(j - 1, j), R - gap(j, j + 1), null);
          result[j] = { y: s === null ? even(j) : s, snapped: s !== null };
          break;
        }
        const a = pick(j, even(j), L + gap(j - 1, j), R - chain(j, k + 1), null);
        const b2 = a === null ? null : pick(k, even(k), a + chain(j, k), R - gap(k, k + 1), a, L + R - a);
        const both = a !== null && b2 !== null;
        result[j] = { y: both ? a : even(j), snapped: both };
        result[k] = { y: both ? b2 : even(k), snapped: both };
        j += 1;
        k -= 1;
      }
      return result;
    }
    const n = slots.length;
    const result = isSimpleStirrupSetup(state)
      ? snapSimple()
      : snapOrdered();
    slots.forEach((rowIdx, j) => auto.push({ rowIdx, y: result[j].y, snapped: result[j].snapped }));
  } else {
    // Ingen bredde å fordele over: beina står i midten, usnappet. Figuren
    // tegner dem ikke (den krever `innerW > 0`), men tallene finnes.
    slots.forEach((rowIdx) => auto.push({ rowIdx, y: (y0 + y1) / 2, snapped: false }));
  }

  const out = [];
  rows.forEach((st, i) => {
    const kind = stirrupKind(st, i);
    const base = {
      row_id: st.id, row_index: i, kind, dia: num(st.dia), spacing: num(st.spacing), fywk: num(st.fywk),
    };
    const m = manualOf(st);
    if (m) {
      m.slice().sort((a, b2) => a - b2)
        .forEach((y) => out.push({ ...base, y, outer: false, snapped: false, manual: true }));
      return;
    }
    const mine = auto.filter((a) => a.rowIdx === i)
      .map((a) => ({ ...base, y: a.y, outer: false, snapped: a.snapped, manual: false }));
    if (i === outerIdx) {
      out.push({ ...base, y: y0, outer: true, snapped: false, manual: false });
      out.push(...mine);
      out.push({ ...base, y: y1, outer: true, snapped: false, manual: false });
    } else {
      out.push(...mine);
    }
  });
  return out;
}


/**
 * UI-hjelperen for `dc`: `overdekning + bøyle + Ø/2`, der bøyla bare teller når
 * tverrsnittet har en (se `stirrupCoverDia`). Ligger her og ikke i `ui.js`
 * fordi den definerer hva `dc` BETYR (avstand til jernets SENTER), og den
 * definisjonen hører sammen med `layerCentroidZ`.
 *
 * Brukes som STARTVERDI for et lag uten nabo på samme kant. Har laget en
 * nabo, er det `stackedDc` under som gjelder — se den for hvorfor.
 *
 * @param {{cover:number, stirrup_dia:number}} state
 * @param {number} dia
 */
export function suggestedDc(state = {}, dia) {
  return num(state.cover) + stirrupCoverDia(state) + num(dia) / 2;
}

/**
 * Minste fri avstand mellom parallelle stenger/lag, EC2 8.2(2): den STØRSTE av
 * `k1·Ø`, `(d_g + k2)` og et gulv på 20 mm. Gulvet er `MIN_CLEAR_SPACING` fra
 * `section.js` — samme konstant som validerer bredden, ikke et nytt magisk
 * tall. `k1`/`k2` er NA-parametere (anbefalt 1 og 5); `d_g` er ikke det, men
 * inngår i samme formel.
 *
 * Fri avstand er OVERFLATE TIL OVERFLATE — senteravstand er dette pluss
 * halve summen av de to diametrene (§0, plan-notatet). Det er her det er
 * lettest å ta feil i hele runden.
 *
 * @param {number} dia stangdiameter [mm]
 * @param {{k1?:number, k2?:number, d_g?:number}} [spacing]
 * @returns {number} fri avstand [mm]
 */
export function minClearDistance(dia, spacing = {}) {
  const k1 = Number(spacing.k1 ?? 1);
  const k2 = Number(spacing.k2 ?? 5);
  const dg = Number(spacing.d_g ?? 16);
  return Math.max(k1 * Number(dia || 0), dg + k2, MIN_CLEAR_SPACING);
}

/** To lag med ulik diameter: den STØRSTE styrer. EC2 sier ikke hvilken; den
 *  største er den konservative og eneste entydige lesningen. */
export function minClearBetween(diaA, diaB, spacing = {}) {
  return minClearDistance(Math.max(Number(diaA || 0), Number(diaB || 0)), spacing);
}

/** Lagene på `edge`, sortert etter STIGENDE dc (ytterst først). Ikke-endelige
 *  dc behandles som Infinity, så de havner sist og blir aldri referanse. */
export function layersOnEdge(layers = [], edge) {
  return layers
    .filter((l) => l && l.edge === edge)
    .slice()
    .sort((a, b) => (Number.isFinite(a.dc) ? a.dc : Infinity)
                  - (Number.isFinite(b.dc) ? b.dc : Infinity));
}

/** Laget lengst INN fra kanten (størst endelig dc), eller null. */
export function innermostLayer(layers = [], edge) {
  const on = layersOnEdge(layers, edge).filter((l) => Number.isFinite(l.dc));
  return on.length ? on[on.length - 1] : null;
}

/**
 * `dc` for et NYTT lag på `edge` med diameter `dia`, stablet UTENFOR det
 * lengste inn liggende laget på samme kant (bestillingens punkt 2 og 7). Uten
 * nabo faller den tilbake på `suggestedDc` — det opprinnelige, enkle tilfellet.
 *
 * @param {object} state
 * @param {string} edge `'bottom'` eller `'top'`
 * @param {number} dia
 */
export function stackedDc(state = {}, edge, dia) {
  const inner = innermostLayer(state.layers, edge);
  if (!inner) return suggestedDc(state, dia);
  // RADEN er enheten i stakken (v6 §1.1): ligger det innerste laget i en delt
  // rad, er det radens innerkant (største Ø) og radens største Ø som teller.
  // For et lag alene i sin rad er `rowStackRef` laget selv, og regnestykket er
  // linje for linje det gamle.
  const row = layerRows(state.layers).find((r) => r.layers.includes(inner));
  const ref = rowStackRef(row ? row.layers : [inner]);
  return ref.layer.dc + (ref.layer.dia + dia) / 2
       + minClearBetween(ref.maxDia, dia, state.spacing);
}

/**
 * Referansen en rad gir til raden innenfor: laget med innerste FLATE
 * (`dc + Ø/2`, altså den største Ø når lagene er auto-plassert) og radens
 * største Ø, som er den `minClearBetween` skal bruke (v6 §1.1).
 * Ikke-endelige `dc` hoppes over så lenge det finnes en endelig.
 */
function rowStackRef(members) {
  let ref = members[0];
  let maxDia = members[0].dia;
  for (const l of members) {
    if (num(l.dia) > num(maxDia)) maxDia = l.dia;
    const face = num(l.dc) + num(l.dia) / 2;
    const refFace = num(ref.dc) + num(ref.dia) / 2;
    if (Number.isFinite(face) && (!Number.isFinite(refFace) || face > refFace)) ref = l;
  }
  return { layer: ref, maxDia };
}

/**
 * Regner `dc` på nytt for alle lag som IKKE er låst (`dc_auto: true`),
 * kant for kant, ytterst-til-innerst-uavhengig — sorteringen skjer på `dc`,
 * ikke arrayrekkefølge (§3.2). Et låst lag (`dc_auto: false`) beholder sin
 * `dc` urørt, men fungerer FORTSATT som referanse for det neste laget: en
 * bruker som har overstyrt ett lag skal ikke se de andre stable seg oppå det.
 *
 * Ren funksjon: returnerer en NY array og bevarer rekkefølgen fra
 * `state.layers` — kalleren (`store.js`) trenger ikke vite at det har skjedd
 * en sortering underveis.
 *
 * @param {object} state
 * @returns {Array<object>}
 */
export function recomputeAutoDc(state = {}) {
  const layers = (state.layers || []).map((l) => ({ ...l }));
  // RADER (v6 §1.1): raden er enheten i stakken. Hvert lag i raden får
  // `dc = radens ytterkant + Ø_egen/2`, så Ø16 og Ø12 i samme rad ligger an mot
  // samme bøyle med ULIK `dc`. Radene sorteres på sitt minste `dc`; for et lag
  // alene er det lagets `dc`, og sorteringen er den gamle `layersOnEdge`.
  const rows = layerRows(layers);
  const key = (r) => r.layers.reduce((m, l) => (Number.isFinite(l.dc) && l.dc < m ? l.dc : m), Infinity);
  for (const edge of ['bottom', 'top']) {
    let prev = null;
    const onEdge = rows.filter((r) => r.edge === edge).sort((a, b) => key(a) - key(b));
    for (const row of onEdge) {
      // Et LÅST lag i raden bestemmer radens ytterkant: de andre lagene i raden
      // legger seg an mot samme flate, slik at raden forblir én rad.
      const locked = row.layers.find((l) => !l.dc_auto && Number.isFinite(num(l.dc)));
      for (const layer of row.layers) {
        if (!layer.dc_auto) continue;
        if (locked) layer.dc = locked.dc + (layer.dia - locked.dia) / 2;
        else if (prev) {
          layer.dc = prev.layer.dc + (prev.layer.dia + layer.dia) / 2
                   + minClearBetween(prev.maxDia, rowMaxDia(row), state.spacing);
        } else layer.dc = suggestedDc(state, layer.dia);
      }
      prev = rowStackRef(row.layers); // også når laget er låst — et låst lag er referanse.
    }
  }
  return layers;
}

/** Radens største Ø, som den rå verdien (slik `minClearBetween` alltid har fått den). */
function rowMaxDia(row) {
  return row.layers.reduce((m, l) => (num(l.dia) > num(m) ? l.dia : m), row.layers[0].dia);
}

/**
 * Nytt armeringslag med fornuftige verdier for gjeldende tverrsnittstype.
 * Plate får `spacing`-modus, bjelke får `bars` — det er tverrsnittstypen, ikke
 * brukeren, som avgjør hvilken regnemåte som gir mening.
 *
 * `dc_auto: true` med vilje: et nytt lag skal flytte seg når diameteren
 * endres, helt til brukeren selv skriver en verdi i `d_c`-feltet (§3.1).
 *
 * @param {object} state
 * @param {object} [patch]
 */
export function createLayer(state = {}, patch = {}) {
  const isSlab = state.sectionType === 'slab';
  const dia = patch.dia !== undefined ? num(patch.dia) : isSlab ? DEFAULT_SLAB_BAR_DIA : 20;
  const base = isSlab
    ? { mode: 'spacing', dia, spacing: DEFAULT_SLAB_BAR_SPACING }
    : { mode: 'bars', dia, count: 3 };
  return normaliseRowFields({
    id: patch.id || 'L1',
    ...base,
    edge: 'bottom',
    dc: suggestedDc(state, dia),
    dc_auto: true,
    ...patch,
    dia,
  });
}

/**
 * De nye radfeltene (v6 §1.1) normaliseres ved fabrikken, slik at en fil, en
 * lenke og UI-en gir samme form. Et felt uten verdi FJERNES i stedet for å stå
 * som `null`: et lag uten de nye feltene skal se ut akkurat som før v6, ned til
 * nøklene, ellers ville lagrede filer og delte lenker endret seg uten grunn.
 *
 * - `row_with`: tom/`null` ⇒ fjernet (egen rad); ellers en streng.
 * - `spacing` i et BJELKElag: ikke et tall > 0 ⇒ fjernet (auto-plassering).
 *   Platelagets `spacing` er regnemåten selv og røres ikke.
 * - `y_offset`: ikke et endelig tall ⇒ fjernet (0).
 */
export function normaliseRowFields(layer) {
  const out = layer;
  if ('row_with' in out) {
    if (out.row_with === null || out.row_with === undefined || out.row_with === '') delete out.row_with;
    else out.row_with = String(out.row_with);
  }
  if (out.mode !== 'spacing' && 'spacing' in out) {
    const s = num(out.spacing);
    if (s > 0) out.spacing = s;
    else delete out.spacing;
  }
  if ('y_offset' in out) {
    const o = num(out.y_offset);
    if (Number.isFinite(o)) out.y_offset = o;
    else delete out.y_offset;
  }
  return out;
}

/**
 * De tre lastkombinasjonstypene. `uls` er den eneste som kontrolleres mot
 * KAPASITET; `characteristic` og `quasi_permanent` er bruksgrensetyper og går
 * til SLS-kapittelet i stedet (`engine.py:_compute_sls`). En SLS-rad får
 * `checked: false` i bruddgrensedelen og vises nedtonet der.
 */
export const COMBO_TYPES = Object.freeze(['uls', 'characteristic', 'quasi_permanent']);

/**
 * De to typene som går til bruksgrensekapittelet. EGEN liste, avledet av
 * ingenting: `COMBO_TYPES.filter(t => t !== 'uls')` ville bundet SLS-utvalget
 * til at ULS for alltid er den ene resten — en ny bruddgrensetype (f.eks. en
 * ulykkeslast) ville da havnet i SLS uten at noen skrev det.
 */
export const SLS_COMBO_TYPES = Object.freeze(['characteristic', 'quasi_permanent']);

/** Er raden en bruksgrenserad? ÉN kilde til spørsmålet, slik at UI, nyttelast
 * og rapport ikke kan svare hver sitt. */
export function isSlsCombo(combo) {
  return SLS_COMBO_TYPES.includes(combo?.type);
}

/** Finnes det en bruksgrenserad i det hele tatt? Styrer BÅDE om SLS-boksen i
 * skjemaet vises og om motoren i det hele tatt bygger `result.sls` — de to
 * skal dukke opp og forsvinne sammen, ellers finnes det en rubrikk uten svar
 * eller et svar uten rubrikk. */
export function hasSlsCombo(state) {
  return (state?.combos || []).some(isSlsCombo);
}

/**
 * Ny lastkombinasjon. Ligger her, ved siden av `createLayer`, av samme grunn:
 * begge er per-rad-fabrikker som `store.js` (nye rader) og `serialize.js`
 * (normalisering av lastede filer, §5) kaller på samme måte.
 *
 * INGEN `direction` LENGER (endringsrunde 4 §1.2): retningen ER fortegnet på
 * `M_Ed`. `M_Ed <= 0` er feltmoment, `M_Ed > 0` er støttemoment — se
 * `section.js:thetaFor`. En rad uten eget valg er `M_Ed: 0`, som per regelen
 * betyr feltmoment, akkurat som den gamle default-retningen gjorde.
 *
 * `V_Ed` er nytt (§3.4/§4.1c): en STØRRELSE, fortegnet betyr ingenting for
 * skjærkapasiteten.
 *
 * `type` (STEG 2): normaliseres til en av `COMBO_TYPES`, ELLERS `'uls'` — den
 * konservative retningen, siden en `uls`-rad BLIR kontrollert. Normaliseringen
 * MÅ stå ETTER `...patch`: fabrikken har ingen egen notat-kanal (den som
 * kaller melder fra, se `serialize.js`), men skal likevel aldri slippe gjennom
 * en ukjent/manglende type fra en fil eller et API-kall.
 *
 * @param {object} state
 * @param {object} [patch]
 */
export function createCombo(state = {}, patch = {}) {
  const id = patch.id || 'C1';
  const out = {
    id,
    type: 'uls',
    N_Ed: 0,
    M_Ed: 0,
    V_Ed: 0,
    ...patch,
  };
  out.type = COMBO_TYPES.includes(out.type) ? out.type : 'uls';
  // Navnet settes ETTER at typen er normalisert, og AV den — ellers ville en
  // rad opprettet med `{type: 'quasi_permanent'}` fått «ULS 3» ved fødselen.
  if (out.name === undefined || out.name === null) out.name = autoComboName(id, out.type);
  return out;
}

/**
 * Hva en lastkombinasjon heter når brukeren ikke har døpt den selv.
 *
 * ORDET FORAN ER TYPEN, IKKE ALLTID «ULS». Navnet ble laget av id-en alene, så
 * hver rad het «ULS n» uansett hva den var: en kvasi-permanent rad sto som
 * «ULS 3» i tabellen, i SLS-kortet («ULS 3 Quasi-permanent») og i advarslene
 * som navngir den dimensjonerende raden. Etiketten sa altså det motsatte av
 * radens egen type, på det stedet leseren stoler mest på den.
 *
 * En rad UTEN navn er ikke et alternativ: rapportens kombinasjonstabell og
 * advarslene peker på raden ved navn, og å kreve at brukeren finner på et navn
 * for hver rad er nettopp den friksjonen som ikke skal finnes. Brukeren kan
 * fortsatt overskrive — se `isAutoComboName`.
 */
export const COMBO_TYPE_NAMES = Object.freeze({
  uls: 'ULS',
  characteristic: 'Characteristic',
  quasi_permanent: 'Quasi-permanent',
});

/** `('C3', 'quasi_permanent')` → `'Quasi-permanent 3'`. Tom streng for et id uten nummer. */
export function autoComboName(id, type) {
  const nr = /^C(\d+)$/.exec(String(id || ''));
  if (!nr) return '';
  return `${COMBO_TYPE_NAMES[type] || COMBO_TYPE_NAMES.uls} ${nr[1]}`;
}

/**
 * Er navnet ETT modulen fant på selv, eller ett brukeren har skrevet?
 *
 * Spørsmålet må stilles mot ALLE typene, ikke bare mot radens nåværende: det er
 * nettopp når typen nettopp ble endret at navnet skal følge etter. «ULS 3» på en
 * rad som akkurat ble kvasi-permanent er et navn ingen valgte, og skal byttes.
 * «Egenvekt + snø» er valgt, og skal stå.
 */
export function isAutoComboName(name, id) {
  if (name === undefined || name === null || name === '') return true;
  return COMBO_TYPES.some((t) => autoComboName(id, t) === name);
}

/**
 * Ny bøylerad. Ligger her, sammen med `createLayer` og `createCombo`, av samme
 * grunn: alle tre er per-rad-fabrikker som `store.js` (nye rader) og
 * `serialize.js`/`replaceState` (normalisering av en lastet fil) kaller likt,
 * slik at en rad fra en fil ikke kan ha en annen form enn en rad fra UI-en.
 *
 * `dia` KOMMER FRA KONSTANTEN, IKKE FRA TILSTANDEN.
 * Feltet «Stirrup Ø» i geometriseksjonen og bøylas `dia` var to uavhengige
 * verdier: det første styrte jernenes plassering og `dc` (`suggestedDc`), det
 * andre skjærkapasiteten og bøyletegningen. Ingen validering bandt dem, så
 * Ø10 i skjærraden ga jern regnet med Ø8 og en bøyle tegnet 2 mm inn i
 * armeringen. Så ble de bundet med en synkronisering — men to felt for ett
 * fysisk jern er ikke løst ved å holde dem i takt; synkroniseringen er bare et
 * vedlikeholdskrav. Geometrifeltet er nå borte, og raden er eneste kilde:
 * `stirrupCoverDia` leser den groveste diameteren blant radene.
 *
 * `alpha: 90` er PÅKREVD, ikke pynt: `section.js` sin `stirrup_alpha_unsupported`
 * avviser alt annet enn nøyaktig 90 i v1, og en rad uten feltet ville gitt
 * «α = undefined°» på hver eneste kjøring.
 *
 * `fywk` arves fra hovedarmeringens `fyk` — bøyler kommer i praksis fra samme
 * stålkvalitet, og et nytt felt som starter på 500 mens brukeren har valgt
 * B400 er en felle. Brukeren kan overskrive.
 *
 * @param {object} state
 * @param {object} [patch]
 */
export function createStirrup(state = {}, patch = {}) {
  const fyk = num((state.steel || {}).fyk);
  const out = {
    id: patch.id || 'S1',
    dia: DEFAULT_STIRRUP_DIA,
    spacing: DEFAULT_STIRRUP_SPACING,
    legs: 2,
    // Bare innenfor 400–600 MPa (EC2 3.2.2(3)); ellers 500 — en ny rad skal ikke arve
    // en verdi `validate()` avviser (sluttrunden).
    fywk: fyk >= 400 && fyk <= 600 ? fyk : 500,
    alpha: 90,
    ...patch,
  };
  // v6 §1.2. Samme prinsipp som `normaliseRowFields`: et felt uten (gyldig)
  // verdi fjernes, og raden faller tilbake på standarden — `kind` etter
  // posisjonen (`stirrupKind`), `leg_y` automatisk. En ukjent type fra en fil
  // rettes her ved døra, som `createCombo` gjør med `type`, i stedet for å
  // nå motoren.
  if ('kind' in out) {
    const k = typeof out.kind === 'string' ? out.kind.trim().toLowerCase() : null;
    if (k && STIRRUP_KINDS.includes(k)) out.kind = k;
    else delete out.kind;
  }
  if ('leg_y' in out) {
    if (Array.isArray(out.leg_y)) out.leg_y = out.leg_y.map((v) => num(v));
    else delete out.leg_y;
  }
  return out;
}

/**
 * Bøylens tverrsnittsareal, `legs · π·Ø²/4` [mm²]. EC2 6.2.3: alle ben i
 * samme skjæresnitt bidrar. Egen funksjon, ikke bare `legs * barArea(dia)`
 * inline — `payload.js` og `section.js` skal begge lese DENNE, ikke regne sin
 * egen kopi (samme begrunnelse som `barPositions`, se hodekommentaren).
 *
 * @param {{dia:number, legs:number}} st
 * @returns {number} A_sw [mm²]
 */
export function stirrupArea(st = {}) {
  return num(st.legs) * barArea(st.dia);
}

/**
 * Én bøylerads `A_sw/s` [mm²/mm] — det VRds og Asw_s_required faktisk bruker.
 *
 * EN IKKE-POSITIV SENTERAVSTAND GIR 0, IKKE `Infinity`.
 *
 * Motoren har alltid hoppet over en slik rad (`engine.py`, bøyleløkka:
 * `if spacing <= 0: continue`), mens denne delte på null. MÅLT før denne
 * linja, med `spacing = 0`: JS-sida fikk `A_sw/s = Infinity`, og
 * `asw_below_minimum` i `section.js` sammenliknet `Infinity < minstekravet` —
 * altså USANT, så ingen advarsel. Motoren, som hoppet over raden, regnet
 * samtidig snittet som HELT UTEN skjærarmering. De to halvdelene beskrev to
 * ulike snitt, og ingen av dem sa fra.
 *
 * At feilen nå også fanges som en egen valideringsfeil i `section.js`
 * (`stirrup_spacing_not_positive`) gjør ikke denne vakten overflødig: en
 * lagret fil eller en delt lenke kan bære tallet inn i en hvilken som helst
 * annen leser av denne funksjonen, og `Infinity` sprer seg stille videre.
 *
 * @param {{dia:number, legs:number, spacing:number}} st
 */
export function aswPerSpacing(st = {}) {
  const spacing = num(st.spacing);
  return spacing > 0 ? stirrupArea(st) / spacing : 0;
}

/**
 * Summen av `A_sw/s` over ALLE bøylerader [mm²/mm]. Riktig for parallelle
 * bøylesett med ulik senteravstand — det er derfor `shear.stirrups` er en
 * LISTE fra dag én, selv om UI-en i v1 bare tilbyr én rad (plan v3 §3.2).
 *
 * @param {Array<object>} list
 */
export function totalAswPerSpacing(list = []) {
  return list.reduce((sum, st) => sum + aswPerSpacing(st), 0);
}
