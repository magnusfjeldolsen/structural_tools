# concrete_section_calculator v6 — jerngrupper i samme rad og flere bøylerader

Sak #102. Gren `csc-102-jerngrupper-og-flere-boyletyper`.

## 0. Mål og prinsipper

En ingeniør skal raskt kunne beskrive en bred bjelke med bjelkearmering — f.eks.
1000 × 300 med Ø16 og Ø12 flettet i underkant, en ytre bøyle og to indre bøyler — og få
stedlig kapasitet (M_Rd, V_Rd, SLS).

1. **Hvert jern er et punkt.** Beregningen ser enkeltjern med egne `(y, z)`. Grupper finnes
   bare for å gi jern felles parametere. Ø16 og Ø12 med samme overdekning har ulik `dc`
   (`cover + bøyle + Ø/2`) og dermed ulik `d` — det skal komme eksakt ut.
2. **Én kilde per tall.** `barPositions`-familien i `rebar.js` er eneste kilde til
   jernkoordinater; én ny funksjon er eneste kilde til bøylebeinenes posisjoner. Figur,
   payload, validering og rapport leser de samme funksjonene.
3. **Enkelt først.** Standardoppførselen skal gi riktig snitt uten at brukeren skriver
   koordinater. Manuell overstyring finnes, men er valgfri.
4. **Ingen regresjon.** En tilstand uten de nye feltene skal gi bit-identisk payload og
   resultat som før. Alle eksisterende fixturer og tester skal stå urørt og grønne.
5. Gjelder **Beam**. Slab og Custom: se §4.

## 1. Datamodell (JS-tilstand)

### 1.1 Lag (`state.layers[i]`) — nye, valgfrie felt

Et lag er fortsatt én gruppe like jern. Nytt:

| felt | type | betydning |
|---|---|---|
| `row_with` | `string \| null` | id til et annet lag på SAMME kant. Lagene deler da **rad**: samme posisjon i EC2 8.2-stakken, og de plasseres sideveis i forhold til hverandre. `null`/fraværende = egen rad (som i dag). |
| `spacing` (i `mode: 'bars'`) | `number \| null` | valgfri senteravstand c/c [mm]. Satt: gruppens `count` jern ligger med denne c/c, sentrert om radens midte pluss `y_offset`. Ikke satt: automatisk plassering. |
| `y_offset` | `number` (default 0) | sideforskyvning [mm] av en gruppe med `spacing` satt. Ignoreres ellers. |

Regler:
- `row_with` løses til en **rad** = mengden lag forbundet gjennom `row_with` (transitivt) på
  samme kant. Peker `row_with` på et lag som ikke finnes, på motsatt kant, eller på seg
  selv/i ring, behandles laget som egen rad, og `validate()` gir en feil med kode.
  Sletting av laget det pekes på skal rydde `row_with` hos de andre (store).
- **Auto-dc** (`recomputeAutoDc`, `stackedDc`): raden er enheten i stakken. Hvert lag i
  raden får `dc = (radens ytterkant) + Ø_egen/2`, der radens ytterkant er
  `cover + bøyle` for ytterste rad, ellers forrige rads innerkant + fri avstand. Forrige
  rads innerkant bestemmes av radens STØRSTE Ø; fri avstand `minClearBetween` bruker den
  største Ø i hver av de to radene. Låste lag (`dc_auto: false`) beholder sin `dc` og er
  fortsatt referanse.
- **Sideveis plassering i en rad** (én funksjon, f.eks. `rowBarPositions(row, geometry, opts)`;
  `barPositions(layer, …)` for et lag i en delt rad skal returnere lagets andel av den):
  - Grupper med `spacing` satt: `y_k = y_c + y_offset + (k − (n−1)/2)·spacing`.
  - Grupper uten `spacing` («auto»): alle auto-jern i raden fordeles samlet over bredden.
    Ytterjernene ligger an mot bøylen med SIN egen Ø (`±(b/2 − cover_side − bøyle − Ø/2)`),
    de øvrige jevnt mellom ytterjernenes sentre. Tildeling av plasser til grupper:
    deterministisk, symmetrisk om midten så langt antallene tillater det, hjørnene til
    gruppen med størst Ø (ved likhet: første i `state.layers`), resten flettet så jevnt som
    mulig. Regelen dokumenteres i koden og låses med tester (f.eks. 4Ø16+3Ø12 →
    16-12-16-12-16-12-16; 2Ø25+1Ø16 → 25-16-25; 5Ø16+2Ø12 symmetrisk).
  - Én gruppe alene i en rad uten `spacing`: nøyaktig dagens oppførsel.
- **Fri avstand** (`validate()`): for hver rad kontrolleres fri avstand mellom ALLE
  nabojern (på tvers av grupper) mot `minClearBetween(ØA, ØB)`, og at ytterjernene ligger
  innenfor bøylen. Erstatter `layer_too_wide` for delte rader/c-c-grupper; meldingen
  skal si hvilke to jern som er for nære og hvor mye som mangler.
- Spennlag (`layer.prestress`) kan ikke ha `row_with` i denne runden (feil med kode).

### 1.2 Bøylerader (`state.shear.stirrups[i]`) — flere rader tillates

Eksisterende felt beholdes: `id, dia, spacing, legs, fywk, alpha`. Nytt:

| felt | type | betydning |
|---|---|---|
| `kind` | `'outer' \| 'inner' \| 'link'` | `outer`: lukket bøyle langs omkretsen (rad 0 er alltid dette). `inner`: lukkede indre bøyler. `link`: enkeltbindere/S-kroker. Default: rad 0 `outer`, øvrige `inner`. |
| `leg_y` | `number[] \| null` | valgfri manuell y-posisjon for radens bein [mm fra senter]. `null` = automatisk. |

- `legs` er antall vertikale bein raden bidrar med i skjærsnittet (som i dag). `outer`
  ≥ 2; `inner` partall ≥ 2; `link` ≥ 1.
- En `outer`-rad med `legs > 2` oppfører seg som i dag (indre bein, snappet til jern).
- Maks én `outer`-rad. Finnes ingen `outer`, er det en valideringsfeil.
- **Beinposisjoner** — én funksjon, f.eks. `stirrupLegPositions(state)` →
  `[{row_id, y, dia, spacing, fywk}]`: ytre bein ved `±(b/2 − cover_side − Ø/2)`;
  automatiske indre bein fordelt jevnt over bredden mellom ytterbeina, samlet for alle
  rader. Bein i `inner`/`link`-rader går ALLTID til nærmeste ledige jern i ytterste
  strekkrad (beinet omfar jernet), uten avstandsvindu; hjørnejern som ligger an mot den
  ytre bøyla er tatt av den, og finnes det færre ledige jern enn bein, beholder resten
  sin jevne plass. Ekstra bein i en enkelt `outer`-rad med `legs > 2` snappes som før,
  bare innenfor `min(pitch/2, 1,5·(Ø_jern + Ø_bøyle)/2)`. `leg_y` overstyrer for sin rad.
- **Overdekning**: `stirrupCoverDia` (loddrett, inngår i `dc`) = største Ø blant de
  LUKKEDE radene (`outer`/`inner`) — jernene hviler på dem. `link` teller ikke. Sideveis
  innrykk bruker `outer`-radens Ø. Med bare én rad er begge lik dagens verdi.
- Sperrene `stirrup_multiple_rows_unsupported` og `stirrup_mixed_fywk` fjernes.

## 2. Payload-kontrakt (JS → motor)

`section.rebar[i]` er uendret i form: hvert lag sender sine egne `bars: [{y,z,dia}]` fra
den felles plasseringen. Nytt valgfritt felt `row: <string>` (radens id = id-en til første
lag i raden i `state.layers`-rekkefølge), **bare når laget deler rad** — ellers utelates
feltet, slik at gamle payloader er bit-identiske.

`section.shear.stirrups[i]`: eksisterende felt + `kind` og `leg_y: number[]` (de faktiske,
beregnede beinposisjonene for raden). For å holde gamle payloader bit-identiske sendes
`kind`/`leg_y` **bare når det er mer enn én rad eller `leg_y`/`kind` avviker fra dagens
enkle tilfelle**. Motoren skal tåle at feltene mangler og da oppføre seg som i dag.

## 3. Motor (Python)

### 3.1 Bøyning
Ingen modellendring: lagene sendes som i dag, og `d` følger av hvert lags `dc`. Verifiser
med test at to grupper i samme rad med ulik Ø gir `M_Rd` lik håndregning med to ulike `d`.

### 3.2 Skjær (`_shear_result`)
- `V_Rd,s = Σ_i (A_sw,i/s_i) · z · f_ywd,i · cot θ` — én `VRds` per rad med radens egen
  `fywk`, summert. Én rad skal gi bit-identisk tall som før.
- `V_Rd,max`: felles, uendret.
- `ρ_w,min` (9.2.2(5)): kontrolleres kraftekvivalent — `Σ A_sw,i/s_i · f_ywk,i ≥ 0,08·√f_ck·b_w`.
  Rapporter fortsatt `asw_s` (sum) og `asw_s_min`; med blandet `fywk` regnes
  `asw_s_min` med den LAVESTE `fywk` og kontrollen gjøres kraftekvivalent. Samme
  prinsipp for `asw_s_required`.
- `s_l,max = 0,75·d·(1+cot α)` (9.2.2(6)), **per rad**: en rad med `s_i > s_l,max`
  telles IKKE i `V_Rd,s` (trykkdiagonaler kan passere mellom bøylene), og gir advarsel
  `stirrup_row_ignored_spacing`. `stirrup_spacing_ok` er sann når minst én rad oppfyller
  kravet og ingen rad er holdt utenfor. Med én rad: samme tall og samme sjekk som i dag
  (i dag telles raden selv om sjekken feiler — den oppførselen beholdes for én rad, slik
  at eksisterende fixturer står). Antakelsen dokumenteres i svaret.
- `s_t,max = min(0,75·d, 600)` (9.2.2(8)): kontrolleres mot største avstand mellom
  nabobein i `leg_y` samlet over alle rader. Nytt resultatfelt `st_actual` (største
  beinavstand) og sjekk `stirrup_transverse_spacing_ok`. Mangler `leg_y` (gammel
  payload): regnes som i dag.
- Resultat per kombinasjon får `rows: [{id, kind, asw_s, fywd, V_Rd_s, spacing, sl_ok, counted}]`
  ved siden av dagens felt. Eksisterende felt beholder navn og betydning.

### 3.3 SLS (`csc_sls.py`)
- Senteravstanden `s` i rissviddeformelen skal for lag som deler `row` regnes fra de
  **sammenslåtte** jernposisjonene i raden (største nabogap), ikke som maks per lag.
  Lag uten `row`: uendret.
- `phi_eq` (lign. 7.12) håndterer allerede blandede Ø — verifiser med test.

## 4. Slab og Custom

- **Slab**: fortsatt utsmurt stripe og ingen bøyler. `row_with` tillates slik at to
  lag kan dele rad (riktig `dc` for hver Ø, og figuren forskyver den andre gruppen
  `s/2` i stedet for å tegne jernene oppå hverandre). SLS-`s` for delt rad i plate:
  største nabogap i den flettede plasseringen (samme regel som §3.3).
- **«Regn som bred bjelke»**: knapp i Slab som bytter til Beam med `b = 1000`, og gjør
  `Ø c/c s`-lag om til `count = round(1000/s)` med `spacing = s` bevart, slik at
  jernene ligger på samme sted. Legger til standard ytre bøyle.
- **Custom**: ingen ny funksjon. `row_with`/c-c virker der `layerSpan` gir ett entydig
  betongparti; bøylerader regnes (motoren er geometriuavhengig) men tegnes ikke, som i
  dag. Ingen regresjon i custom-testene.

## 5. Grensesnitt

- **Armeringslista**: en rad som deler rad med en annen vises innrykket/koblet til den,
  med tydelig merke (f.eks. «+ same row as L2»). I lagets redigeringspanel: valg
  «Row: own row / same row as L…», og (bjelke) valgfritt felt c/c og offset under
  «Placement: Auto / c/c». Standard er Auto.
- **Shorthand**: `4Ø16 b` som i dag. Nytt: `+` foran linja legger gruppen i samme rad som
  sist tilføyde lag på samme kant (`+ 3Ø12 b`), og `c200` i bjelke betyr c/c (`5Ø16 c200 b`),
  `o100` offset. Parseren skal fortsatt godta alt den godtar i dag. Forhåndsvisningslinja
  under feltet skal si hva som blir resultatet («same row as L2 · auto-interleaved»).
- **Skjær**: «+ Add stirrups» virker for flere rader. Hver rad: type (Outer/Inner/Link),
  Ø, c/c, legs, f_ywk. Oppsummeringslinja viser Σ A_sw/s.
- **Figur**: alle rader tegnes. Ytre som i dag; indre bøyler som lukkede rektangler
  mellom sine to bein (parvis), bindere som enkeltstreker med krok. Ulike jerngrupper
  merkes hver for seg («5Ø16 + 4Ø12»), uten at etikettene kolliderer.
- **Resultat og rapport**: skjærtabellen får én linje per bøylerad med bidrag til
  `V_Rd,s`, og `s_t`-kontrollen. Armeringstabellen viser `d` per gruppe.
- Språk i UI: engelsk, som resten av modulen. Kodekommentarer: norsk, som resten.

## 6. Lagring og delt lenke

Gamle filer/lenker uten de nye feltene lastes uendret. Nye felt normaliseres gjennom
`createLayer`/`createStirrup`. `meta.js` versjon bumpes. Rundtur-test: lagre → laste →
identisk payload.

## 7. Beregningseksempler (leveres som innlastbare filer + håndregning)

Legges i `concrete_section_calculator/examples/` som JSON som kan lastes med «Load JSON»,
og en uavhengig håndregning i `docs/` (Python-skript uten `structuralcodes`, som
`docs/prestress-hand-calc.py`) som testene sammenlikner motoren mot.

Felles: C30/37 (α_cc = 1,0), B500NC med fastning (`elasticplastic`), overdekning 35 mm,
eksponeringsklasse XC3. Hvert eksempel har én ULS-kombinasjon (N = 0) med M_Ed og V_Ed på
75–80 % utnyttelse og én kvasi-permanent SLS-kombinasjon. Alle fire er gyldige snitt:
ingen valideringsfeil eller -advarsler, og alle motorkontroller oppfylt.

1. **Bred bjelke 1000 × 350**, C30/37, B500: UK Ø16 c200 (5 stk) + Ø12 c200 (4 stk) i
   samme rad, OK 5Ø12; ytre bøyle Ø10 c200 + 2 indre bøyler Ø10 c200 (6 bein).
   ULS M_Ed = −140 kNm, V_Ed = 210 kN; QP M = −90 kNm.
2. **Bjelke 400 × 600**: UK 3Ø25 + 2Ø16 samme rad, andre rad 2Ø20; ytre Ø10 c150 + binder
   Ø8 c300 (1 bein). ULS M_Ed = −380 kNm, V_Ed = 200 kN; QP M = −150 kNm.
3. **Blandet f_ywk og ulik c/c**: som 2, men ytre Ø12 c150 (500) + indre Ø8 c250 (400).
   ULS M_Ed = −380 kNm, V_Ed = 300 kN; QP M = −190 kNm.
4. **Referanse**: eksempel 1 med bare Ø16-gruppa og én bøylerad, Ø12 c200 (2 bein) —
   gammel payloadform, skal gi nøyaktig samme tall som dagens versjon gir.
   ULS M_Ed = −100 kNm, V_Ed = 100 kN; QP M = −65 kNm.

Eksempel 1 og 4 var først 1000 × 300. Da er d ≈ 248 og s_l,max = 0,75·d ≈ 186 mm < 200
(EC2 9.2.2(6)), og appen nekter å regne; derfor h = 350 (s_l,max ≈ 223). Eksempel 4 har
Ø12 og ikke Ø10 fordi to bein Ø10 c200 over b = 1000 gir A_sw/s = 0,785 < 0,876
(ρ_w,min, 9.2.2(5)). NB: eksempel 4 har s_t = 918 mm mellom de to beina, over
s_t,max = 221 mm (9.2.2(8)); verken validering eller motor kontrollerer s_t for én rad
med to bein (oppførselen fra før v6), så det vises ikke som brudd.

Appens payload for hvert eksempel lagres i `tests/fixtures/payload-v6-*.json`
(`tests/gen-v6-example-payloads.mjs`) og kjøres gjennom CPython-motoren mot
håndregningen i `tests/python/test_v6_examples_end_to_end.py`.

## 8. Akseptkriterier

- Alle eksisterende JS-, Python- og wasm-tester grønne, uten endring i eksisterende
  fixturer.
- Nye tester: plassering/fletting, auto-dc for rader, fri avstand på tvers, payload
  bit-identitet for gamle tilstander, V_Rd,s-sum mot håndregning, s_t fra bein, SLS-`s`
  for delt rad, rundtur lagring, **figur mot motor** (jernkoordinatene og bøylebeina i
  SVG-en er de samme tallene som payloaden bærer).
- Eksemplene i §7 laster, regner og stemmer med håndregningen innen 0,5 %.
