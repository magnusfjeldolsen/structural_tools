# concrete_section_calculator — betongtverrsnitt i bruddgrensetilstand

Én modul som regner **bruddgrensekapasitet** for armerte betongtverrsnitt etter Eurocode 2 ved å
kjøre fib [`structuralcodes`](https://github.com/fib-international/structuralcodes) 0.7.2 —
uendret, fra et vendored hjul — i nettleseren via Pyodide.

Erstatter og overgår `concrete_beam_design` og `concrete_slab_design`.

**Live:** <https://magnusfjeldolsen.github.io/structural_tools/concrete_section_calculator/>

---

## 1. Hva den gjør

Tre analyser, begge momentretninger, to tverrsnittstyper:

| Analyse | Gir |
|---|---|
| **Bøyekapasitet** | `M_Rd` ved gitt `N_Ed`, nøytralakse `x`, `x/d`, tøyning og spenning per armeringslag, bruddform |
| **Moment–krumning** | `M(κ)` i 20 punkter med `M_Ed` og flytepunktet inntegnet |
| **M–N-diagram** | Full kapasitetsomhylling (69 punkter) med lastpunktet inntegnet |

- **Bjelke** `b × h`, armeringslag som `antall × Ø`.
- **Plate** alltid 1000 mm bred (alt per meter), armeringslag som `Ø c/c s`. Tegningen viser jern i
  faktisk senteravstand; motoren får en ekvivalent utsmurt stripe (verifisert innenfor 0,17 %).
- **Feltmoment** (θ = 0, trykk oppe, `M_Ed ≤ 0`) og **støttemoment** (θ = π, trykk nede,
  `M_Ed > 0`) — `M_Ed` er SIGNERT etter `structuralcodes` sin egen konvensjon: sagging er
  NEGATIV, IKKE norsk praksis. Retningen er derfor ikke et eget felt lenger, bare fortegnet.
- Skjær, vertikalt (α = 90°), etter `structuralcodes` sine `VRdc`/`VRds`/`VRdmax`.
- **Fritt tverrsnitt** («Custom», sak #83): ett ytre polygon med hull — hulldekke, kasse,
  T, importert DXF. Se §1.1.
- Flere armeringslag, hvert med egen kant og egen `d_c`.
- Utskriftsklar A4-rapport med tverrsnittsfigur, plott, kontrolltabell og forutsetningskapittel.

**Uttrykkelig utenfor omfang:** riss/SLS, nedbøyning, torsjon, gjennomlokking, forankring,
biaksiell bøying/skjær, forspenning, brann, eksponeringsklasser. Skjær er INNE i omfanget
(endringsrunde 4 §3), men bare vertikalt skjær med α = 90° — se `js/section.js` sin
`validate()` og `python/engine.py` for hva som IKKE støttes (`Asw_max`, skjærfuger,
`VRdc_prin_stress`, skjær i steg/flens). Se `global-devspecs/concrete_section_calculator-plan.md`
§1.1 og §1.2 — §1.2 forklarer også hva som er **kuttet med begrunnelse** (`fiber`-integratoren,
`law: 'sargin'`, `smear_mode: 'bars'`) og som ikke skal legges inn igjen.

### 1.1 Fritt tverrsnitt (polygon med hull)

**Utvekslingsformatet** — delt med `geometry_workspace` (sak #85), og kontrakten mellom dem:

```json
{ "format": "structural-tools-section", "version": 1, "units": "mm",
  "outer": [[y, z], ...], "holes": [[[y, z], ...], ...] }
```

y vannrett, z opp, åpne ringer (en lukket ring godtas), vilkårlig origo. Lastes inn som
fil eller limes inn i geometriseksjonen; «Export section» skriver samme format.
`tests/fixtures/section-hd265-7holes.json` er referansesnittet.

**Hvordan det regnes.** `js/polygon.js` normaliserer polygonet til *omskrevet rektangel
sentrert i origo*, og `geometry.b`/`h` er det omskrevne rektangelet — avledet, aldri
redigerbart. Payloaden sender `section.shape = 'polygon'` med `outer`/`holes` og
**ikke** `b`/`h`. `python/csc_polygon.py` validerer geometrien før marin kalles
(overlappende hull gir ellers `GEOSException` dypt i pakka) og svarer
`{ok: false, error: {code: 'invalid_geometry'}}` med meldingen i klartekst. `structuralcodes`
får geometrien flyttet slik at **betongens tyngdepunkt ligger i origo**: momentene regnes
om tyngdepunktet, der aksialkraften virker. `M_cr = I_y/e · (f_ctm − N/A)` med `e` til
strekkanten. Armeringslag fordeles over betongen i lagets høyde (`layerSpan`), så et
underkantlag i en T havner i steget.

**Det som svarer «ikke tilgjengelig» for et fritt tverrsnitt — med grunn, aldri stille:**

| hva | svar | hvorfor |
|---|---|---|
| Skjær uten `b_w` | `shear.evaluated: false`, `reason: 'bw_missing'`, `shear_ok: null` | Stegbredden kan ikke leses av polygonet. Gi `b_w` eksplisitt (summen av stegene i et hulldekke). `A_c` er polygonets areal. |
| `A_s,min`, `b_t`, `ρ_l` | `null` / `as_min_ok: null` | `b_t` er ikke ett tall for et vilkårlig polygon. |
| Minimum skjærarmering uten bøyler | `asw_min_ok: null` | Bjelke (9.2.2(5)) eller plate (6.2.1(4)) kan ikke leses av polygonet. |
| SLS (spenninger, rissvidde) | `checks.sls_ok: null` + `sls_not_available_custom_section` | `csc_sls` er lukket-form-rektangel; omskrevet rektangel ville regnet hullene som betong. |
| Bøylen i figuren | tegnes ikke | Den ville gått gjennom luft og hull. Bøyleraden regnes fortsatt. |

**Forutsetning: bøyning om y-aksen alene, med fastholding mot sideveis bøyning.**
Tøyningsplanet holdes vannrett (θ = 0/π). For et snitt som ikke er symmetrisk om den
loddrette aksen (L, ensidig flens) krever det samtidig et moment `M_z`. Motoren
rapporterer `M_z` per kombinasjon og `section_props.mz_ratio`; over
`|M_z|/|M_Rd| = 0,05` gis advarselen `lateral_restraint_assumed`, og rapporten skriver
forutsetningen. Terskelen: kapasiteten i fri bøyning faller omtrent med kvadratet av
forholdet, under 0,3 % ved 0,05. Målt på et L-snitt 600×600 (forhold 0,29): M_Rd −343,4
kNm med fastholding mot −321,6 kNm fritt, altså +6,8 % på usikker side uten den.
Toakset bøyning er ikke bygget.

**`b_w`** avvises (`invalid_bw`) hvis den er bredere enn det omskrevne rektangelet, og
skjemaet advarer (`bw_exceeds_web`) når den er bredere enn den minste summen av
betongkorder mellom strekkarmeringen og `z = z_factor·d` over den. Det tallet vises ved
feltet, men fylles aldri inn.

**Geometrigrenser** (like i `polygon.js` og `csc_polygon.py`): påfølgende punkter
nærmere enn 1e-6 mm slås sammen; snitt og hull må være minst 1 mm brede og høye, og
gods mellom hull og rand eller mellom hull minst 1 mm; koordinater innenfor ±1 km.
`tests/fixtures/polygon-validity-cases.json` kjøres gjennom begge.

**`h₀ = 2A_c/u` med `u = ytre omkrets + ½ · hullenes omkrets`** — et dokumentert *valg*
(lukkede hulrom tørker, men langsommere), ikke en EC2-verdi. Kan overstyres.

### 1.2 Forspent armering og beregningssteg (sak #84)

Et `bars`-lag blir et **spennlag** med «Prestressed tendons» i radeditoren: areal per tau
`A_p` (et 12,5 mm tau er 93 mm², ikke π·12,5²/4 = 122,7), `σ_p0` rett før overføring
(strekk positiv — et negativt tall avvises med `invalid_prestress`), `f_p0,1k`, `f_pk`,
`E_p`, `ε_uk`. Føroppspent med heft. Motoren: `python/csc_prestress.py`.

**Stegene** (bare når et lag er forspent, i `result.prestress.stages`):

| steg | modell |
|---|---|
| `transfer` (t₀) | lineær-elastisk snitt over polygonet, `E_cm(t₀)` fra `f_ck(t₀)` (EC2 3.5), tauet med `ε_p0` |
| `long_term` (t∞) | tauspenningen etter tap er kjent; resten av snittet bærer `N − P_∞`, `M − P_∞·e`. χ med `E_c,eff = E_cm/(1+φ)`, svinnkrumning ikke med |
| `loaded` | per karakteristisk/tilnærmet permanent kombinasjon: korttid (`E_cm`) på t∞-tilstanden, tauet med `ε_p* = σ_p,∞/E_p − ε_c(z_p)`. `M_Ed` er TOTALT, `dM` er tillegget |

Strekk over `f_ct` (av riktig alder) ⇒ risset snitt, null strekk i betong. `M_dec`/`M_cr`
er momentene som gir 0 / `f_ct` i fiberen momentet strekker (underkant ved sagging,
overkant ved hogging). Trykk over `f_ck` gir en advarsel: steget er da utenfor den
lineære modellen. Tap etter EC2 5.10.6 (5.46) ledd for ledd (svinn fra
`structuralcodes.codes.ec2_2004`, relaksasjon 3.3.2 klasse 1–3 med anbefalte `ρ_1000`),
eller `σ_p,∞` gitt direkte. ULS: tauet har `ε_p*` som initialtøyning i `structuralcodes`
(P_m,∞).

**Påkrevd inndata:** `f_ck(t₀)` og **alder ved overføring t₀** (døgn). Kryptallet for
tapene er φ(t∞, t₀) regnet av den alderen med tillegg B (RH, sementklasse, levetid og h₀
fra krypboksen) — SLS-boksens `φ_ef`-overstyring og belastningsalder påvirker IKKE tapene.
φ for tapene kan overstyres i steg-panelet.

**Sprøbrudd:** for et forspent snitt bruker `brittle_ok` og `section_props.M_cr` rissmomentet
MED forspenning etter tap (t∞), i governing-radens retning og ved dens N_Ed
(`M_cr_basis: 'prestressed_long_term'`). Duktilitet og bruddform ser tauets totale
tøyning (ε+ε₀) mot f_pd/E_p.

**«Ikke tilgjengelig»** (`available: false` med grunn, `brittle_ok: null`):
- `long_term` og `loaded` når snittet har **slakkarmering sammen med spennlag** — slakken tar
  opp kryp og svinn over tid, og uten en aldersjustert modell ville langtidsspenningene og
  M_dec/M_cr vært 13–19 % på usikker side. t₀ og ULS står.
- `long_term` og `loaded` når snittet **risser ved overføring**; tapene bruker da det rissede
  t₀-planet (én kilde til σ_pi).
- Et risset steg som bare kan balanseres med tau over f_p0,1k (f.eks. tau bare i overkant
  og egenvekt) gir `invalid_prestress` med forklaring, ikke et tall.

**Skjær:** σ_cp fra forspenningen er IKKE med i V_Rd,c (sikker side), og skjærstrekk etter
EC2 6.2.2(2) / EN 1168 for hulldekker er ikke regnet (`prestress_shear_not_included`).

**Ikke med:** overføringslengde `l_pt`, påstøp/samvirke, etteroppspenning uten heft,
rissvidde og EC2 7.2-spenningsgrenser for forspent snitt (`sls_ok` er ubesvart med grunn),
r_inf/r_sup etter EC2 5.10.9, aldersjustert langtidsmodell med slakkarmering, samvirke
mellom tapene i flere spennlag.

**Fasit:** `docs/prestress-hand-calc.py`, skrevet før motoren. Motoren treffer den til
avrunding på 32-kanten og innen 0,51 % på ekte sirkler (σ), se `tests/python/test_prestress.py`.

### 1.3 Jerngrupper i samme rad og flere bøylerader (v6, sak #102)

Spec: `global-devspecs/concrete_section_calculator-v6-bar-groups-and-stirrup-rows.md`.

**Jerngrupper i samme rad.** Et lag kan dele rad med et annet (`row_with`): `Ø16` og `Ø12`
med samme overdekning får hver sin `dc = cover + Ø_bøyle + Ø/2` og dermed hver sin `d`
(hvert jern er et punkt i bøyeberegningen). Uten c/c flettes alle jernene i raden
automatisk og symmetrisk (hjørnene til største Ø); med c/c (`5Ø16 c200`) ligger gruppen på
sitt eget rutenett, eventuelt forskjøvet (`o100`). Fri avstand kontrolleres mellom ALLE
nabojern i raden. SLS-`s` for en delt rad er største nabogap i den sammenslåtte raden.

**Flere bøylerader.** Hver rad har type `outer` (lukket, langs omkretsen — nøyaktig én),
`inner` (lukket, partall bein) eller `link` (enkeltbinder). Regelsettet motoren og skjemaet
deler (`engine._stirrup_rows`/`_stirrup_st_actual`, `section.js:stirrupRowsCounted`/
`stirrupStActual`, låst av `tests/fixtures/v6-st-cases.json` på begge sider):

| regel | slik regnes den |
|---|---|
| **V_Rd,s** (6.8) | `Σ_i (A_sw,i/s_i)·z·f_ywd,i·cot θ` over de TELLENDE radene, hver med sin `f_ywk`. Én rad gir samme tall som før v6. |
| **tellende rad** | `Ø > 0`, `bein > 0`, `s > 0`, positiv `f_ywk`, og `s ≤ s_l,max`. En rad over `s_l,max` holdes utenfor (`stirrup_row_ignored_spacing`) så lenge en annen bærer; oppfyller ingen rad kravet, telles alle og kontrollen feiler. Ugyldige rader får hver sin advarsel. |
| **s_l,max** (9.2.2(6)) | `0,75·d`. `stirrup_spacing_ok` gjelder de tellende radene. |
| **s_t,max** (9.2.2(8)) | `min(0,75·d, 600)` mot største gap mellom nabobein i den TETTESTE serien (tellende rader med minst c/c), alltid målt mellom stegets sider (den ytre radens ytterste bein). En rad med større c/c står ikke i hver serie og tetter ikke gapet. |
| **ρ_w,min** (9.2.2(5)) | Kraftekvivalent: `Σ A_sw,i/s_i·f_ywk,i ≥ 0,08·√f_ck·b_w`. `asw_s_min` med laveste `f_ywk`, og `asw_s_equiv = Σ(A_sw/s·f_ywk)/f_ywk,min` ved siden av — de to er sammenliknbare. |
| **β3** (9.2.2(4)) | Lukkede rader skal bære minst β3 = 0,5 (anbefalt verdi) av den nødvendige skjærarmeringen: `V_Rd,s,lukket ≥ 0,5·V_Ed` når `V_Ed > V_Rd,c` og det finnes tellende bindere (`stirrup_link_share_ok`). |

**Beinplassering** (`rebar.js:stirrupLegPositions`): ytre bein i `±(b/2 − c_side − Ø/2)`;
automatiske bein jevnt mellom, tildelt symmetrisk — lukkede bøyler som nabopar utenfra og
inn, vekselvis venstre/høyre (to indre → venstre og høyre bøyle; én → `±x`), bindere og odde
bein i midten. Inner-/link-bein snappes til nærmeste ledige jern i den laveste jernraden
(speilpar begge eller ingen). `leg_y` overstyrer for sin rad.

**«Calculate as wide beam»** (plate → bjelke, `store.convertSlabToWideBeam`): `b = 1000`,
hvert `Ø c/c s`-lag blir `ceil(1000/s)` jern — rundet OPP, så arealet aldri går ned (c150
gir 7 jern, +5 %; c300 gir 4, +20 %), og kvitteringen viser økningen. Et lag alene i sin rad beholder c/c når rutenettet får plass innenfor
bøylen, ellers automatisk; lag i delt rad flettes automatisk. Én ytre bøyle med c/c fra
`s_l,max` (rundet ned til 25, maks 200). Indre bøyler legges ikke til — `s_t`-advarselen sier
fra. Kvitteringen forklarer bøylevalget (c/c fra `s_l,max`, Ø fra standard eller
`ρ_w,min`) og nullstilles ved lasting av fil/eksempel og ved typebytte. En parkert bjelke
erstattes bare når brukeren bekrefter det («Keep the earlier beam (cancel)» avbryter); en
urørt standardbjelke teller ikke som parkert.

**c/c i en bjelke** (Beam/Custom): `Ø16 c200` uten antall i korthånden eller lageditoren
blir `mode:'bars'` med `spacing` og så mange jern som får plass innenfor bøylen,
`floor(W/s)+1` (`rebar.js:barsFitAtSpacing`, samme grenser som `rowBarPositions`). Deler
laget rad med en tidligere gruppe med samme c/c, forskyves det `s/2` og får antallet som
passer i det forskjøvne rutenettet (eksempel 1: `Ø16 c200` → 5, `+ Ø12 c200` → 4).
Forhåndsvisningen sier «→ 4 × Ø12 c/c 200 (fits 4 in 920 mm)». Et eksisterende
`mode:'spacing'`-lag i en bjelke regnes som før (per meter), men får advarselen
`spacing_layer_in_beam` med tallene og knappen «Convert to n bars». Plate er uendret.

**Bøylebein mot hverandre og mot jern.** De automatiske beina plasseres så to bein aldri
står nærmere enn `(Ø_a+Ø_b)/2 + fri avstand` når det går (speilpar utenfra og inn). Går
det ikke, eller står manuelle `leg_y` for tett, kommer `stirrup_legs_too_close`; et
indre/binder-bein uten lengdejern innenfor `(Ø_jern+Ø_bein)/2 + 5 mm` gir
`stirrup_leg_without_bar`. Er antall bein og `leg_y` uenige, teller motoren
`min(bein, len(leg_y))` i A_sw. Ett enkelt oppsett (én rad uten `kind`/`leg_y`) bruker den
gamle snappingen uendret.

**f_ywk:** over 600 MPa er en FEIL (`stirrup_fywk_too_high`, usikker side); under 400 MPa
en advarsel. En ny bøylerad arver ikke en f_ywk utenfor 400–600. **Typebytte** setter
antall bein: Link → 1, Inner → 2 med mindre det alt er et partall ≥ 2, Outer → minst 2. Uten
ytre rad tegnes ingen lukket omkretsbøyle.

**s_t for én rad:** motoren sender `stirrup_transverse_spacing_ok` bare med `leg_y`. For
ett enkelt oppsett legger resultatlaget til linja «Transverse leg spacing s_t ≤ s_t,max»
fra de samme beina (`section.js:singleRowStCheck`), og en `Not OK` der gjør den samlede
vurderingen `Not OK`, som i flerradstilfellet. Motorens svar er uendret. Rapporten har
også en egen del «Warnings from the input checks».

**Eksempler** (`examples/`, håndregning `docs/bar-groups-hand-calc.py`, motor innen 0,5 %):

| eksempel | M_Rd [kNm] | V_Rd [kN] | s_t / s_t,max [mm] | merknad |
|---|---|---|---|---|
| 1 bred bjelke 1000 × 350, Ø16+Ø12 i én rad, ytre + 2 indre | 183,0 | 274,4 | 200 / 223 | alle kontroller oppfylt |
| 2 bjelke 400 × 600, 3Ø25+2Ø16 flettet, ytre + binder | 504,9 | 252,5 | 320 / 398 | lukket V_Rd,s 217,7 ≥ 0,5·200 |
| 3 som 2, ytre Ø12 (500) + indre Ø8 c250 (400) | 502,7 | 379,0 | 318 / 397 | `asw_s_equiv` 2,287 ≥ 0,438 |
| 4 referanse, én ytre rad Ø12 c200, gammel form | 131,4 | 130,6 | 918 / 221 | motoren regner som før v6; skjemaet varsler s_t, og resultat/rapport viser s_t Not OK |

**Ikke med:**
- Beinets sideveis avstand fra jernsenteret (bøylen ligger an mot jernet, ikke i senter)
  er ikke med i `leg_y` — beinet står i jernets `y`.
- Slab: ingen bøyler; delte striperader har ingen posisjoner i payloaden, så SLS-`s` er
  `s/2` (lik c/c, antatt perfekt forskjøvet), minste c/c (to ulike, eksakt) eller grenser
  (tre eller flere; ved terskelen tas den største `s_r,max`).
- Fritt tverrsnitt: bøyleradene regnes, men `leg_y` sendes ikke, og `s_t` kontrolleres ikke.
- **Stålets fastning:** `structuralcodes` sin `elasticplastic` går til `(ε_ud, f_tk/γ_s)`,
  dvs. stigningen er `(f_tk − f_yk)/γ_s` over `ε_ud − ε_yd`. EC2 fig. 3.8 (kurve A) har
  `k·f_yk/γ_s` ved `ε_uk`; avkuttet ved `ε_ud` gir det en litt lavere spenning. Forskjellen
  på M_Rd er ≈ +0,2 % for eksemplene over (håndregningen bruker samme lov som motoren).

---

## 2. Kjøre lokalt

Modulen er ren statisk HTML + ES-moduler. Den må serveres over HTTP — `file://` virker ikke, fordi
worker-en er en **modulworker** og Pyodide hentes over nett.

```bash
npm run dev:serve        # serverer hele repoet, som GitHub Pages
# -> http://localhost:8080/concrete_section_calculator/
```

Tester:

```bash
npm run test:concrete-section                                   # JS, node:test
python -m pytest concrete_section_calculator/tests/python/      # motoren, CPython
```

---

## 3. Filer og eierskap

```
concrete_section_calculator/
  index.html                  UI-skall, GA-tag, MODULE_CONFIG, window.ModuleAPI
  print.css                   A4-rapport (skjermoverlegg + @media print)
  README.md                   denne fila
  js/
    meta.js                   MODULE_VERSION/ID/NAME — bumpes HER og bare her
    store.js                  tilstand + subscribe/notify
    materials.js              kvaliteter, faktorer, avledede materialverdier
    section.js                geometrimodell, avledede størrelser, validering
    rebar.js                  armeringslag, barPositions, utsmurt stripe
    payload.js                tilstand -> motor-payload
    polygon.js                fritt tverrsnitt: format, normalisering, kord, gyldighet
    numeric-input.js          uttrykksfelt («35+8», «20*5^2/8»)
    section-draw.js           tverrsnitts-SVG (skjerm og papir)
    charts.js                 M–κ- og M–N-SVG, lastpunkt, radiell λ
    solver-client.js          worker-håndtak: init/run/cancel/progress
    results.js                resultatformatering, norske statustekster
    report.js                 A4-rapportbygger
    ui.js                     DOM-binding
    main.js                   oppstart og orkestrering
  workers/solver-worker.mjs   Pyodide-vert + meldingsprotokoll
  python/engine.py            run(payload, progress=None) — eneste structuralcodes-kode
  python/csc_polygon.py       fritt tverrsnitt: validering og A/I_y/tyngdepunkt
  python/wasm_stubs.py        install_stubs() — triangle + scipy
  vendor/*.whl                structuralcodes, vendored
  docs/                       forskningsgrunnlag. LES, ikke rediger
  tests/                      fixturer + JS- og Python-tester
```

Alt i `js/` **unntatt `ui.js` og `main.js`** er DOM-fritt og rent, og kjører i `node --test`.

---

## 4. Oppgradere `structuralcodes`

Dette er hele grunnen til at hjulet er vendored og lastes med `loadPackage` i stedet for å bygges
inn i et tarball-bunt: **oppgraderingen er å bytte én fil.** Ingen byggesteg, ingen
kjøretidsavhengighet til PyPI.

1. **Legg det nye hjulet i `vendor/`.**

   ```bash
   pip download structuralcodes==<ny versjon> --no-deps -d concrete_section_calculator/vendor/
   ```

   Filnavnet **må være et gyldig wheel-navn** (`structuralcodes-<versjon>-py3-none-any.whl`).
   Pyodide svarer `InvalidWheelFilename` på alt annet, og `Content-Type` ser den ikke på —
   `application/octet-stream` er verifisert greit.

2. **Bump `SC_WHEEL_URL` i `workers/solver-worker.mjs`.** Den står øverst i fila:

   ```js
   const SC_WHEEL_URL = new URL('../vendor/structuralcodes-0.7.2-py3-none-any.whl', import.meta.url).href;
   ```

   Oppdater `STRUCTURALCODES_VERSION` i `js/meta.js` i samme commit — den trykkes i rapportens
   forutsetningskapittel.

3. **Kjør stub-ekvivalenstesten. Dette steget er ikke valgfritt.**

   ```bash
   python -m pytest concrete_section_calculator/tests/python/test_stub_equivalence.py
   ```

   Den gjør to ting, og begge er avgjørende:

   - Kjører referansetilfellet i to underprosesser — én med ekte `scipy`, én med
     `wasm_stubs.install_stubs()` — og påstår **identiske tall**.
   - Gransker installert `structuralcodes` for `scipy`-importer og **feiler hvis settet har
     endret seg** fra de fire kjente stedene.

   `scipy` er 13,87 MB over nettet og 2 176 ms CPU per last, og `structuralcodes` 0.7.2 bruker
   nøyaktig tre funksjoner av den (`lu_factor`/`lu_solve` som par, pluss `interp1d`/`griddata` i kode
   vi ikke rører). Stubben erstatter LU-løsningen med `np.linalg.solve` — samme LAPACK-rutine, målt
   bit-identisk. Utvider en ny versjon av pakken sin `scipy`-bruk, skal det oppdages **høylytt i
   test**, ikke stille i nettleseren hos en bruker.

4. **Kjør resten**: `npm run test:concrete-section` og
   `python -m pytest concrete_section_calculator/tests/python/`.

Samme framgangsmåte gjelder Pyodide: bump `PYODIDE_VERSION` i `workers/solver-worker.mjs` og
`<link rel="modulepreload">`/`<link rel="preload">`-URL-ene i `index.html`. De peker på samme
versjon, og en glemt oppdatering her gir en nedlasting som ikke gjenbrukes — ikke en feil, bare en
tregere side.

---

## 5. Meldingsprotokollen — tre feller

`{ type, msgId, payload }` i begge retninger. Formen er **frosset** i plan §3.3.
`js/solver-client.js` eier klientsiden; `workers/solver-worker.mjs` eier worker-siden.

1. **`cancel` MÅ bære `payload.target`** — `msgId`-en for løpet som skal avbrytes. Uten den vet ikke
   worker-en hvilken jobb som skal kastes ut av køa, og «Avbryt» blir en knapp som svarer «ok» uten
   å avbryte noe.
2. **`{ok: false}` fra motoren kommer som `type: 'result'`, ikke `error`.** `axial_out_of_range` er
   et **svar** brukeren skal lese, ikke en krasj. `error` er reservert for worker- og
   kjøretidssvikt.
3. **`pct` er et heltall 0–100**, ikke 0–1. En klient som ganger med 100 én gang for mye får en
   framdriftslinje som står på 100 % fra første sekund.

### 5.1 «Avbryt» er skrudd av for to av tre analyser

Bøyekapasitet er målt til 54 ms og M–N-diagrammet til 60–140 ms. Et løp som **allerede regner** kan
ikke stoppes — eneste utvei er `worker.terminate()` og en ny 10 MB oppstart. Å tilby det for å angre
en 50 ms jobb er et dårlig bytte. Bare moment–krumning er avbrytbar, og der er avbruddet gratis:
det er å la være å sende neste punkt.

### 5.2 Moment–krumning drives fra JS, ett punkt om gangen

`options.mc_chi` lar `engine.py` regne **ett** krumningspunkt per kall. Det gir determinat framdrift
(«punkt 7 av 20») og ekte avbrytbarhet.

Framgangsmåten i `solver-client.js`:

1. Ett **probe-kall** med en triviell `mc_chi`, bare for å få `moment_curvature.chi_plan` —
   krumningsrutenettet regnes inne i pakken, og JS kan ikke gjette det. Probepunktets egen verdi
   kastes; det hører ikke til rutenettet.
2. Ett kall per verdi i `chi_plan`, i rekkefølge, med framdrift og avbruddssjekk mellom hvert.
3. Kurven settes sammen av punktene. `yield_index` settes etter motorens egen regel (`pre − 1`, og
   bare når vi kom så langt), `truncated` når kurven stoppet før planen var kjørt ferdig.

**Enhetene er størrelser hele veien.** `chi_plan` kommer som størrelser, og `mc_chi` **tas** som
størrelse: motoren gjør `abs()` og setter fortegnet selv ut fra θ. Planverdiene sendes derfor
uendret. Tidligere ganget klienten med `meta.moment_sign`, fordi motoren den gangen tolket `mc_chi`
fortegnsatt og et positivt tall ga et tøvete moment. Det er rettet i `engine.py`, og kompensasjonen
er fjernet — en kompensasjon for en feil som ikke finnes lenger, er selv en feil som venter.

**Avbrudd** er å la være å sende neste punkt. Et punkt som allerede regner kan ikke stoppes, men det
tar ~30 ms, så det merkes ikke. Punktene som alt er regnet beholdes, og kurven merkes `truncated`
med en `mc_truncated`-advarsel.

Den ene reserven som står igjen: er `chi_plan` `null` eller tom, kjøres ett samlet kall med ubestemt
framdrift. Plan §5.2 sier at feltet er `null` hvis pakken endrer seg — rutenettet bygges via en
**privat** metode i `structuralcodes`, og forsvinner den i en oppgradering, mister JS bare
muligheten til å drive punktvis. Reserven er altså for en framtidig oppgradering, ikke for noe som
forventes i dag.

---

## 6. Oppvarming

Motoren initialiseres ved **sidelast**, parallelt med at brukeren fyller ut skjemaet. Brukeren
bruker 10–30 sekunder på skjemaet, og det skjuler hele kaldstarten på ~10,2 MB / ~2,6 s.

- Statuspillen viser **fase og nedlastet mengde**. Mengden er et **anslag** merket med «≈»:
  Pyodides egne henter kan ikke måles utenfra, og worker-en sender heller `bytes: null` enn et tall
  den gjetter. Anslaget bygger på de målte størrelsene i plan §3.2 og vises aldri som en måling.
- `navigator.connection.saveData` ⇒ **ingen forhåndslasting.** Da venter vi til første «Beregn»,
  som er et samtykke.
- **En feilet oppvarming låser ikke sida.** Blokkert CDN, frakoblet maskin eller bedriftsproxy gir
  en klikkbar «Prøv igjen», ikke en død knapp. Skjemaet virker, og tverrsnittstegningen er ren
  JavaScript som aldri venter på motoren.

---

## 7. `window.ModuleAPI` — fem avvik fra `plan_IO-structure_for_modules.md`

`index.html` eksponerer `MODULE_CONFIG` og `window.ModuleAPI` med
`getConfig / getInputs / setInputs / calculate / getLastResults / getLastInputs / getOutput /
getAllOutputs / hasResults`, **pluss `ready(): Promise<void>`**.

Spesifikasjonen er skrevet for moduler som regner synkront i JavaScript. Denne regner i Python i en
worker, bak 10 MB kjøremotor. Fem ting kan derfor ikke oppfylles, og de står her fordi en konsument
som ikke vet om dem får feil svar uten at noe feiler:

### Avvik 1 — `calculate()` er asynkron

Den returnerer et `Promise`. En eksisterende konsument som gjør

```js
const r = ModuleAPI.calculate(x);
if (r.success) { /* ... */ }
```

ser et sant Promise-objekt og leser `undefined`. Riktig bruk:

```js
const result = await ModuleAPI.calculate(inputs);
```

`calculate()` **venter selv** på at motoren er initialisert i stedet for å avvise. Trykker man
«Beregn» ett sekund etter sidelast, føles knappen treg — den feiler ikke.

### Avvik 2 — resultatformen er plan §5.2, ikke `{success, inputs, intermediate_calculations, results, status, _metadata}`

Resultatet er objektet `engine.py` returnerer:

```js
{ ok, schema, analysis, meta, materials, section_props,
  bending | moment_curvature | nm_domain, checks, warnings }
```

`MODULE_CONFIG.outputs[].path` peker derfor inn i **denne** strukturen —
`bending.M_Rd`, `section_props.d_eff`, `checks.all_ok` — ikke i spesifikasjonens.
Et mislykket svar er `{ ok: false, schema, error: {code, message, detail} }`.

### Avvik 3 — `calculate()` er ikke en ren funksjon av argumentet

Den avhenger av worker-tilstand og av nettet, og kan feile av grunner som ikke ligger i inndataen:
blokkert CDN, avbrutt nedlasting, en worker som ble terminert. Samme inndata kan derfor gi et svar
den ene gangen og `{ok: false, error: {code: 'runtime_load_failed'}}` den neste. En arbeidsflyt som
kjeder moduler må håndtere det — det er ikke en feil som kan valideres bort på forhånd.

### Avvik 4 — «returner ALLE mellomverdier» er ikke oppnåelig

`structuralcodes` eksponerer ikke sine indre trinn: likevektsiterasjonene, integrasjonen over
geometrien og pivotsøket skjer inne i pakken og finnes ikke som verdier å hente ut. Plan §5.2 gir
alt pakken faktisk gir — tøyningsplanet (`eps_a`, `chi_y`), nøytralaksen, tøyning og spenning per
armeringslag, materialverdiene og kontrollene. Å oppfylle kravet ville krevd en gaffel av pakken,
og da er hele premisset — å kjøre oppstrøms `structuralcodes` **uendret** — borte.

### I tillegg: `ready()`

```js
await ModuleAPI.ready();   // løses når kjøremotoren er oppe
```

Står ikke i spesifikasjonen, men en konsument som vil vite om den første beregningen kommer til å
ta 3 sekunder eller 50 millisekunder har ingen annen måte å finne det ut på.

---

### Avvik 5 — lastvirkningen er en LISTE, ikke to skalarer

Fram til endringsrunde 2 hadde `MODULE_CONFIG.inputs` feltene `loads.N_Ed` og `loads.M_Ed`.
**De finnes ikke lenger.** Lastvirkningen er nå `combos`, en liste med én rad per
lastkombinasjon, pluss `activeCombo`:

```js
combos: [
  { id: 'C1', name: 'ULS 1', N_Ed: -500, M_Ed: -250, V_Ed: 120 },
  { id: 'C2', name: 'ULS 2', N_Ed: 0,    M_Ed: 150,  V_Ed: 80 },
],
activeCombo: 'C1',
```

kN og kNm, trykk negativ. `M_Ed` er SIGNERT etter `structuralcodes` sin egen konvensjon
(endringsrunde 4 §1): sagging er NEGATIV, støttemoment er POSITIV — IKKE norsk praksis.
`V_Ed` er en STØRRELSE; fortegnet betyr ingenting for skjærkapasiteten (§4.1c).

En konsument som satte `loads.N_Ed` må sette `combos` i stedet. Det er et brudd, og det
står her fordi et brutt felt som INGEN har dokumentert er verre enn bruddet selv — da
setter man verdien, ingenting feiler, og beregningen kjører på en last som aldri ble
lest.

Merk også at **retningen ligger i `M_Ed` sitt eget fortegn**, per kombinasjon — den finnes
IKKE lenger som et eget felt (verken på kombinasjonen eller på tilstanden; det gamle
`direction`/`state.direction` er borte, endringsrunde 4 §1.2/§7). Et støttesnitt har ofte
både felt- og støttemoment på ulike rader. Tegningen og armeringstabellen bruker
`activeComboTheta(state)` (avledet fra den AKTIVE kombinasjonens `M_Ed`) fram til det
finnes et resultat; etter en kjøring viser de den dimensjonerende kombinasjonens tilstand.

`bending` og `nm_domain` regner **alle** kombinasjonene og rapporterer den dimensjonerende
i `<analyse>.governing`. `moment_curvature` regner bare `activeCombo`, fordi en
M–κ-kurve per natur gjelder én aksialkraft.

Auto-N–M-regelen (§2) håndheves i `store.js` selv, ikke som tre separate UI-triks: så snart
`allowedAnalyses(state)` ikke lenger tillater `analysis: 'bending'`, tvinger tilstanden
`analysis` til `nm_domain`. Det gjelder derfor UANSETT hvordan tilstanden ble satt —
analysechippen (deaktivert, med begrunnelsen i `title`), tastatursnarveien `1` (ingen
effekt), en lastet fil (`serialize.js` normaliserer i tillegg med notatet
`analysis_forced_to_nm_domain`), og `ModuleAPI.setInputs()`. Det finnes altså IKKE en fjerde
vei UTENOM regelen: en regel som bare gjelder når man klikker, er ikke en regel — den ligger
i tilstanden, og en konsument av arbeidsflyt-API-et er underlagt den akkurat som en person
som fyller ut skjemaet.

## 8. Distribusjon

- Mappa står i kopi-løkka i `.github/workflows/deploy-all-modules.yml`. **Ikke trim den bort** —
  `paths:`-filteret treffer mappa via `concrete_*/**`, men uten løkke-oppføringen blir sida 404 selv
  om alt er kommitert.
- `module-registry.json` **genereres automatisk** fra `<title>` og `<meta name="description|keywords">`
  i `index.html`. Ikke rediger registerfila for hånd; endringene blir overskrevet.
- Google Analytics-taggen ligger rett etter `<head>`, eksakt som `CLAUDE.md` krever.
- `.whl` serveres som `application/octet-stream` (fallback i `scripts/dev-server.js`) — verifisert
  greit for `loadPackage`.

---

## 9. Tall å kjenne igjen (regresjonsgrunnlag)

Bjelke 300×600, C30/37, **α_cc = 1,0**, 3Ø20, overdekning 40:

```
A_s = 942,4778 mm²   d = 550 mm   f_cd = 20,0 MPa   f_yd = 434,783 MPa
n_min = −4 010 438,41 N            n_max = +442 554,79 N
M_Rd (θ=0, n=0)       = −215 006 759,19 Nmm
M_Rd (θ=0, n=−500 kN) = −305 396 903,0  Nmm
moment–krumning: 20 punkter, flyt på indeks 9
```

Plate 1000×200, Ø12 c/c 113 (A_s = 1000 mm²/m), overdekning 25: `M_Rd = −69 864 525,0 Nmm/m`.

**Merk α_cc = 1,0**: UI-standarden er 0,85 (norsk NA), så fixturene bærer 1,0 mens skjemaet starter
på 0,85. Det er to ulike inndatasett, ikke en uoverensstemmelse.

## Tegne tverrsnittet (cad2d, #93)

For **Custom** åpner et klikk på tverrsnittsfiguren (eller «Edit geometry…» i
Custom-panelet) den felles 2D-editoren (`cad2d/`) i et overlegg: tegn former og
hull, importer DXF (automatisk eller «Lines only» → «Make shapes» / «Make
holes»), samme taster som Geometry Workspace. **OK** sender polygonet med hull
gjennom samme vei som «Load section file» (`setCustomPolygon`), og tilbake i
klassisk visning er A, I og figuren oppdatert. **Cancel** endrer ingenting.

Tegningen lagres i `geometry.cad` (dokumentformat `cad2d.document`), så formene
kan redigeres igjen og følger med i lagret fil og delt lenke. Den er aldri en
kilde til tall — polygonet er det, og et polygon fra fil eller innliming
fjerner en gammel tegning. Bjelke og plate er urørt. Mens overlegget er åpent,
gjelder editorens taster; csc sine snarveier (Ctrl+Space, Ctrl+Enter, Alt-merker)
virker utenfor. Statusmeldingene inne i editoren er foreløpig på norsk.

`tests/cad-editor.test.mjs` låser dette.
