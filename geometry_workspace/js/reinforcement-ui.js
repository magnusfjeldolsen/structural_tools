/**
 * reinforcement-ui.js — «Forsterkning»-fanen: lastene i venstre panel,
 * kreftene i skjøtene og effekten på tverrsnittet i høyre.
 *
 * To ansvar, holdt fra hverandre:
 *   1. `computeReinforcement()` — broen fra modellen (store) til den rene
 *      mekanikken i `joints.js`/`reinforcement.js`. All enhetsomregning skjer
 *      her, ett sted, slik at panelet aldri regner selv.
 *   2. `ReinforcementPanel` — rendering og hendelser. Panelet regner ingenting.
 *
 * Skjøtene REDIGERES i venstre panel (skjøtelista, se `ui.js` §5 i
 * interaksjonsplanen) — denne fanen er lese/resultat-visning pluss de
 * globale lastfeltene, som ikke hører til noen enkelt skjøt eller form.
 *
 * ------------------------------------------------------------------
 * VIKTIG — ES* kommer fra HALVPLANET, ikke grafen (§8 i joints-planen)
 * ------------------------------------------------------------------
 * `halfPlaneParts(joint, shapes, side)` er `groupParts` til `shearFlow`, og
 * `fullSectionParts(shapes)` er `section`. Grafen (`buildGraph`/`jointGroup`
 * fra joints.js) brukes KUN til å rute aksialleddet ΔN og til advarsler
 * (former uten skjøt, statisk ubestemte oppsett) — ALDRI til ES*.
 *
 * ------------------------------------------------------------------
 * TO LASTTILSTANDER — superposisjon (§3)
 * ------------------------------------------------------------------
 * `loads.before` virker på tverrsnittet av bare `existing`-formene,
 * `loads.after` på det sammensatte. Per skjøt: q_før (bare hvis skjøten
 * ligger helt inne i eksisterende materiale), q_etter, q_V,tot = |q_før| +
 * |q_etter|, q_N (fra grafen/ΔN), q_tot = q_V,tot + q_N. Er ALLE former
 * `existing`, er dette en ren kontroll av en eksisterende konstruksjon:
 * «etter»-tilstanden, aksialfordelingen, ΔN/L og Volkersen skjules, og bare
 * «før» og skjærstrømmen vises (`allExisting` under).
 *
 * ------------------------------------------------------------------
 * ENHETER — den eneste omregningsplassen i UI-laget
 * ------------------------------------------------------------------
 * Geometrien (former OG skjøter) ligger i arbeidsenheten (mm/cm/m).
 * Mekanikken i joints.js/reinforcement.js regner i N og mm. Derfor bygges
 * `shapesMm`/`jointsMm` her — punktene skalert med k = mm per arbeidsenhet —
 * ÉN gang, og alt av `halfPlaneParts`/`fullSectionParts`/`buildGraph` regner
 * på de skalerte kopiene. `bondWidth` og forbinderfeltene er allerede
 * absolutte mm/kN/N-mm² (se `store.js`) og skal IKKE skaleres.
 */

import { unitInfo, lengthLabel } from '../../cad2d/js/core/units.js';
import { neighborTolerance } from '../../cad2d/js/geometry/polygon.js';
import {
  sectionEA,
  compareStates,
  axialSplit,
  axialTransfer,
  axialInGroup,
  shearFlowBiaxial,
  axesComparison,
  gammaMethod,
  anchorFlow,
  connectorStiffness,
  kNtoN,
  kNmToNmm,
  NtokN,
} from './reinforcement.js';
import { slipModulus, interfaceStiffness } from './connection-stiffness.js';
import { materialRho } from './materials.js';
import { derivationModel, DERIVATION_ASSUMPTIONS, sci, n, q, pct } from './derivation.js';
import {
  sidesOfJoint,
  buildGraph,
  jointGroup,
  danglingShapes,
  overConstrained,
  fullSectionParts,
  halfPlaneParts,
  jointContactLength,
} from './joints.js';
import { JOINT_COLOR, effectiveJoints, autoJointOverlaps } from './store.js';
import { jointForceFigureSvg } from './joint-force-figure.js';
import { computeLine, lineInputsHtml, bindLineInputs, lineOutputHtml, lineDetailsHtml, aiPrompt, lineConventionHtml, qTableTsv, bindZoneStrip } from './line-ui.js';

/* ------------------------------------------------------------------ *
 * Tallformatering
 * ------------------------------------------------------------------ */

/*
 * Formatererne bor i `derivation.js`, ikke her. Grunnen er at utledningen må
 * kunne lastes uten importer (testriggen laster moduler som `data:`-URL), og
 * da må tallformateringen ligge i den fila som ikke importerer noe. De
 * re-eksporteres herfra slik at panelets offentlige API er uendret.
 */
export { sci, n, q };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------------------------------------------ *
 * §14.1 — ρ_m per del, ikke per skjøt
 * ------------------------------------------------------------------ *
 * Densiteten er en egenskap ved TREET, ikke ved skjøten. Den skulle derfor
 * ikke skrives inn på nytt for hver eneste skjøt. `shape.material.rho` er
 * kilden; skjøtens egne ρ-felt er overstyringen.
 *
 * DEN UKRENKELIGE REGELEN: et tall brukeren har skrevet inn vinner ALLTID.
 * Auto-utledningen fyller bare tomme felt, og den skriver alltid fra seg hvor
 * tallet kom fra — et tall som dukker opp av seg selv i en beregning som skal
 * signeres, må kunne spores tilbake til noe.
 */

/** Er dette et tall brukeren faktisk har oppgitt? Tomt felt gir `''` ⟹ nei. */
function givenNumber(v) {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : null;
}

/**
 * Laveste ρ_m blant formene på én side av skjøten.
 *
 * Er det flere former med ulik densitet på samme side, velges den LAVESTE.
 * Det er konservativt for `K_ser` (som går som ρ^1,5), altså gir lavere
 * samvirkegrad og større beregnet nedbøyning — den trygge veien når verktøyet
 * må gjette. At det ble gjettet, står i `multi`, og skrives ut i fanen.
 *
 * @param {string[]} ids Formene på siden (`sides.aSide` / `sides.bSide`)
 * @param {Map<string, Object>} byId
 * @returns {{rho: number, label: string, shape: string, multi: boolean}|null}
 */
function sideRho(ids, byId) {
  const found = [];
  for (const id of ids || []) {
    const s = byId.get(id);
    if (!s) continue;
    const r = materialRho(s.material);
    if (r === undefined) continue;
    found.push({ rho: r, label: (s.material && s.material.name) || '', shape: s.name || String(id) });
  }
  if (!found.length) return null;
  let best = found[0];
  for (const f of found) if (f.rho < best.rho) best = f;
  const multi = found.some((f) => Math.abs(f.rho - best.rho) > 1e-9);
  return { ...best, multi };
}

function num(v, fallback = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}


/* ------------------------------------------------------------------ *
 * 1. Broen: modell → mekanikk
 * ------------------------------------------------------------------ */

/**
 * Regner ut alt «Forsterkning»-fanen (og skjøtelista i venstre panel) viser.
 *
 * @param {Object} state  store.state
 * @returns {Object|null} null hvis det ikke finnes noe å regne på
 */
export function computeReinforcement(state) {
  if (!state) return null;
  const unit = state.unit || 'mm';
  const k = unitInfo(unit).toMillimetres;

  const shapesRaw = (state.shapes || []).filter(
    (s) => s && s.include !== false && Array.isArray(s.points) && s.points.length >= 3
  );
  // Tegnede og automatiske skjøter (#61) — de automatiske ligger langs
  // felles kanter mellom eksisterende og ny del.
  const jointsRaw = effectiveJoints(state);

  const scalePts = (pts) => pts.map(([x, y]) => [x * k, y * k]);
  const shapesMm = shapesRaw.map((s) => ({ ...s, points: scalePts(s.points) }));
  const jointsMm = jointsRaw.map((j) => ({
    ...j,
    a: [j.a[0] * k, j.a[1] * k],
    b: [j.b[0] * k, j.b[1] * k],
  }));
  const tol = neighborTolerance(shapesMm);

  const shapeByIdRaw = new Map(shapesRaw.map((s) => [s.id, s]));
  const shapeByIdMm = new Map(shapesMm.map((s) => [s.id, s]));
  const newIds = new Set(shapesRaw.filter((s) => s.stage === 'new').map((s) => s.id));
  const existingShapesMm = shapesMm.filter((s) => !newIds.has(s.id));
  const allExisting = shapesRaw.length > 0 && newIds.size === 0;

  // §8: hele det sammensatte tverrsnittet og bare-eksisterende, som Part[]
  // (per form — mates inn i axialSplit/axialTransfer) og som SectionEA
  // (nøytralakse + EI — mates inn i shearFlow som `section`).
  const sectionParts = fullSectionParts(shapesMm);
  const existingParts = fullSectionParts(existingShapesMm);
  const section = sectionEA(sectionParts);
  const existingSection = sectionEA(existingParts);
  const comparison = compareStates({ existing: existingSection, combined: section });
  // §1 — nøytralakse og hovedakser, eksisterende → sammensatt, med
  // skjevbøyningsadvarselen (§1.2). Ett kall gir hele tabellen.
  const axes = axesComparison({ existing: existingSection, combined: section });

  /** @type {Array<{id, name, color, stage, E, props, EA}>} — visningslista, §3-tabellen. */
  const parts = sectionParts.map((p) => {
    const s = shapeByIdRaw.get(p.id);
    return {
      id: p.id,
      name: s ? s.name : String(p.id),
      color: s ? s.color : '#94a3b8',
      stage: s && s.stage === 'new' ? 'new' : 'existing',
      E: p.E,
      props: p.props,
      EA: p.E * p.props.A,
    };
  });
  const newParts = parts.filter((p) => p.stage === 'new');
  const existingPartsDisplay = parts.filter((p) => p.stage !== 'new');

  // Biaksiell lastmodell (§1 i samvirkeplanen): hver tilstand er
  // {Vy, Vx, N, Mx, My}. `Vy_kN` osv. er visningsverdiene (kN/kNm, det
  // brukeren taster inn); de umerkede feltene er N/Nmm, det mekanikken vil ha.
  const rawLoads = state.loads || {};
  const beforeRaw = rawLoads.before || {};
  const afterRaw = rawLoads.after || {};
  const bridgeLoadState = (raw) => ({
    Vy_kN: num(raw.Vy), Vx_kN: num(raw.Vx), N_kN: num(raw.N), Mx_kNm: num(raw.Mx), My_kNm: num(raw.My),
    Vy: kNtoN(num(raw.Vy)), Vx: kNtoN(num(raw.Vx)), N: kNtoN(num(raw.N)),
    Mx: kNmToNmm(num(raw.Mx)), My: kNmToNmm(num(raw.My)),
  });
  const loads = {
    before: bridgeLoadState(beforeRaw),
    after: bridgeLoadState(afterRaw),
    L_unit: num(rawLoads.L),
    L: num(rawLoads.L) * k,
  };

  // Aksialfordeling over HELE det sammensatte tverrsnittet (§3): hvor mye av
  // N_etter som havner i de nye delene samlet. Udefinert/uinteressant i
  // ren-eksisterende-modus, siden det da ikke finnes noe å forankre.
  const split = allExisting ? null : axialSplit({ N: loads.after.N, parts: sectionParts });
  const transferNew = allExisting
    ? { dN: 0, EA_group: 0, share: 0 }
    : axialTransfer({ N: loads.after.N, parts: sectionParts, groupIds: [...newIds] });
  const anchorNew = anchorFlow({ dN: transferNew.dN, L: loads.L });

  // Grafen (§8.3): KUN til ΔN-ruting og advarsler. ALDRI til ES*.
  const graph = buildGraph(shapesMm, jointsMm, tol);
  const dangling = danglingShapes(shapesMm, jointsMm, graph).map((id) => {
    const s = shapeByIdMm.get(id);
    return s ? s.name : String(id);
  });
  const overC = overConstrained(shapesMm, jointsMm, graph);


  /**
   * Skjøtestivheten per skjøt — K_ser (EC5 tabell 7.1 eller fritt innlagt),
   * ρ_m-kildene og k = rader·K/s. Regnes FØR ΔN fordeles, fordi et statisk
   * ubestemt oppsett fordeles etter stivheten til skjøtene som deler kraften.
   */
  function jointStiffness(raw, jm, sides) {
    const lenMm = Math.hypot(jm.b[0] - jm.a[0], jm.b[1] - jm.a[1]);
    // Standard heftbredde er lengden av linjas SNITT med tverrsnittet, ikke
    // lengden av den tegnede linja — se `jointContactLength`. Et overheng
    // gjorde ellers τ = q/b for lav, alltid til gunst for konstruksjonen.
    const contactMm = jointContactLength(jm, shapesMm);
    const bMm = contactMm > 0 ? contactMm : lenMm;
    const connector = raw.connector || {};

    // §3 — festemiddelstivheten K_ser: EC5 tabell 7.1 og «fritt innlagt»
    // (ETA/produktgodkjenning) er likestilte kilder (kun aktuelt for skruer/
    // mekaniske forbindere — lim har sin egen formel, sveis regnes stiv).
    // `stiffSource` mangler på gamle/nye skjøter ⟹ 'eta', som er nøyaktig det
    // det rå `Kser`-feltet alltid har betydd — ingen stille atferdsendring.
    const stiffState = connector.state === 'ULS' ? 'ULS' : 'SLS';

    // §14.1 — ρ_m hentes fra delene skjøten faktisk treffer, men BARE inn i
    // felt brukeren har latt stå tomme. `sides.aSide`/`sides.bSide` er samme
    // kilde som `aNames`/`bNames`, så det som står i «fra materialet X i Y» er
    // nøyaktig den formen skjøten ligger inntil.
    let rhoSource = null;
    let rho1 = givenNumber(connector.ec5Rho1);
    let rho2 = givenNumber(connector.ec5Rho2);
    {
      const derA = rho1 == null ? sideRho(sides.aSide, shapeByIdMm) : null;
      const derB = rho2 == null ? sideRho(sides.bSide, shapeByIdMm) : null;
      const a = { kind: rho1 != null ? 'input' : derA ? 'material' : 'none', value: rho1 != null ? rho1 : derA ? derA.rho : null,
        label: derA ? derA.label : '', shape: derA ? derA.shape : '', multi: !!(derA && derA.multi) };
      const b = { kind: rho2 != null ? 'input' : derB ? 'material' : 'none', value: rho2 != null ? rho2 : derB ? derB.rho : null,
        label: derB ? derB.label : '', shape: derB ? derB.shape : '', multi: !!(derB && derB.multi) };
      rho1 = a.value;
      rho2 = b.value;
      // `meanDensity()` krever at ρ₁ finnes: den regner √(ρ₁·ρ₂) og gir NaN
      // uten den første. Har bare B-siden en densitet (A er stål, eller linja
      // stikker ut i lufta), er det riktige ett treslag med B sin verdi — ikke
      // et ugyldig geometrisk middel av «ingenting» og 350.
      if (rho1 == null && rho2 != null) {
        rhoSource = { a: b.kind, aValue: b.value, aLabel: b.label, aShape: b.shape, aMulti: b.multi,
          b: 'none', bValue: null, bLabel: '', bShape: '', bMulti: false, swapped: true };
        rho1 = rho2;
        rho2 = null;
      } else {
        rhoSource = { a: a.kind, aValue: a.value, aLabel: a.label, aShape: a.shape, aMulti: a.multi,
          b: b.kind, bValue: b.value, bLabel: b.label, bShape: b.shape, bMulti: b.multi, swapped: false };
      }
    }

    const slip = slipModulus(
          connector.stiffSource === 'ec5'
            ? {
                source: 'ec5',
                fastener: connector.ec5Fastener || 'dowel',
                rho1: rho1 == null ? undefined : rho1,
                rho2: rho2 == null ? undefined : rho2,
                d: connector.ec5D,
                dc: connector.ec5Dc,
                contact: connector.ec5Contact || 'timber-timber',
                state: stiffState,
              }
            : { source: 'eta', Kser: connector.Kser, state: stiffState }
        );
    // Én stivhet inn i BÅDE ΔN-vektingen og γ-metoden (§3.3) — ikke to ulike K.
    const ifStiff = interfaceStiffness({ connector, bondWidth: bMm, slip });
    const kConn = slip && slip.valid
      ? connectorStiffness({ ...connector, Kser: slip.K }, bMm)
      : connectorStiffness(connector, bMm);
    // K_ser (bruksgrense) uansett hvilken tilstand som er valgt: linjeberegningen
    // regner selv både med K_ser og K_u = ⅔·K_ser (#63).
    const slipSer = slipModulus(
      connector.stiffSource === 'ec5'
        ? { source: 'ec5', fastener: connector.ec5Fastener || 'dowel', rho1: rho1 == null ? undefined : rho1,
            rho2: rho2 == null ? undefined : rho2, d: connector.ec5D, dc: connector.ec5Dc,
            contact: connector.ec5Contact || 'timber-timber', state: 'SLS' }
        : { source: 'eta', Kser: connector.Kser, state: 'SLS' }
    );
    return { bMm, connector, slip, slipSer, rhoSource, ifStiff, kConn };

  }
  const stiffById = new Map(
    jointsRaw.map((raw, i) => {
      const sides = sidesOfJoint(jointsMm[i], shapesMm, tol);
      const touchesNew = [...sides.aSide, ...sides.bSide].some((id) => newIds.has(id));
      return [raw.id, { ...jointStiffness(raw, jointsMm[i], sides), touchesNew }];
    })
  );

  const joints = jointsRaw.map((raw, i) => {
    const jm = jointsMm[i];
    const lineLenUnit = Math.hypot(raw.b[0] - raw.a[0], raw.b[1] - raw.a[1]);
    const lenMm = Math.hypot(jm.b[0] - jm.a[0], jm.b[1] - jm.a[1]);

    const sides = sidesOfJoint(jm, shapesMm, tol);
    const aNames = sides.aSide.map((id) => (shapeByIdMm.get(id) || {}).name || String(id));
    const bNames = sides.bSide.map((id) => (shapeByIdMm.get(id) || {}).name || String(id));
    const touchingIds = [...sides.aSide, ...sides.bSide];
    const hasNeighbor = touchingIds.length > 0;
    const hasNewNeighbor = touchingIds.some((id) => newIds.has(id));
    // §3: «en skjøt mot en ny del har ingen «før»-tilstand» — den må ligge
    // HELT inne i eksisterende materiale, altså ingen nabo som er «ny».
    const existingOnly = hasNeighbor && !hasNewNeighbor;

    let flowBefore = null;
    let qBefore = 0;
    if (existingOnly) {
      const halfBefore = halfPlaneParts(jm, existingShapesMm, 1);
      flowBefore = shearFlowBiaxial({ Vy: loads.before.Vy, Vx: loads.before.Vx, groupParts: halfBefore, section: existingSection });
      qBefore = flowBefore.valid ? flowBefore.qAbs : 0;
    }

    let flowAfter = null;
    let qAfter = 0;
    let halfAfterParts = null;
    if (!allExisting) {
      halfAfterParts = halfPlaneParts(jm, shapesMm, 1);
      flowAfter = shearFlowBiaxial({ Vy: loads.after.Vy, Vx: loads.after.Vx, groupParts: halfAfterParts, section });
      qAfter = flowAfter.valid ? flowAfter.qAbs : 0;
    }

    const qVtot = allExisting ? qBefore : qBefore + qAfter;

    // Aksialleddet (§8.3): grafen, IKKE halvplanet. `share` overstyrer bare her.
    const jg = jointGroup(jm, graph);
    const groupNewIds = jg.groupIds.filter((id) => newIds.has(id));
    const ocEntry = overC.find((e) => e.jointIds.includes(jm.id));

    let dN = 0;
    let shareApplied = null;
    let shareBasis = null;
    if (!allExisting) {
      if (ocEntry) {
        const bodyNewIds = ocEntry.shapeIds.filter((id) => newIds.has(id));
        // ΔN inn i de nye delene går gjennom skjøtene som BERØRER en ny del.
        // En skjøt i samme sløyfe mellom to eksisterende deler fører ikke
        // denne kraften inn (antakelse: omfordelingen mellom de eksisterende
        // delene ses bort fra).
        const peers = ocEntry.jointIds.filter((id) => (stiffById.get(id) || {}).touchesNew);
        if (bodyNewIds.length && peers.includes(raw.id)) {
          const totalT = axialTransfer({ N: loads.after.N, parts: sectionParts, groupIds: bodyNewIds });
          // Brukerens andel vinner. Ellers etter skjøtestivheten k — den
          // stiveste skjøten tar mest, slik den gjør i virkeligheten — og
          // bare uten stivhet på alle (lik fordeling) som siste utvei. Hva som
          // ble brukt, står i resultatet som en antakelse (`shareBasis`).
          const ks = peers.map((id) => (stiffById.get(id) || {}).kConn);
          const own = (stiffById.get(raw.id) || {}).kConn;
          const allK = ks.every((v) => Number.isFinite(v) && v > 0);
          if (Number.isFinite(raw.share) && raw.share >= 0 && raw.share <= 1) {
            shareApplied = raw.share;
            shareBasis = 'bruker';
          } else if (allK) {
            shareApplied = own / ks.reduce((a, b) => a + b, 0);
            shareBasis = 'stivhet';
          } else {
            shareApplied = 1 / peers.length;
            shareBasis = 'lik';
          }
          dN = totalT.dN * shareApplied;
        }
      } else if (groupNewIds.length) {
        dN = axialTransfer({ N: loads.after.N, parts: sectionParts, groupIds: groupNewIds }).dN;
      }
    }
    const anchor = anchorFlow({ dN, L: loads.L });
    const qN = allExisting ? 0 : anchor.valid ? Math.abs(anchor.q) : 0;
    const qTot = qVtot + qN;
    const { bMm, connector, slip, rhoSource, ifStiff, kConn } = stiffById.get(raw.id);

    const groupNewParts = sectionParts.filter((p) => groupNewIds.includes(p.id));
    const groupSection = sectionEA(groupNewParts);
    const EA_group = groupSection.EA;
    const EA_other = section.EA - EA_group;

    // §4 — samvirkegrad, γ-metoden, topartstilfellet: [resten av tverrsnittet,
    // den nye gruppa akkurat denne skjøten fører kraft til]. Enakslet (y):
    // gammaMethod er utledet for én akse, og verktøyet er skjevt bevisst om
    // det — se advarselen i «Effekt av forsterkningen» når EI_xy ≠ 0.
    let gamma = null;
    if (!allExisting && groupNewIds.length && ifStiff.valid) {
      const otherParts = sectionParts.filter((p) => !groupNewIds.includes(p.id));
      gamma = gammaMethod({
        groups: [otherParts, groupNewParts],
        ids: ['eksisterende', 'ny'],
        k: ifStiff.k,
        span: connector.span,
        system: connector.system || 'simple',
        axis: 'y',
        V: loads.after.Vy,
      });
    }

    // §8.2, snudd — forankring i enden gir NØDVENDIG kapasitet, ikke en
    // kontroll mot en antatt kapasitet: verktøyets jobb er å si hvor sterk
    // forbindelsen må være, ikke om en gjettet skjøtekapasitet holder.
    // To UAVHENGIGE kriterier, aldri lagt sammen (§4 i tilbakemeldingen):
    //   - q_tot   — den lokale skjærstrømmen (over): V + den løpende
    //     aksialfordelingen ΔN_i/L. Momentet gir INGEN eget ledd her —
    //     q = dN_G/dz = V·ES*/EI ER allerede momentets virkning.
    //   - q_req = N_G/L — middelverdien N_G (fra BIAKSIELL bøyning via
    //     `axialInGroup`, ikke den gamle M·ES*/EI som bare var riktig når
    //     EI_xy = 0) må leveres over HELE forankringssonen L.
    // Det STØRSTE av de to styrer nødvendig forbinderkraft F_Ed = q·L/n,
    // fordelt på `n` forbindere brukeren oppgir (bare et antall — rader,
    // senteravstand og kantavstander er brukerens jobb, ikke dette verktøyets).
    // Dimensjonerende kapasitet F_Rd er VALGFRI: oppgitt viser vi utnyttelse,
    // tom viser vi bare F_Ed — det normale, ikke et unntak.
    let anchorReq = null;
    if (!allExisting && halfAfterParts) {
      const ng = axialInGroup({ Mx: loads.after.Mx, My: loads.after.My, groupParts: halfAfterParts, section });
      const reqFlow = ng.valid ? anchorFlow({ dN: ng.NG, L: loads.L }) : null;
      const qReq = reqFlow && reqFlow.valid ? Math.abs(reqFlow.q) : null;
      const qGoverning = Math.max(qTot, qReq || 0);
      const governedByMoment = qReq != null && qReq > qTot;
      anchorReq = {
        NG: ng.valid ? ng.NG : 0,
        NG_kN: ng.valid ? ng.NG / 1000 : 0,
        qTot,
        qReq,
        qGoverning,
        governedByMoment,
        L: loads.L,
        valid: ng.valid,
      };
    }

    return {
      id: raw.id,
      name: raw.name,
      raw,
      lineLenUnit,
      lenMm,
      aNames,
      bNames,
      hasNeighbor,
      existingOnly,
      auto: !!raw.auto,
      determinate: jg.determinate,
      groupIds: jg.groupIds,
      slipSer: (stiffById.get(raw.id) || {}).slipSer || null,
      overConstrained: !!ocEntry,
      ocJointIds: ocEntry ? ocEntry.jointIds : null,
      shareApplied,
      shareBasis,
      flowBefore,
      flowAfter,
      qBefore,
      qAfter,
      qVtot,
      qN,
      qTot,
      dN,
      anchor,
      b: bMm,
      kConn,
      slip,
      rhoSource,
      ifStiff,
      gamma,
      anchorReq,
      EA_group,
      EA_other,
      connector,
      valid: allExisting ? !!(flowBefore && flowBefore.valid) : !!(flowAfter && flowAfter.valid),
    };
  });

  /* ---- advarsler (§6.4) ---- */
  const warnings = [];
  if (!shapesRaw.length) {
    warnings.push({ level: 'warn', text: 'Ingen geometri er med i beregningen. Tegn tverrsnittet først.' });
  }
  if (shapesRaw.length && !section.valid) {
    warnings.push({
      level: 'warn',
      text: 'Sammensatt EA er null — det finnes ikke noe materiale å regne på. Nøytralaksen er udefinert.',
    });
  } else if (shapesRaw.length && Math.abs(section.EIx) < 1e-9) {
    warnings.push({
      level: 'warn',
      text: 'Sammensatt EIₓ er tilnærmet null. Skjærstrømmen kan ikke regnes ut; sjekk geometrien.',
    });
  }
  if (axes.introducedSkew) {
    warnings.push({
      level: 'warn',
      short: 'Skjev bøyning innført — kontroller lasten i begge plan.',
      text:
        'Forsterkningen har innført SKJEV BØYNING som ikke fantes før (EI_xy ≈ 0 før, tydelig ' +
        'forskjellig fra null etter) — se «Effekt av forsterkningen». Et rent M_x gir nå også ' +
        'utbøyning sidevegs; lasten må kontrolleres i begge plan.',
    });
  }
  for (const jt of joints) {
    if (!jt.hasNeighbor) {
      warnings.push({
        level: 'warn',
        text: `${escapeHtml(jt.name)}: linja treffer ingen former på noen side, så q kan ikke regnes ut.`,
      });
    } else if (!jt.valid) {
      warnings.push({ level: 'warn', text: `${escapeHtml(jt.name)}: skjærstrømmen kunne ikke regnes ut (EI ≈ 0).` });
    }
    // En skjøt mot ny del har ingen «før»-tilstand: før forsterkningen ble
    // montert fantes ikke den nye delen, og ingen skjærstrøm krysset fugen.
    // Det er riktig å se bort fra V_før her — men brukeren har tastet inn en
    // skjærkraft, og skal ikke måtte gjette hvorfor den ikke dukker opp noe
    // sted. Uten denne meldingen forsvinner den i en grå merknad, og man
    // sitter igjen med bare aksialbidraget uten å skjønne hvorfor.
    if (!jt.existingOnly && (Math.abs(loads.before.Vy) > 0 || Math.abs(loads.before.Vx) > 0)) {
      warnings.push({
        level: 'warn',
        short: `${escapeHtml(jt.name)}: V_før gir ingen skjærstrøm mot en ny del.`,
        text:
          `${escapeHtml(jt.name)}: V_y,før = ${q(NtokN(loads.before.Vy), 'kN')}, V_x,før = ` +
          `${q(NtokN(loads.before.Vx), 'kN')} gir ingen skjærstrøm her, fordi den nye delen ikke ` +
          'fantes da den lasten sto på. Virker skjærkraften på det forsterkede tverrsnittet, hører ' +
          'den hjemme i «etter».',
      });
    }
  }
  // Motsatt felle: alt er tastet inn under «etter», men ingen skjærkraft der,
  // så q_V blir null overalt selv om brukeren tror skjærkraften er med.
  const noShearBefore = Math.abs(loads.before.Vy) === 0 && Math.abs(loads.before.Vx) === 0;
  const noShearAfter = Math.abs(loads.after.Vy) === 0 && Math.abs(loads.after.Vx) === 0;
  if (!allExisting && noShearAfter && noShearBefore && joints.length) {
    warnings.push({
      level: 'info',
      text: 'Ingen skjærkraft er lagt inn, så skjøtene får bare aksialbidraget q_N = ΔN/L.',
    });
  }
  for (const o of autoJointOverlaps(state)) {
    const en = (shapeByIdRaw.get(o.existingId) || {}).name || o.existingId;
    const nn = (shapeByIdRaw.get(o.newId) || {}).name || o.newId;
    warnings.push({
      level: 'warn',
      short: `«${escapeHtml(nn)}» overlapper «${escapeHtml(en)}» — ingen automatisk skjøt.`,
      text: `Den nye delen «${escapeHtml(nn)}» er tegnet inn i den eksisterende «${escapeHtml(en)}», ikke inntil den. Det er nesten alltid en tegnefeil, så verktøyet lager ingen skjøt der. Flytt delen slik at kantene møtes, eller tegn skjøten selv.`,
    });
  }
  // En del som overlapper (over) har allerede fått sitt varsel.
  const overlapNames = new Set(autoJointOverlaps(state).map((o) => (shapeByIdRaw.get(o.newId) || {}).name || o.newId));
  for (const name of dangling.filter((nm) => !overlapNames.has(nm))) {
    warnings.push({ level: 'warn', text: `«${escapeHtml(name)}» henger i løse lufta — tegn skjøten som fester den.` });
  }
  for (const entry of overC) {
    const names = entry.shapeIds.map((id) => (shapeByIdMm.get(id) || {}).name || id).join(' + ');
    const jn = entry.jointIds
      .map((id) => {
        const j = joints.find((x) => x.id === id);
        return j ? j.name : id;
      })
      .join(', ');
    const basis = joints.filter((j) => entry.jointIds.includes(j.id)).map((j) => j.shareBasis).filter(Boolean);
    const how = !basis.length
      ? 'ingen av dem (ingen berører en ny del)'
      : basis.every((b) => b === 'bruker')
      ? 'andelene du har satt'
      : basis.includes('stivhet') && !basis.includes('lik')
      ? 'skjøtestivheten k (antakelse)'
      : 'lik fordeling (antakelse — stivhet mangler)';
    warnings.push({
      level: 'warn',
      short: `${escapeHtml(jn)}: statisk ubestemt — ΔN fordelt etter ${how}.`,
      text:
        `«${escapeHtml(names)}» er festet med flere skjøter i en lukket sløyfe (${escapeHtml(jn)}) — statisk ubestemt. ` +
        `ΔN er fordelt mellom dem etter ${how}. Overstyr med «Andel» på hver skjøt i skjøtelista i Forsterkning-fanen.`,
    });
  }
  if (!allExisting && loads.L <= 0 && (Math.abs(loads.after.N) > 0 || joints.length)) {
    warnings.push({
      level: 'warn',
      short: 'L ≤ 0 — q_N settes til null.',
      text: 'Forankringslengden L er null eller negativ. q_N = ΔN/L er da udefinert og settes til null.',
    });
  }
  const eValues = new Set(parts.map((p) => p.E));
  const anyFactor = shapesRaw.some((s) => Number.isFinite(s.factor) && Math.abs(s.factor - 1) > 1e-9);
  if (anyFactor && eValues.size > 1) {
    warnings.push({
      level: 'info',
      text:
        'Minst én form har vektfaktor ≠ 1 samtidig som materialene har ulik E. Vektfaktoren påvirker BARE ' +
        'tyngdepunktsfanen; forsterkningsberegningen bruker utelukkende material.E. De to er uavhengige.',
    });
  }
  warnings.push({
    level: 'info',
    text:
      'Beregningen er iterativ i praksis: endrer du geometrien, endrer stivheten seg, og dermed også kreftene. ' +
      'Verktøyet regner for de kreftene du taster inn — de skal normalt hentes fra en modell av det ferdig ' +
      'forsterkede tverrsnittet, ikke fra den eksisterende bjelken alene.',
  });

  return {
    unit,
    k,
    allExisting,
    parts,
    sectionParts,
    newParts,
    existingParts: existingPartsDisplay,
    section,
    existingSection,
    comparison,
    axes,
    loads,
    split,
    transferNew,
    anchorNew,
    joints,
    dangling,
    overC,
    warnings,
  };
}

/* ------------------------------------------------------------------ *
 * 2. Rendering
 * ------------------------------------------------------------------ */

const H = (title, body, extra = '') => `
  <div>
    <div class="flex items-center justify-between mb-1.5">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-slate-400">${title}</h3>
      ${extra}
    </div>
    ${body}
  </div>`;

/** «Snitt | Linje» øverst i venstre panel i Forsterkning-fanen. */
function analysisToggle(mode) {
  const btn = (key, label, tip) => `<button data-rf-analysis="${key}" title="${tip}"
      class="flex-1 px-2 py-1 text-xs ${mode === key ? 'bg-sky-700 text-white' : 'bg-slate-800 text-slate-300 hover:text-white'}">${label}</button>`;
  return `<div class="flex rounded border border-slate-600 overflow-hidden" role="group" aria-label="Beregning">
      ${btn('section', 'Snitt', 'Kreftene i ett snitt, full samvirkning')}
      ${btn('line', 'Linje', 'Kreftene langs hele den nye delen, delvis samvirke (Volkersen/Newmark)')}
    </div>`;
}

/** Ren tekst til `title`-attributtet: advarslene kan inneholde <strong> o.l. */
function stripTags(html) {
  return String(html).replace(/<[^>]*>/g, '');
}

function row(label, value, cls = 'text-slate-200') {
  return `<div class="flex justify-between gap-2">
    <span class="text-slate-400">${label}</span>
    <span class="${cls} num">${value}</span>
  </div>`;
}

/**
 * §14.1 — hvor hver ρ_m kom fra, skrevet ut.
 *
 * «ρ₁ = 350 kg/m³ (fra materialet C24 i Steg)» mot «ρ₁ = 380 kg/m³ (oppgitt)».
 * Poenget er ikke pynt: en verdi verktøyet fant selv, i en beregning som skal
 * signeres, må kunne spores tilbake til den delen den kom fra. Uten denne
 * linja ville brukeren ikke kunne se forskjell på et tall han selv skrev og et
 * tall programmet gjettet.
 */
function rhoSourceHtml(rs) {
  if (!rs) return '';
  const line = (sym, kind, value, label, shape, multi) => {
    if (kind === 'none') return '';
    const origin =
      kind === 'input'
        ? 'oppgitt'
        : `fra materialet ${escapeHtml(label || '—')} i ${escapeHtml(shape || '—')}`;
    const warn = multi
      ? ' <span class="text-amber-300">Flere deler på denne siden har ulik ρ_m — den laveste er brukt (konservativt for K_ser).</span>'
      : '';
    return `<p class="text-[10px] text-slate-500 leading-snug">${sym} = ${n(value, 0)} kg/m³ (${origin})${warn}</p>`;
  };
  return (
    line('ρ₁', rs.a, rs.aValue, rs.aLabel, rs.aShape, rs.aMulti) +
    line('ρ₂', rs.b, rs.bValue, rs.bLabel, rs.bShape, rs.bMulti)
  );
}

/**
 * Formel → innsatte tall → resultat. Dette er formen alle tall i fanen vises
 * på, slik de andre modulene i repoet gjør det: man skal kunne kontrollregne
 * uten å åpne kildekoden.
 */
function calc({ sym, formula, subst, result, note = '' }) {
  return `
    <div class="py-1.5 border-b border-slate-700/60 last:border-b-0">
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-[11px] font-semibold text-sky-300">${sym}</span>
        <span class="text-sm font-semibold num text-white text-right">${result}</span>
      </div>
      <div class="text-[11px] text-slate-500 leading-snug break-words">${formula}</div>
      <div class="text-[11px] text-slate-300 leading-snug break-words num">= ${subst}</div>
      ${note ? `<p class="text-[10px] text-slate-500 mt-0.5 leading-snug">${note}</p>` : ''}
    </div>`;
}


/** Et tallfelt i fanen. `path` er nøkkelen hendelsesbindingen ser etter. */
function numField(path, label, value, attrs = '') {
  const id = `rf-${path.replace(/[^\w-]/g, '_')}`;
  return `<div>
    <label class="field-label" for="${id}">${label}</label>
    <input id="${id}" data-rf="${path}" data-focus-key="${id}" type="number" ${attrs}
           value="${Number.isFinite(value) ? value : ''}" />
  </div>`;
}

/**
 * Et lastfelt (§9.2 punkt 4): etiketten skal si hva størrelsen BETYR, ikke
 * bare symbolet — «M_x,etter [kNm] — om x-aksen, positiv gir strekk i
 * overkant», ikke bare «M_x». `desc` er den korte forklaringen.
 */
function loadField(path, sym, unit, desc, value, attrs = '') {
  const id = `rf-${path.replace(/[^\w-]/g, '_')}`;
  return `<div>
    <label class="block mb-0.5" for="${id}">
      <span class="text-[11px] text-slate-300">${sym} <span class="text-slate-500">[${unit}]</span></span>
      <span class="block text-[9px] text-slate-500 leading-snug">${desc}</span>
    </label>
    <input id="${id}" data-rf="${path}" data-focus-key="${id}" type="number" ${attrs}
           value="${Number.isFinite(value) ? value : ''}" />
  </div>`;
}

/**
 * §9 — akse- og fortegnskonvensjonene, som inline SVG + tabell. Brukt BÅDE i
 * den sammenleggbare seksjonen i «Forsterkning»-fanen og i hjelpedialogen
 * (ui.js injiserer denne samme HTML-en der), slik at innholdet ikke skrives
 * to ganger og kan gli fra hverandre.
 *
 * Figuren viser tverrsnittsplanet (x mot høyre, y opp), bjelkeaksen z ut av
 * planet (ring med prikk — N virker samme vei), og positiv retning for
 * V_y, V_x, M_x (kurvet pil ved overkant) og M_y (kurvet pil ved høyre kant).
 * Fargevalget er bevisst distinkt fra JOINT_COLOR (#2dd4bf), så figuren ikke
 * kan forveksles med en skjøtelinje.
 */
export function axisConventionHtml() {
  return `
    <div class="space-y-2">
      <svg viewBox="0 0 300 210" class="w-full h-auto" role="img"
           aria-label="Akse- og fortegnskonvensjoner: tverrsnittsplanet med x mot høyre, y opp, bjelkeaksen z ut av planet, og positive retninger for N, V_y, V_x, M_x og M_y">
        <rect x="0" y="0" width="300" height="210" fill="#0f172a" rx="6" />
        <rect x="60" y="30" width="180" height="150" rx="4" fill="#1e293b" stroke="#475569" stroke-width="1" />

        <!-- x-akse -->
        <line x1="30" y1="105" x2="262" y2="105" stroke="#94a3b8" stroke-width="1.4" />
        <polygon points="266,105 257,101 257,109" fill="#94a3b8" />
        <text x="271" y="109" fill="#cbd5e1" font-size="13" font-style="italic">x</text>

        <!-- y-akse -->
        <line x1="150" y1="192" x2="150" y2="23" stroke="#94a3b8" stroke-width="1.4" />
        <polygon points="150,19 146,28 154,28" fill="#94a3b8" />
        <text x="155" y="17" fill="#cbd5e1" font-size="13" font-style="italic">y</text>

        <!-- z ut av planet (mot betrakteren) -- N virker samme vei -->
        <circle cx="150" cy="105" r="6" fill="none" stroke="#e2e8f0" stroke-width="1.4" />
        <circle cx="150" cy="105" r="1.6" fill="#e2e8f0" />
        <text x="160" y="98" fill="#e2e8f0" font-size="10">z, N (+ = strekk)</text>

        <!-- V_y: loddrett tverrkraft -->
        <line x1="205" y1="150" x2="205" y2="76" stroke="#38bdf8" stroke-width="2" />
        <polygon points="205,72 200,81 210,81" fill="#38bdf8" />
        <text x="210" y="86" fill="#38bdf8" font-size="11">V_y</text>

        <!-- V_x: vannrett tverrkraft -->
        <line x1="103" y1="58" x2="177" y2="58" stroke="#fbbf24" stroke-width="2" />
        <polygon points="181,58 172,53 172,63" fill="#fbbf24" />
        <text x="180" y="52" fill="#fbbf24" font-size="11">V_x</text>

        <!-- M_x: kurvet pil ved overkant (positiv gir strekk i overkant) -->
        <path d="M 88,46 Q 130,22 172,46" fill="none" stroke="#34d399" stroke-width="2" />
        <polygon points="176,49 166,46 170,55" fill="#34d399" />
        <text x="116" y="17" fill="#34d399" font-size="11">M_x</text>

        <!-- M_y: kurvet pil ved høyre kant (positiv gir strekk på høyre side) -->
        <path d="M 252,64 Q 275,105 252,146" fill="none" stroke="#e879f9" stroke-width="2" />
        <polygon points="248,150 253,140 259,148" fill="#e879f9" />
        <text x="260" y="108" fill="#e879f9" font-size="11">M_y</text>
      </svg>
      <p class="text-[10px] text-slate-500 leading-snug">
        Tverrsnittsplanet sett langs bjelken, mot deg: x mot høyre, y opp, z (bjelkeaksen) ut av
        skjermen. Pilene viser <strong>positiv</strong> retning for hver størrelse.
      </p>
      <div class="overflow-x-auto">
        <table class="w-full text-[11px]">
          <thead><tr class="text-slate-500">
            <th class="text-left font-normal py-1 pr-2">Størrelse</th>
            <th class="text-left font-normal py-1">Definisjon</th>
          </tr></thead>
          <tbody class="text-slate-300">
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400 whitespace-nowrap">Tverrsnittsplanet</td><td class="py-1">x mot høyre, y opp</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400 whitespace-nowrap">Bjelkeaksen</td><td class="py-1">z, ut av skjermen, mot betrakteren</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">N</td><td class="py-1">positiv = <strong>strekk</strong></td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">M_x</td><td class="py-1">∫σ·y dA — positiv gir strekk i <strong>overkant</strong> (y &gt; 0)</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">M_y</td><td class="py-1">∫σ·x dA — positiv gir strekk på <strong>høyre side</strong> (x &gt; 0)</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">V_y</td><td class="py-1">hører sammen med M_x: dM_x/dz = V_y</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">V_x</td><td class="py-1">hører sammen med M_y: dM_y/dz = V_x</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">q</td><td class="py-1">fortegn viser bare hvilken vei kraften går; kapasitet kontrolleres mot |q|</td></tr>
            <tr class="border-t border-slate-700/60"><td class="py-1 pr-2 text-slate-400">θ</td><td class="py-1">mot klokka fra x-aksen til hovedaksen med størst stivhet, i (−90°, 90°]</td></tr>
          </tbody>
        </table>
      </div>
      <p class="text-[11px] text-amber-200 leading-snug">
        <strong>Merk avviket for M_y:</strong> definisjonen over er ∫σ·x dA — <em>ikke</em> −∫σ·x dA,
        som er den vanlige bjelkekonvensjonen. Valget gjør stivhetsmatrisen symmetrisk,
        [M_x; M_y] = [[EI_x, EI_xy], [EI_xy, EI_y]]·[κ_x; κ_y], og fjerner en fortegnsfelle i
        utledningen (se reinforcement.js). Henter du M_y fra et rammeprogram med motsatt
        konvensjon, <strong>må du snu fortegnet</strong> før du taster det inn her.
      </p>
    </div>`;
}

export class ReinforcementPanel {
  /**
   * @param {Object} store
   * @param {{toast: (m: string) => void, host: () => HTMLElement}} deps
   */
  constructor(store, deps = {}) {
    this.store = store;
    this.toast = deps.toast || (() => {});
    this.onCopy = deps.onCopy || (() => {});
    this.hostId = deps.hostId || 'tab-reinforcement';
    /** Lastene står i venstre panel — input til venstre, output til høyre. */
    this.inputHostId = deps.inputHostId || 'rf-inputs';
    /** Siste utregning — også nyttig for feilsøking via `window.__gw`. */
    this.result = null;
    /** Åpne «Utregning»-grupper, nøkkel = skjøt-id eller 'section'. */
    this.openCalc = new Set(['section']);
    /** Om «Detaljer» står åpen — overlever at panelet tegnes på nytt. */
    this.detailsOpen = false;
    /** Om forklaringsfiguren (?) står åpen. */
    this.figureOpen = false;
    /** Musepekeren over en rad lyser opp skjøten i lerretet. */
    this.onHoverJoint = deps.onHoverJoint || (() => {});
    /** «Skrue: … · endre» under Skruesoner åpner skjøten i skjøtelista. */
    this.onOpenJoint = deps.onOpenJoint || (() => {});
  }

  render(analysis) {
    const host = document.getElementById(this.hostId);
    if (!host) return;
    // Tas vare på slik at et klikk på en «Utregning»-gruppe kan tegne fanen på
    // nytt uten å vente på neste beregningsrunde.
    this._lastAnalysis = analysis;
    const state = this.store.state;
    const res = computeReinforcement(state);
    this.result = res;
    if (!res) {
      host.innerHTML = '';
      const input = document.getElementById(this.inputHostId);
      if (input) input.innerHTML = '';
      return;
    }

    if (state.analysis === 'line') {
      this._renderLine(host, state, res);
      return;
    }
    this.lineResult = null;

    // Ingen løpende tekst her: tabeller med tall, advarsler på én linje
    // (full forklaring i `title`), og alt som er bakgrunn sammenlagt under
    // «Detaljer». Forklaringene står i hjelpedialogen.
    const details = [
      !res.allExisting && H('Aksialfordeling', this._axialBody(res)),
      this._slipBody(res),
      H('Utregning', this._derivationBody(res)),
      this._notes(res),
    ]
      .filter(Boolean)
      .join('');

    host.innerHTML = [
      H(
        `<span class="inline-flex items-center gap-1.5">Krefter i skjøtene
           <button data-rf-help title="Hva tallene betyr — figur"
                   class="w-4 h-4 inline-flex items-center justify-center rounded-full border border-sky-500 text-sky-300 hover:bg-sky-900/60 text-[10px] font-bold leading-none normal-case">?</button>
         </span>`,
        this._warnings(res) + this._forcesTable(res),
        `<button data-rf-act="copy"
                 class="px-2 py-0.5 text-[11px] bg-slate-700 hover:bg-slate-600 rounded border border-slate-600 shrink-0">
           Kopier
         </button>`
      ),
      !res.allExisting && H('Tverrsnitt før → etter', this._sectionTable(res)),
      `<details class="rounded border border-slate-700 bg-slate-900/60" data-rf-details ${this.detailsOpen ? 'open' : ''}>
         <summary class="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white flex items-center gap-1.5">
           <span class="chev text-slate-500" style="display:inline-block">›</span>
           Detaljer: ${res.allExisting ? '' : 'aksialfordeling · '}utregning
         </summary>
         <div class="px-2.5 pb-2.5 pt-1 space-y-3">${details}</div>
       </details>`,
    ]
      .filter(Boolean)
      .join('');

    const input = document.getElementById(this.inputHostId);
    if (input) input.innerHTML = analysisToggle('section') + H('Last', this._loadsBody(res));

    // Står figuren åpen, skal den vise de nye tallene.
    if (this.figureOpen) this._fillFigure();

    this._bind();
  }

  /** Linjeberegningen (#63): input til venstre, krefter langs skjøten til høyre. */
  _renderLine(host, state, res) {
    const lr = computeLine(state, res);
    this.lineResult = lr;
    this._paintLine(host, state, lr);
  }

  /**
   * Tegner linjepanelene fra et ferdig resultat. Å velge en sone i stripen
   * (eller bla) endrer ikke beregningen, så da tegnes det på nytt fra det
   * hurtiglagrede resultatet i stedet for å regne alt om igjen.
   */
  _paintLine(host, state, lr) {
    lr.zonesOpen = !!this.zonesOpen;
    host.innerHTML = [
      H('Krefter langs skjøten', lineOutputHtml(lr), lr.ok
        ? `<span class="flex gap-1">
             <button data-rf-act="copy-q" title="q, kraft per skrue og kreftene i delene langs hele delen, som tabell til Excel"
                     class="px-2 py-0.5 text-[11px] bg-slate-700 hover:bg-slate-600 rounded border border-slate-600 shrink-0">Kopier q(z)</button>
             <button data-rf-act="copy" class="px-2 py-0.5 text-[11px] bg-slate-700 hover:bg-slate-600 rounded border border-slate-600 shrink-0">Kopier</button>
           </span>`
        : ''),
      lr.ok
        ? `<details class="rounded border border-slate-700 bg-slate-900/60" data-rf-details ${this.detailsOpen ? 'open' : ''}>
             <summary class="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white flex items-center gap-1.5">
               <span class="chev text-slate-500" style="display:inline-block">›</span>
               Detaljer: modell og forutsetninger
             </summary>
             <div class="px-2.5 pb-2.5 pt-1">${lineDetailsHtml(lr, state.unit)}</div>
           </details>`
        : '',
    ].join('');
    const input = document.getElementById(this.inputHostId);
    if (input) {
      input.innerHTML = analysisToggle('line') + lineInputsHtml(state, lr);
      bindLineInputs(input, this.store, {
        onHelp: (btn) => (this.figureOpen && this.popoverKind === 'convention' ? this.closeFigure() : this.openFigure(btn, 'convention')),
        onCopyPrompt: () => this._copyPrompt(),
        onOpenJoint: (id) => this.onOpenJoint(id),
      }, lr);
    }
    if (this.figureOpen && this.popoverKind !== 'convention') this.closeFigure();
    bindZoneStrip(host, this.store, lr, () => this._paintLine(host, this.store.state, this.lineResult));
    this._bind();
  }

  /* ---------------- seksjonene ---------------- */

  _warnings(res) {
    const list = (res && res.warnings ? res.warnings : []).filter((w) => w.level === 'warn');
    if (!list.length) return '';
    return `<div class="space-y-1 mb-2">${list
      .map(
        (w) => `<div class="flex items-start gap-1.5 text-[11px] text-amber-200 leading-snug" title="${escapeHtml(stripTags(w.text))}">
            <span class="shrink-0">⚠</span><span>${w.short || w.text}</span>
          </div>`
      )
      .join('')}</div>`;
  }

  /** Merknadene (nivå «info») — bakgrunn, ikke advarsler, så de står under «Detaljer». */
  _notes(res) {
    const list = res.warnings.filter((w) => w.level !== 'warn');
    if (!list.length) return '';
    return H(
      'Merknader',
      `<ul class="list-disc list-inside space-y-1 text-[11px] text-slate-400 leading-snug">${list
        .map((w) => `<li>${w.text}</li>`)
        .join('')}</ul>`
    );
  }

  /**
   * Alle skjøtene i én tabell — én rad per skjøt, ingen å velge mellom.
   * q i N/mm, som er det samme tallet som kN/m. Raden lyser opp skjøten i
   * lerretet når musa står over den.
   */
  _forcesTable(res) {
    const list = res.joints;
    if (!list.length) {
      return `<p class="text-[11px] text-slate-500 italic">Ingen skjøter — tegn dem i «Geometri» (<kbd class="px-1 bg-slate-700 rounded">G</kbd>).</p>`;
    }
    const v = (x, dec = 1) => (x == null || !Number.isFinite(x) ? '–' : n(x, dec));
    const anyGamma = list.some((jt) => jt.gamma && jt.gamma.applicable);
    const th = (t, title = '') =>
      `<th class="text-right font-normal py-1 pl-2 whitespace-nowrap" ${title ? `title="${title}"` : ''}>${t}</th>`;

    const head = res.allExisting
      ? `${th('q', 'q = V·ES*/EI')}`
      : `${th('q_før', 'Fra V før, på det eksisterende tverrsnittet. – = mot ny del (fantes ikke da)')}
         ${th('q_etter', 'Fra V etter, på det sammensatte tverrsnittet')}
         ${th('q_N', 'ΔN/L — aksialandelen inn i ny del, MIDDELVERDI over L. Toppen i enden er høyere — ikke dimensjonerende for skruer.')}
         ${th('Σq', 'q_før + q_etter + q_N')}
         ${th('N_G', 'Kraft i ny del fra M etter [kN] — må forankres over L')}
         ${th('N_G/L', 'Forankring, MIDDELVERDI over L. Toppen i enden er høyere — ikke dimensjonerende for skruer.')}
         ${anyGamma ? th('γ', 'Samvirkegrad, γ-metoden') : ''}`;

    const rows = list
      .map((jt) => {
        const a = jt.anchorReq;
        const cells = res.allExisting
          ? `<td class="py-1 pl-2 text-right num text-white font-semibold">${v(jt.qBefore)}</td>`
          : `<td class="py-1 pl-2 text-right num text-slate-300">${jt.flowBefore ? v(jt.qBefore) : '–'}</td>
             <td class="py-1 pl-2 text-right num text-slate-300">${v(jt.qAfter)}</td>
             <td class="py-1 pl-2 text-right num text-slate-300">${v(jt.qN)}</td>
             <td class="py-1 pl-2 text-right num text-white font-semibold">${v(jt.qTot)}</td>
             <td class="py-1 pl-2 text-right num text-slate-300">${a ? v(a.NG_kN) : '–'}</td>
             <td class="py-1 pl-2 text-right num text-slate-300">${a ? v(a.qReq) : '–'}</td>
             ${anyGamma ? `<td class="py-1 pl-2 text-right num text-slate-300">${jt.gamma && jt.gamma.applicable ? n(jt.gamma.gammaEff, 2) : '–'}</td>` : ''}`;
        return `<tr class="border-t border-slate-700/60 hover:bg-slate-700/40" data-rf-joint="${jt.id}">
            <td class="py-1 pr-1 max-w-0 w-full">
              <span class="flex items-center gap-1.5 min-w-0">
                <span class="w-2 h-2 rounded-sm shrink-0" style="background:${JOINT_COLOR}"></span>
                <span class="truncate text-slate-200">${escapeHtml(jt.name)}</span>
              </span>
            </td>
            ${cells}
          </tr>`;
      })
      .join('');

    return `<table class="w-full text-[11px]">
        <thead><tr class="text-slate-500">
          <th class="text-left font-normal py-1">Skjøt</th>
          ${head}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="text-[10px] text-slate-500 mt-1">q i kN/m (= N/mm) · N_G i kN · hold musa over en kolonne for forklaring</p>
      ${res.allExisting ? '' : `<p class="text-[10px] text-amber-300/90 mt-0.5">q_N og N_G/L er middelverdier over L — ikke dimensjonerende for skruer. Toppen i enden kommer i linjeberegningen.</p>`}`;
  }

  /** Tverrsnittsegenskapene før og etter — tall, ingen tekst. */
  _sectionTable(res) {
    const c = res.comparison;
    const ax = res.axes;
    const v = (x, dec) => n(x, dec);
    const ratio = (r) => {
      if (r == null || !Number.isFinite(r)) return '<span class="text-slate-500">–</span>';
      const inc = (r - 1) * 100;
      return `<span class="${inc >= 0 ? 'text-emerald-300' : 'text-rose-300'}">${inc >= 0 ? '+' : ''}${pct(inc)}</span>`;
    };
    const delta = (d, unit) =>
      `<span class="text-amber-300">${d >= 0 ? '+' : ''}${n(d, 1)} ${unit}</span>`;
    const r = (label, before, after, change) => `<tr class="border-t border-slate-700/60">
        <td class="py-1 pr-2 text-slate-400 whitespace-nowrap">${label}</td>
        <td class="py-1 pl-2 text-right num text-slate-300">${before}</td>
        <td class="py-1 pl-2 text-right num text-white">${after}</td>
        <td class="py-1 pl-2 text-right num">${change}</td>
      </tr>`;
    return `<table class="w-full text-[11px]">
        <thead><tr class="text-slate-500">
          <th class="text-left font-normal py-1"></th>
          <th class="text-right font-normal py-1 pl-2">før</th>
          <th class="text-right font-normal py-1 pl-2">etter</th>
          <th class="text-right font-normal py-1 pl-2">endring</th>
        </tr></thead>
        <tbody>
          ${r('EA [N]', v(c.EA0, 0), v(c.EA1, 0), ratio(c.ratios.EA))}
          ${r('EI_x [Nmm²]', v(c.EIx0, 0), v(c.EIx1, 0), ratio(c.ratios.EIx))}
          ${r('EI_y [Nmm²]', v(c.EIy0, 0), v(c.EIy1, 0), ratio(c.ratios.EIy))}
          ${r('y_c [mm]', v(c.yc0, 1), v(c.yc1, 1), delta(c.dyc, 'mm'))}
          ${r('x_c [mm]', v(ax.before.xc, 1), v(ax.after.xc, 1), delta(ax.dxc, 'mm'))}
          ${r('θ [°]', v(ax.before.thetaDeg, 1), v(ax.after.thetaDeg, 1), delta(ax.dThetaDeg, '°'))}
        </tbody>
      </table>`;
  }

  /**
   * Delvis samvirke per skjøt: hvor K_ser kom fra (og ρ_m, §14.1 — en verdi
   * verktøyet fant selv må kunne spores til delen den kom fra), og
   * γ-metodens resultat. Bare skjøter der noe er satt opp.
   */
  _slipBody(res) {
    const list = res.joints.filter((jt) => jt.slip || (jt.gamma && jt.gamma.applicable));
    if (!list.length) return '';
    const cards = list
      .map((jt) => {
        const g = jt.gamma && jt.gamma.applicable ? jt.gamma : null;
        const sl = jt.slip;
        return `<div class="rounded border border-slate-700 bg-slate-900 p-2 space-y-0.5 text-[11px]">
            <div class="text-slate-300">${escapeHtml(jt.name)}</div>
            ${
              sl
                ? row(
                    `K (${sl.state}) — ${sl.source === 'ec5' ? `EC5 tabell 7.1, ${escapeHtml(sl.label)}` : 'fritt innlagt (ETA)'}`,
                    sl.valid ? q(sl.K, 'N/mm', 0) : '–'
                  ) + (sl.source === 'ec5' ? rhoSourceHtml(jt.rhoSource) : '')
                : ''
            }
            ${
              g
                ? row('γ_eff', n(g.gammaEff, 3)) +
                  row(`(EI)_ef / EI_full, L_ef = ${n(g.Lef, 0)} mm`, `${n(g.EI_ef, 0)} / ${n(g.EI_full, 0)}`)
                : ''
            }
          </div>`;
      })
      .join('');
    return H('Delvis samvirke', `<div class="space-y-1.5">${cards}</div>`);
  }

  /**
   * Forklaringsfiguren bak (?) ved «Krefter i skjøtene»: bjelken fra siden i
   * tre situasjoner, og hva hver kolonne betyr. Tallene er fra skjøten med
   * størst Σq blant skjøtene mot en ny del (ellers blant alle).
   */
  _figureValues() {
    const res = this.result;
    if (!res || !res.joints.length) return {};
    // Figuren forklarer forsterkningen, så en skjøt mot en ny del foretrekkes.
    const pool = res.joints.filter((jt) => !jt.existingOnly);
    const jt = (pool.length ? pool : res.joints).reduce((a, b) => ((b.qTot || 0) > (a.qTot || 0) ? b : a));
    const a = jt.anchorReq;
    return {
      name: jt.name,
      q: res.allExisting ? jt.qBefore : jt.qVtot,
      NG: a ? a.NG_kN : NaN,
      qReq: a ? a.qReq : NaN,
      L: res.loads.L,
    };
  }

  _figurePopover() {
    let el = document.getElementById('rf-figure-pop');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'rf-figure-pop';
    el.className =
      'hidden fixed z-40 w-[560px] max-h-[85vh] overflow-y-auto panel-scroll bg-slate-900 border border-slate-600 rounded-lg shadow-xl shadow-black/50 p-3 space-y-2';
    document.body.appendChild(el);
    // Klikk utenfor lukker; klikk på (?) håndteres av knappen selv.
    document.addEventListener('pointerdown', (e) => {
      if (!this.figureOpen) return;
      if (e.target.closest('#rf-figure-pop') || e.target.closest('[data-rf-help]') || e.target.closest('[data-line-help]')) return;
      this.closeFigure();
    });
    return el;
  }

  _fillFigure() {
    const el = this._figurePopover();
    if (this.popoverKind === 'convention') {
      el.innerHTML = `
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold text-white">Fortegn og enheter i lastdiagrammet</h3>
          <button data-rf-figclose class="text-slate-400 hover:text-white text-xl leading-none px-1" title="Lukk (Esc)">×</button>
        </div>
        ${lineConventionHtml()}
        ${axisConventionHtml()}`;
      el.querySelector('[data-rf-figclose]').addEventListener('click', () => this.closeFigure());
      return;
    }
    const row = (sym, color, text) => `<tr class="border-t border-slate-700/60">
        <td class="py-1 pr-3 num whitespace-nowrap font-semibold" style="color:${color}">${sym}</td>
        <td class="py-1 text-slate-300">${text}</td>
      </tr>`;
    el.innerHTML = `
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-semibold text-white">Hva tallene betyr</h3>
        <button data-rf-figclose class="text-slate-400 hover:text-white text-xl leading-none px-1" title="Lukk (Esc)">×</button>
      </div>
      ${jointForceFigureSvg(this._figureValues())}
      <table class="w-full text-[11px]">
        <tbody>
          ${row('q_før', '#60a5fa', 'Skjærstrøm fra V <em>før</em>, på det eksisterende tverrsnittet. Bare der skjøten ligger i eksisterende materiale — den nye delen fantes ikke da.')}
          ${row('q_etter', '#60a5fa', 'Skjærstrøm fra V <em>etter</em>, på det sammensatte tverrsnittet.')}
          ${row('q_N', '#60a5fa', 'ΔN/L — andelen av aksialkraften N som må inn i den nye delen, som <strong>middelverdi</strong> over L. Toppen i enden er høyere.')}
          ${row('Σq', '#f8fafc', 'Summen langs skjøten, i kN/m (= N/mm). Det festemidlene må ta per meter bjelke.')}
          ${row('N_G', '#f8fafc', 'Kraften i den nye delen fra M <em>etter</em> [kN]. Ingen egen skjærstrøm — den ER summen av q fra enden og fram til snittet (figur 1).')}
          ${row('N_G/L', '#e879f9', 'Bare der forsterkningen slutter og M ≠ 0 (figur 2): hele N_G må inn over L — <strong>middelverdi</strong>, toppen i enden er høyere. Slutter den i et momentnullpunkt, er N_G = 0 der (figur 3).')}
        </tbody>
      </table>
      <p class="text-[11px] text-slate-400">Å forlenge forsterkningen til et momentnullpunkt fjerner forankringskraften.</p>
      <p class="text-[11px]"><a href="./wiki.html" target="_blank" rel="noopener" class="text-sky-400 hover:text-sky-300">Slik regnes skjøtekreftene →</a></p>`;
    el.querySelector('[data-rf-figclose]').addEventListener('click', () => this.closeFigure());
  }

  /**
   * Åpner popoveren: `figure` (kraftfiguren, ved høyre panel) eller
   * `convention` (fortegnskonvensjonene, ved venstre panel — der lastene
   * legges inn, så figuren og feltene kan ses samtidig).
   */
  openFigure(anchorEl, kind = 'figure') {
    this.figureOpen = true;
    this.popoverKind = kind;
    this._fillFigure();
    const el = this._figurePopover();
    const ar = anchorEl ? anchorEl.getBoundingClientRect() : { top: 80 };
    if (kind === 'convention') {
      const left = document.getElementById('left-reinforcement');
      const lr = left ? left.getBoundingClientRect() : { right: 320 };
      el.style.left = `${lr.right + 8}px`;
      el.style.right = '';
    } else {
      const panel = document.getElementById(this.hostId);
      const pr = panel ? panel.getBoundingClientRect() : { left: window.innerWidth };
      el.style.right = `${Math.max(8, window.innerWidth - pr.left + 8)}px`;
      el.style.left = '';
    }
    el.style.top = `${Math.max(8, Math.min(ar.top - 8, window.innerHeight - 200))}px`;
    el.classList.remove('hidden');
  }

  /** «Kopier prompt»: instruksjon til brukerens egen AI for å lage lastdiagrammet. */
  _copyPrompt() {
    this._copyText(aiPrompt(this.store.state), 'Prompten er kopiert. Lim den inn hos din AI, sammen med lastunderlaget.');
  }

  /** Til utklippstavla, med reserveløsning når den nekter. */
  _copyText(text, message) {
    if (!text) return;
    const done = () => this.toast(message);
    const fallback = () => {
      // Utklippstavla nektet: legg teksten i et felt og marker den, så Ctrl+C virker.
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch { this.toast('Kunne ikke kopiere.'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  closeFigure() {
    this.figureOpen = false;
    const el = document.getElementById('rf-figure-pop');
    if (el) el.classList.add('hidden');
  }

  /**
   * Lyser opp raden for skjøten musepekeren står over i lerretet — uten å
   * tegne panelet på nytt.
   */
  highlightJoint(id) {
    const host = document.getElementById(this.hostId);
    if (!host) return;
    host.querySelectorAll('[data-rf-joint]').forEach((tr) => {
      tr.classList.toggle('bg-slate-700/60', tr.dataset.rfJoint === id);
    });
  }

  /**
   * De fem biaksielle lastfeltene for én tilstand («før» eller «etter»),
   * i FAST rekkefølge N → V → M (§9.2 punkt 1) og på ett kompakt rutenett i
   * stedet for én rad per felt. Etikettene er korte — den fulle forklaringen
   * ligger i den sammenleggbare konvensjonsseksjonen rett under.
   */
  _loadStateFields(prefix, state) {
    return `<div class="grid grid-cols-3 gap-x-2 gap-y-1.5">
       ${loadField(`loads.${prefix}.N`, `N`, 'kN', 'positiv = strekk', state.N_kN, 'step="1"')}
       ${loadField(`loads.${prefix}.Vy`, `V_y`, 'kN', 'loddrett, hører til M_x', state.Vy_kN, 'step="1"')}
       ${loadField(`loads.${prefix}.Vx`, `V_x`, 'kN', 'vannrett, hører til M_y', state.Vx_kN, 'step="1"')}
       ${loadField(`loads.${prefix}.Mx`, `M_x`, 'kNm', 'strekk i overkant', state.Mx_kNm, 'step="1"')}
       ${loadField(`loads.${prefix}.My`, `M_y`, 'kNm', 'strekk på høyre side', state.My_kNm, 'step="1"')}
     </div>`;
  }

  /** §9.2: sammenleggbar seksjon med figur og tabell, lukket som standard. */
  _conventionDetails() {
    return `
      <details class="mt-3 rounded border border-slate-700 bg-slate-900/60">
        <summary class="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white flex items-center gap-1.5">
          <span class="chev text-slate-500" style="display:inline-block">›</span>
          Akse- og fortegnskonvensjoner
        </summary>
        <div class="px-2.5 pb-2.5 pt-1">${axisConventionHtml()}</div>
      </details>`;
  }

  _loadsBody(res) {
    const u = lengthLabel(res.unit);
    const beforeFields = this._loadStateFields('before', res.loads.before);

    if (res.allExisting) {
      return (
        `<p class="text-[11px] text-slate-400 mb-1">Last på det eksisterende tverrsnittet</p>` +
        beforeFields +
        `<p class="text-[11px] text-slate-500 mt-1.5 leading-snug">
           Alle former er merket «eksisterende» — dette er en kontroll av en eksisterende konstruksjon.
           Lasten virker på tverrsnittet slik det står i dag; det finnes ingen «etter»-tilstand å legge til.
         </p>` +
        this._conventionDetails()
      );
    }

    const afterFields = this._loadStateFields('after', res.loads.after);

    return `
       <div class="rounded border border-slate-700/60 p-2">
         <p class="text-[11px] text-slate-400 mb-1">Før — på det <strong>eksisterende</strong> tverrsnittet alene</p>
         ${beforeFields}
       </div>
       <div class="rounded border border-slate-700/60 p-2 mt-1.5">
         <p class="text-[11px] text-slate-400 mb-1">Etter — tillegg på det <strong>sammensatte</strong> tverrsnittet</p>
         ${afterFields}
       </div>
       <div class="mt-1.5">${numField('loads.L', `Forankringslengde L [${u}]`, res.loads.L_unit, 'step="10" min="0"')}</div>
       <p class="text-[11px] text-slate-500 mt-1.5 leading-snug">
         Den eksisterende bjelken bærer allerede «før»-lasten idet forsterkningen monteres — bare
         tilleggslasten «etter» virker på det sammensatte tverrsnittet. De to superponeres:
         q_V,tot = |q_før| + |q_etter|.
       </p>
       ${this._conventionDetails()}`;
  }

  _axialBody(res) {
    const shareById = res.split ? new Map(res.split.shares.map((s) => [s.id, s])) : new Map();
    const rows = res.parts
      .map((p) => {
        const s = shareById.get(p.id);
        return `<tr class="border-t border-slate-700/60">
          <td class="py-1 pr-2">
            <span class="inline-block w-2 h-2 rounded-sm mr-1 align-middle" style="background:${p.color}"></span>
            <span class="text-slate-300">${escapeHtml(p.name)}</span>
            ${p.stage === 'new' ? '<span class="ml-1 text-[9px] px-1 rounded bg-emerald-900 text-emerald-300">ny</span>' : ''}
          </td>
          <td class="py-1 pr-2 text-right num text-slate-300">${q(p.E, 'N/mm²', 0)}</td>
          <td class="py-1 pr-2 text-right num text-slate-300">${q(s ? s.EA_i : 0, 'N', 0)}</td>
          <td class="py-1 pr-2 text-right num text-slate-400">${pct(s ? s.share * 100 : 0)}</td>
          <td class="py-1 text-right num text-white">${q(s ? NtokN(s.N_i) : 0, 'kN')}</td>
        </tr>`;
      })
      .join('');

    const dN = res.transferNew.dN;
    return `
       <table class="w-full text-[11px]">
         <thead><tr class="text-slate-500">
           <th class="text-left font-normal py-1">Form</th>
           <th class="text-right font-normal py-1">E</th>
           <th class="text-right font-normal py-1">E·A</th>
           <th class="text-right font-normal py-1">Andel</th>
           <th class="text-right font-normal py-1">N_i</th>
         </tr></thead>
         <tbody>${rows || '<tr><td class="py-1 text-slate-500 italic">Ingen former.</td></tr>'}</tbody>
       </table>
       <div class="mt-2 space-y-1 text-[11px] num">
         ${row('ΣE·A (sammensatt)', q(res.section.EA, 'N', 0))}
         ${row('Andel til nye deler', pct(res.transferNew.share * 100), 'text-emerald-300')}
         ${row('ΔN inn i nye deler', q(NtokN(dN), 'kN'), 'text-white')}
         ${row('q_N = ΔN/L', q(res.anchorNew.valid ? res.anchorNew.q : NaN, 'N/mm'), 'text-white')}
       </div>
       <p class="text-[11px] text-slate-500 mt-1.5 leading-snug">
         Fordelingen forutsetter at aksialkraften N_etter allerede er innført i begge deler, altså at
         snittet ligger utenfor forankringssonen. ΔN er kraften som må gjennom fugene for å få det til —
         per skjøt, se tabellen. q_N = ΔN/L er en <strong>middelverdi</strong> over L — toppen i enden av den nye delen er høyere og kommer i linjeberegningen.
       </p>`;
  }

  /**
   * Ren rendrer over `derivationModel(res)`. Metoden formulerer INGENTING
   * selv — den legger bare HTML rundt `sym`/`formula`/`subst`/`result`/`note`
   * og husker hvilke grupper brukeren har slått ut (`this.openCalc`).
   *
   * Det er hele poenget: formlene finnes ett sted, i `js/derivation.js`, slik
   * at rapporten kan rendre fra samme kilde uten at de to kan gli fra
   * hverandre. Skal en formel endres, endres den der — ikke her.
   */
  _derivationBody(res) {
    const group = (key, title, inner) => {
      const open = this.openCalc.has(key);
      return `
        <div class="rounded border border-slate-700 bg-slate-900 mb-2">
          <button data-rf-calc="${key}" class="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs text-slate-300 hover:text-white">
            <span class="chev text-slate-500 ${open ? 'rotate-90' : ''}" style="display:inline-block">›</span>
            ${title}
          </button>
          ${open ? `<div class="px-2.5 pb-2">${inner}</div>` : ''}
        </div>`;
    };

    return (
      derivationModel(res)
        .map((g) => group(g.key, escapeHtml(g.title), g.steps.map(calc).join('')))
        .join('') +
      `<div class="rounded border border-slate-700 bg-slate-900 p-2.5 text-[11px] text-slate-400 leading-snug space-y-1.5">
           <div class="text-slate-300 font-medium">Forutsetninger</div>
           <ul class="list-disc list-inside space-y-1">
             ${DERIVATION_ASSUMPTIONS.map((t) => `<li>${t}</li>`).join('\n             ')}
           </ul>
         </div>`
    );
  }

  /* ---------------- hendelser ---------------- */

  _bind() {
    const host = document.getElementById(this.hostId);
    if (!host) return;
    const store = this.store;
    const input = document.getElementById(this.inputHostId);

    if (input) {
      input.querySelectorAll('[data-rf-analysis]').forEach((el) => {
        el.addEventListener('click', () => store.setAnalysis(el.dataset.rfAnalysis));
      });
    }

    (input || host).querySelectorAll('[data-rf]').forEach((el) => {
      const path = el.dataset.rf;
      el.addEventListener('change', () => {
        const parts = path.split('.');
        if (parts[0] !== 'loads') return;
        const v = Number(el.value);
        const val = Number.isFinite(v) ? v : 0;
        if (parts[1] === 'L') {
          store.setLoads({ L: val });
        } else if (parts[1] === 'before' || parts[1] === 'after') {
          store.setLoads({ [parts[1]]: { [parts[2]]: val } });
        }
      });
    });

    const help = host.querySelector('[data-rf-help]');
    if (help) {
      help.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.figureOpen) this.closeFigure();
        else this.openFigure(help);
      });
    }

    const det = host.querySelector('[data-rf-details]');
    if (det) det.addEventListener('toggle', () => (this.detailsOpen = det.open));

    host.querySelectorAll('[data-rf-joint]').forEach((tr) => {
      tr.addEventListener('mouseenter', () => this.onHoverJoint(tr.dataset.rfJoint));
      tr.addEventListener('mouseleave', () => this.onHoverJoint(null));
    });

    const zones = host.querySelector('[data-line-zones]');
    if (zones) zones.addEventListener('toggle', () => (this.zonesOpen = zones.open));

    host.querySelectorAll('[data-rf-act]').forEach((el) => {
      el.addEventListener('click', () => {
        if (el.dataset.rfAct === 'copy') this.onCopy();
        if (el.dataset.rfAct === 'copy-q') this._copyText(qTableTsv(this.lineResult), 'q(z) er kopiert som tabell — lim inn i Excel.');
      });
    });

    host.querySelectorAll('[data-rf-calc]').forEach((el) => {
      el.addEventListener('click', () => {
        const key = el.dataset.rfCalc;
        if (this.openCalc.has(key)) this.openCalc.delete(key);
        else this.openCalc.add(key);
        this.render(this._lastAnalysis);
      });
    });
  }

  /**
   * Teksten «Kopier resultat» legger på utklippstavla når fanen er aktiv.
   * Samme tall som panelet viser, men flat tekst som kan limes i en rapport.
   */
  clipboardText() {
    const lr = this.lineResult;
    if (lr && lr.ok) {
      const s = lr.summary;
      const L = [
        `LINJEBEREGNING — ${s.joint}`,
        `q_max = ${n(Math.abs(s.qMax.ser), 1)} kN/m (K_ser) / ${n(Math.abs(s.qMax.u), 1)} kN/m (K_u) ved z = ${n(s.qMax.z, 2)} m`,
        `Ytterste skrue F_v = ${n(s.Fv.ser, 2)} kN (K_ser), ${s.rows} rader, a = ${n(s.a, 0)} mm`,
      ];
      if (s.Fax != null) L.push(`Ytterste skrue F_ax = ${n(s.Fax, 2)} kN (fra q_T)`);
      if (s.N2a) L.push(`N2 inn i knutepunktet ved z_a = ${n(s.N2a.ser, 1)} kN`);
      if (s.N2b) L.push(`N2 inn i knutepunktet ved z_b = ${n(s.N2b.ser, 1)} kN`);
      L.push(`N1 maks = ${n(s.N1max.u, 1)} kN (K_u) ved z = ${n(s.N1max.z, 2)} m`);
      L.push(`eta = ${s.eta.u == null ? '-' : n(s.eta.u, 3)} (K_u),  1/lambda = ${n(s.Lc.ser, 0)} mm (K_ser)`);
      for (const w of lr.warnings) L.push(`ADVARSEL: ${stripTags(w.short)}`);
      return L.join('\n');
    }
    const res = this.result;
    if (!res) return '';
    const lines = [res.allExisting ? 'KONTROLL AV EKSISTERENDE KONSTRUKSJON' : 'FORSTERKNING — to lasttilstander'];
    if (res.allExisting) {
      lines.push(
        `Last: Vy_foer = ${res.loads.before.Vy_kN} kN, Vx_foer = ${res.loads.before.Vx_kN} kN, ` +
        `N_foer = ${res.loads.before.N_kN} kN, Mx_foer = ${res.loads.before.Mx_kNm} kNm, My_foer = ${res.loads.before.My_kNm} kNm`
      );
    } else {
      const c = res.comparison;
      const ax = res.axes;
      lines.push(
        `Foer:  Vy=${res.loads.before.Vy_kN} kN, Vx=${res.loads.before.Vx_kN} kN, N=${res.loads.before.N_kN} kN, Mx=${res.loads.before.Mx_kNm} kNm, My=${res.loads.before.My_kNm} kNm`,
        `Etter: Vy=${res.loads.after.Vy_kN} kN, Vx=${res.loads.after.Vx_kN} kN, N=${res.loads.after.N_kN} kN, Mx=${res.loads.after.Mx_kNm} kNm, My=${res.loads.after.My_kNm} kNm, L=${n(res.loads.L, 0)} mm`,
        '',
        'Effekt av forsterkningen',
        `  EA:    ${n(c.EA0, 0)} N  ->  ${n(c.EA1, 0)} N   (${c.ratios.EA == null ? '–' : pct((c.ratios.EA - 1) * 100)})`,
        `  EI_x:  ${n(c.EIx0, 0)} Nmm2  ->  ${n(c.EIx1, 0)} Nmm2   (${c.ratios.EIx == null ? '–' : pct((c.ratios.EIx - 1) * 100)})`,
        `  y_c:   ${n(c.yc0)} mm  ->  ${n(c.yc1)} mm`,
        `  theta: ${n(ax.before.thetaDeg, 2)} deg -> ${n(ax.after.thetaDeg, 2)} deg` +
          (ax.introducedSkew ? '   ADVARSEL: skjev boyning innfoert av forsterkningen' : ''),
        '',
        `Aksialfordeling: DeltaN til nye deler = ${n(NtokN(res.transferNew.dN))} kN, q_N (middel) = ${n(res.anchorNew.q)} N/mm`
      );
    }
    for (const jt of res.joints) {
      lines.push('');
      lines.push(`${jt.name}`);
      if (res.allExisting) {
        lines.push(`  q_foer = ${n(jt.qBefore)} N/mm`);
      } else {
        lines.push(`  q_foer = ${n(jt.qBefore)} N/mm   q_etter = ${n(jt.qAfter)} N/mm   q_V,tot = ${n(jt.qVtot)} N/mm`);
        lines.push(`  q_N = ${n(jt.qN)} N/mm   q_tot = ${n(jt.qTot)} N/mm`);
      }
      if (jt.gamma && jt.gamma.applicable) {
        lines.push(`  gamma_eff = ${n(jt.gamma.gammaEff, 4)}   EI_ef = ${n(jt.gamma.EI_ef, 0)} Nmm2   EI_full = ${n(jt.gamma.EI_full, 0)} Nmm2`);
      }
      if (jt.anchorReq) {
        const a = jt.anchorReq;
        lines.push(
          `  Forankring i enden: N_G = ${n(a.NG_kN)} kN   q_tot = ${n(a.qTot)} N/mm   q_req = ${a.qReq == null ? '-' : n(a.qReq) + ' N/mm'}   q_gov = ${n(a.qGoverning)} N/mm`
        );
      }
    }
    lines.push('');
    lines.push('Forutsetninger: full samvirkning, lineaer elastisitet. Naboskap uten skjot regnes stivt forbundet.');
    lines.push('Beregningen er iterativ i praksis - ny geometri gir ny stivhet og nye krefter.');
    return lines.join('\n');
  }
}
