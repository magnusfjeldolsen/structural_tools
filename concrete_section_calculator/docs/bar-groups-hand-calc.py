"""bar-groups-hand-calc.py -- uavhengig haandregning for sak #102 (jerngrupper i samme
rad og flere boeylerader, v6-spec §7).

KJOERES MED REN CPython, UTEN aa importere motoren, numpy eller structuralcodes:

    python concrete_section_calculator/docs/bar-groups-hand-calc.py

Tallene er fasiten `tests/python/test_bar_groups.py` og
`tests/python/test_v6_examples_end_to_end.py` (appens egen payload) sammenlikner
motoren mot (krav: innen 0,5 %). Skriptet regner jernkoordinatene SELV fra plasseringsreglene i v6-spec
§1.1 (cover + boeyle + O/2, c/c sentrert, auto-fletting), mens testen skriver de samme
koordinatene inn som tall -- testen kontrollerer at de to er like, saa en feil i den
ene ikke stille blir fasit for den andre.

HVA SOM ER UAVHENGIG, OG HVA SOM ER EN AVSKRIFT
- UAVHENGIG (egen modell, egen kode, ingen felles linjer med motoren):
  * boeyning: M_Rd fra likevekt med parabel-rektangel og bilineaert staal, integrert
    her (A3) -- motoren bruker structuralcodes' fiberintegrasjon;
  * plassering: jernenes (y, z) og dc fra spec-reglene (cover + boeyle + O/2, c/c,
    fletting), regnet her og ikke lest fra rebar.js;
  * V_Rd,c, V_Rd,max, V_Rd,s per rad fra EC2-formlene skrevet ut (A4/A5) -- motoren
    kaller structuralcodes.
- AVSKRIFT AV REGELSETTET (samme regel skrevet en gang til, ikke en uavhengig
  kontroll av om regelen er riktig): hvilke rader som TELLES (s_l,max, A5), s_t-regelen
  (A7), rho_w,min kraftekvivalent (A6), asw_s_equiv og beta3-kontrollen (A8). Her
  beviser sammenlikningen bare at motoren gjoer det regelsettet sier; at regelsettet er
  riktig lesning av EC2 er en faglig vurdering (se README, «Several stirrup rows»).
- Beinposisjonene (leg_y) er skrevet inn som tall etter plasseringsreglene i spec §1.2
  (symmetrisk tildeling, snapping til naermeste ledige jern i laveste rad).

=====================================================================================
ANTAGELSER
=====================================================================================
A1  C30/37: f_ck = 30, gamma_c = 1,5, alpha_cc = 1,0 -> f_cd = 20 MPa (samme som
    referansefixturene). B500NC: f_yk = 500, E_s = 200 000, f_tk = 540,
    eps_uk = 7,5 %, gamma_s = 1,15, eps_ud = 0,9 eps_uk.
A2  Overdekning 35 mm (modulens standard) loddrett og sideveis.
A3  BOEYNING (M_Rd), N = 0, feltmoment: PARABEL-REKTANGEL (EC2 3.1.7(1), n = 2,
    eps_c2 = 2,0 promille, eps_cu2 = 3,5 promille) -- SAMME arbeidsdiagram som motoren
    bruker (`law: parabolarectangle`), slik at det sammenliknes likt med likt. Staal:
    bilineaert med fastning, f_yd -> f_td = f_tk/gamma_s ved eps_ud (EC2 fig. 3.8 kurve
    A, slik `structuralcodes` sin `elasticplastic` gjoer det). Bruddtoeyningsplan: den
    av eps_c = eps_cu2 i overkant og eps_s = eps_ud i dypeste jern som naas foerst.
    Betongarealet under trykkjern trekkes IKKE fra (motorens standard).
    Momentet regnes om halv hoeyde (tverrsnittets tyngdepunkt).
A4  SKJAER, N_Ed = 0 (sigma_cp = 0, alpha_cw = 1), theta = 45 grader, alpha = 90 grader,
    z = 0,9 d. EC2 anbefalte verdier: C_Rd,c = 0,18/gamma_c, k1 = 0,15,
    v_min = 0,035 k^1,5 f_ck^0,5, nu = 0,6(1 - f_ck/250) (6.6N). Ingen NA-verdier.
    A_sl = alle lag i strekkhalvdelen, d = arealvektet dybde av dem (motorens regel).
A5  V_Rd,s = Sum_i (A_sw,i/s_i) z f_ywd,i cot(theta), bare rader med s_i <= s_l,max
    (9.2.2(6)) -- med mindre INGEN rad oppfyller kravet; da telles alle og
    kontrollen feiler (som for en rad i dag).
A6  rho_w,min kraftekvivalent: Sum (A_sw,i/s_i) f_ywk,i >= 0,08 sqrt(f_ck) b_w.
A7  s_t,max = min(0,75 d, 600) mot stoerste gap mellom nabobein i den TETTESTE serien:
    tellende rader med minst c/c (lik c/c slaas sammen). Rader med stoerre c/c staar
    ikke i hver serie. Spennet maales ALLTID mellom stegets sider = den ytre radens
    ytterste bein, ogsaa naar den ytre raden ikke selv er i den tetteste serien.
A8  EC2 9.2.2(4): lukkede rader (outer/inner) skal baere minst beta3 = 0,5 (anbefalt
    verdi) av den noedvendige skjaerarmeringen: Sum_lukket V_Rd,s,i >= 0,5 V_Ed naar
    V_Ed > V_Rd,c og det finnes tellende bindere (ellers oppfylt).
    asw_s_equiv = Sum (A_sw,i/s_i) f_ywk,i / f_ywk,min -- sammenliknbar med asw_s_min.

Enheter: N, mm, MPa. Fortegn: M_Rd som stoerrelse (motoren gir feltmoment negativt).
"""

import math

# ------------------------------------------------------------------------------- #
# Materialer (A1)
# ------------------------------------------------------------------------------- #
FCK, GAMMA_C, ALPHA_CC = 30.0, 1.5, 1.0
FCD = ALPHA_CC * FCK / GAMMA_C
EPS_C2, EPS_CU2 = 0.002, 0.0035
FYK, ES, FTK, EPSUK, GAMMA_S = 500.0, 200000.0, 540.0, 0.075, 1.15
FYD = FYK / GAMMA_S
FTD = FTK / GAMMA_S
EPS_YD = FYD / ES
EPS_UD = 0.9 * EPSUK
E_H = (FTD - FYD) / (EPS_UD - EPS_YD)
COVER = 35.0


def area(dia):
    return math.pi * dia * dia / 4.0


# ------------------------------------------------------------------------------- #
# Plassering (v6-spec §1.1), regnet her uavhengig av rebar.js
# ------------------------------------------------------------------------------- #
def cc_positions(n, s, offset=0.0):
    """Gruppe med c/c satt: y_k = offset + (k - (n-1)/2) s."""
    return [offset + (k - (n - 1) / 2.0) * s for k in range(n)]


def auto_positions(n, y_max):
    """Én gruppe, auto: jevnt mellom +-y_max."""
    if n == 1:
        return [0.0]
    return [-y_max + i * 2 * y_max / (n - 1) for i in range(n)]


def example_geometry():
    """Jern [(y, z, dia, lag)] og boeylerader for de fire eksemplene."""
    ex = {}

    # --- Eksempel 1: 1000 x 350, UK O16 c200 (5) + O12 c200 (4) i SAMME rad, OK 5O12,
    #     ytre O10 c200 + 2 indre O10 c200 (6 bein). Boeyle-O i dc: 10 (stoerste lukkede).
    #     h = 350 og ikke 300 (som spec-en foerst sa): med h = 300 er d = 247,6 og
    #     s_l,max = 0,75 d = 185,7 < 200, saa ALLE boeyleradene bryter 9.2.2(6) og appen
    #     nekter aa regne. Med h = 350 er s_l,max ca. 223 mm.
    b, h, st = 1000.0, 350.0, 10.0
    z16 = -h / 2 + COVER + st + 16 / 2          # dc = 53
    z12b = -h / 2 + COVER + st + 12 / 2         # dc = 51: annen d enn O16 i samme rad
    z12t = h / 2 - (COVER + st + 12 / 2)
    bars = ([(y, z16, 16.0, 'L1') for y in cc_positions(5, 200.0)]
            + [(y, z12b, 12.0, 'L2') for y in cc_positions(4, 200.0)]
            + [(y, z12t, 12.0, 'L3') for y in auto_positions(5, b / 2 - COVER - st - 6)])
    outer = b / 2 - COVER - st / 2              # 460
    # Seks bein jevnt mellom +-460: -460, -276, -92, 92, 276, 460. De indre fire snappes
    # til naermeste UK-jern: -276 -> -300, -92 -> -100 (osv.).
    rows = [
        {'id': 'S1', 'kind': 'outer', 'dia': 10.0, 's': 200.0, 'legs': 2, 'fywk': 500.0,
         'leg_y': [-outer, outer]},
        {'id': 'S2', 'kind': 'inner', 'dia': 10.0, 's': 200.0, 'legs': 2, 'fywk': 500.0,
         'leg_y': [-300.0, -100.0]},
        {'id': 'S3', 'kind': 'inner', 'dia': 10.0, 's': 200.0, 'legs': 2, 'fywk': 500.0,
         'leg_y': [100.0, 300.0]},
    ]
    # Lastene er valgt til 60-90 % utnyttelse (M_Rd ca. 183 kNm, V_Rd ca. 274 kN), saa
    # eksemplet viser meningsfulle tall; de inngaar ikke i kapasitetene under.
    ex['ex1'] = {'b': b, 'h': h, 'bars': bars, 'rows': rows,
                 'M_Ed': -140e6, 'V_Ed': 210e3}

    # --- Eksempel 4: referanse -- eksempel 1 med bare O16-gruppa og EN ytre boeyle,
    #     O12 c200 (to bein). O12 og ikke O10: 2 bein O10 c200 over b = 1000 gir
    #     A_sw/s = 0,785 < 0,08 sqrt(30)/500 * 1000 = 0,876 (9.2.2(5)); O12 gir 1,131.
    #     Boeyle-O 12 flytter alle jern 2 mm inn (dc 55 for O16, 53 for O12 i OK).
    #     NB: to bein i +-459 gir s_t = 918 > s_t,max = 221 (9.2.2(8)). Skriptet sier
    #     det (s_t ... False). validate() ADVARER om det (siden gjennomgangsrunden, ogsaa
    #     med to bein); motoren kontrollerer ikke s_t for EN rad i gammel form (uten
    #     leg_y), slik eksemplet er referanse for.
    st4 = 12.0
    z16_4 = -h / 2 + COVER + st4 + 16 / 2
    z12t_4 = h / 2 - (COVER + st4 + 12 / 2)
    bars4 = ([(y, z16_4, 16.0, 'L1') for y in cc_positions(5, 200.0)]
             + [(y, z12t_4, 12.0, 'L3') for y in auto_positions(5, b / 2 - COVER - st4 - 6)])
    outer4 = b / 2 - COVER - st4 / 2            # 459
    rows4 = [{'id': 'S1', 'kind': 'outer', 'dia': 12.0, 's': 200.0, 'legs': 2,
              'fywk': 500.0, 'leg_y': [-outer4, outer4]}]
    # M_Rd ca. 131 kNm, V_Rd = V_Rd,s ca. 131 kN.
    ex['ex4'] = {'b': b, 'h': h, 'bars': bars4, 'rows': rows4,
                 'M_Ed': -100e6, 'V_Ed': 100e3}

    # --- Eksempel 2: 400 x 600, UK 3O25 + 2O16 samme rad (auto, 25-16-25-16-25), andre
    #     rad 2O20; ytre O10 c150 + binder O8 c300 (1 bein). Binderen teller ikke i dc.
    b, h, st = 400.0, 600.0, 10.0
    ex['ex2'] = _ex23(b, h, st,
                      [{'id': 'S1', 'kind': 'outer', 'dia': 10.0, 's': 150.0, 'legs': 2,
                        'fywk': 500.0},
                       {'id': 'S2', 'kind': 'link', 'dia': 8.0, 's': 300.0, 'legs': 1,
                        'fywk': 500.0}],
                      link_legs=[0.0], m_ed=-380e6, v_ed=200e3)

    # --- Eksempel 3: geometri som eksempel 2 (spec-en gir ingen), ytre O12 c150 (500)
    #     + indre O8 c250 (400). Boeyle-O i dc og sideveis: 12.
    st = 12.0
    ex['ex3'] = _ex23(b, h, st,
                      [{'id': 'S1', 'kind': 'outer', 'dia': 12.0, 's': 150.0, 'legs': 2,
                        'fywk': 500.0},
                       {'id': 'S2', 'kind': 'inner', 'dia': 8.0, 's': 250.0, 'legs': 2,
                        'fywk': 400.0}],
                      link_legs=None, m_ed=-380e6, v_ed=300e3)
    return ex


def _ex23(b, h, st, rows, link_legs, m_ed, v_ed):
    edge = COVER + st                           # radens ytterkant fra UK
    z25 = -h / 2 + edge + 12.5
    z16 = -h / 2 + edge + 8.0
    # Andre rad: forrige rads innerkant (stoerste O = 25) + fri avstand
    # max(k1 O_max, d_g + k2, 20) = max(25, 21, 20) = 25 (EC2 8.2(2), O_max av 25/20).
    z20 = -h / 2 + edge + 25.0 + 25.0 + 10.0
    # Auto-fletting: ytterjernene (O25, hjoernene til stoerst O) an mot boeylen med sin
    # egen O, de fem jevnt mellom: 25-16-25-16-25.
    y_out = b / 2 - COVER - st - 12.5
    ys = [-y_out + i * 2 * y_out / 4 for i in range(5)]
    bars = ([(ys[i], z25, 25.0, 'L1') for i in (0, 2, 4)]
            + [(ys[i], z16, 16.0, 'L2') for i in (1, 3)]
            + [(y, z20, 20.0, 'L3') for y in auto_positions(2, b / 2 - COVER - st - 10)])
    outer = b / 2 - COVER - rows[0]['dia'] / 2
    rows = [dict(r) for r in rows]
    rows[0]['leg_y'] = [-outer, outer]
    if link_legs is not None:
        # Binderen (ett bein) tar midtplassen, y = 0, og omfar O25 der.
        rows[1]['leg_y'] = list(link_legs)
    else:
        # Én indre boeyle: speilparet +-53 (symmetrisk tildeling), snappet til O16 i
        # +-70,25.
        rows[1]['leg_y'] = [ys[1], ys[3]]
    # Lastene: 60-90 % utnyttelse (M_Rd ca. 505 kNm; V_Rd ca. 253 kN i eks. 2, 379 kN i
    # eks. 3). Informasjon, ikke input til kapasitetene.
    return {'b': b, 'h': h, 'bars': bars, 'rows': rows, 'M_Ed': m_ed, 'V_Ed': v_ed}


# ------------------------------------------------------------------------------- #
# Boeyning (A3)
# ------------------------------------------------------------------------------- #
def sigma_c(eps):
    """Parabel-rektangel, trykk positiv."""
    if eps <= 0.0:
        return 0.0
    if eps < EPS_C2:
        return FCD * (1.0 - (1.0 - eps / EPS_C2) ** 2)
    return FCD


def sigma_s(eps):
    """Bilineaert med fastning, strekk positiv."""
    a = abs(eps)
    s = ES * a if a <= EPS_YD else FYD + E_H * (min(a, EPS_UD) - EPS_YD)
    return math.copysign(s, eps)


def _simpson(f, a, b, n=64):
    """Simpson er eksakt for polynomer av grad <= 3; sigma er kvadratisk i y paa
    parabeldelen og konstant paa rektangeldelen, sigma*y er kubisk -- derfor eksakt."""
    if b <= a:
        return 0.0
    hh = (b - a) / n
    s = f(a) + f(b)
    for i in range(1, n):
        s += (4 if i % 2 else 2) * f(a + i * hh)
    return s * hh / 3.0


def m_rd(geo):
    """M_Rd [Nmm] for feltmoment, N = 0. Dybde y maales fra overkant."""
    b, h = geo['b'], geo['h']
    bars = [(h / 2 - z, area(dia)) for (_y, z, dia, _l) in geo['bars']]
    d_max = max(y for y, _a in bars)

    def state(x):
        kappa = min(EPS_CU2 / x, EPS_UD / (d_max - x))
        eps_top = kappa * x                       # trykk positiv
        y_c2 = x - EPS_C2 / kappa                 # dybde der eps = eps_c2
        cuts = [0.0] + ([y_c2] if 0.0 < y_c2 < x else []) + [x]

        def sig(y):
            return sigma_c(kappa * (x - y))
        c = sum(_simpson(lambda y: b * sig(y), a, e) for a, e in zip(cuts, cuts[1:]))
        mc = sum(_simpson(lambda y: b * sig(y) * (h / 2 - y), a, e)
                 for a, e in zip(cuts, cuts[1:]))
        t = 0.0
        mt = 0.0
        for y, a in bars:
            f = a * sigma_s(kappa * (y - x))      # strekk positiv
            t += f
            mt += f * (y - h / 2)
        return c - t, mc + mt, eps_top

    lo, hi = 1e-6, d_max - 1e-6
    for _ in range(200):
        mid = 0.5 * (lo + hi)
        n, _m, _e = state(mid)
        if n > 0:
            hi = mid
        else:
            lo = mid
    x = 0.5 * (lo + hi)
    _n, m, _e = state(x)
    return m, x


# ------------------------------------------------------------------------------- #
# Skjaer (A4-A7)
# ------------------------------------------------------------------------------- #
def shear(geo):
    b, h = geo['b'], geo['h']
    tension = [(h / 2 - z, area(dia)) for (_y, z, dia, _l) in geo['bars'] if z < 0]
    a_sl = sum(a for _d, a in tension)
    d = sum(dd * a for dd, a in tension) / a_sl
    bw = b
    z = 0.9 * d

    k = min(1.0 + math.sqrt(200.0 / d), 2.0)
    rho_l = min(a_sl / (bw * d), 0.02)
    v_rdc = max(0.18 / GAMMA_C * k * (100.0 * rho_l * FCK) ** (1.0 / 3.0),
                0.035 * k ** 1.5 * math.sqrt(FCK)) * bw * d

    nu = 0.6 * (1.0 - FCK / 250.0)
    cot = 1.0                                    # theta = 45
    v_rd_max = bw * z * nu * FCD / (cot + 1.0 / cot)

    sl_max = 0.75 * d
    st_max = min(0.75 * d, 600.0)
    rows = []
    for r in geo['rows']:
        asw_s = r['legs'] * area(r['dia']) / r['s']
        rows.append(dict(r, asw_s=asw_s, sl_ok=r['s'] <= sl_max))
    any_ok = any(r['sl_ok'] for r in rows)
    for r in rows:
        r['counted'] = r['sl_ok'] or not any_ok
        r['V_Rd_s'] = (r['asw_s'] * z * r['fywk'] / GAMMA_S * cot) if r['counted'] else 0.0
    v_rd_s = sum(r['V_Rd_s'] for r in rows)
    counted = [r for r in rows if r['counted']]
    asw_s = sum(r['asw_s'] for r in counted)
    fywk_min = min(r['fywk'] for r in counted)
    asw_s_fywk = sum(r['asw_s'] * r['fywk'] for r in counted)
    asw_s_fywk_min = 0.08 * math.sqrt(FCK) * bw

    # A7: tetteste serie + stegets sider (den ytre radens ytterste bein).
    s_min = min(r['s'] for r in counted)
    outer = next(r for r in rows if r['kind'] == 'outer')
    legs = sorted({min(outer['leg_y']), max(outer['leg_y'])}
                  | {y for r in counted if r['s'] == s_min for y in r['leg_y']})
    st_actual = max(b2 - b1 for b1, b2 in zip(legs, legs[1:]))
    # A8
    v_rd_s_closed = sum(r['V_Rd_s'] for r in rows if r['kind'] in ('outer', 'inner'))
    has_link = any(r['counted'] and r['kind'] == 'link' for r in rows)
    v_ed = geo['V_Ed']
    link_share_ok = (not has_link) or v_ed <= v_rdc or v_rd_s_closed >= 0.5 * v_ed

    return {
        'Asl': a_sl, 'd': d, 'z': z,
        'V_Rd_c': v_rdc, 'V_Rd_s': v_rd_s, 'V_Rd_max': v_rd_max,
        'V_Rd': min(v_rd_s, v_rd_max),
        'rows': {r['id']: {'asw_s': r['asw_s'], 'V_Rd_s': r['V_Rd_s'],
                           'counted': r['counted'], 'sl_ok': r['sl_ok']} for r in rows},
        'asw_s': asw_s,
        'asw_s_min': 0.08 * math.sqrt(FCK) / fywk_min * bw,
        'asw_s_fywk': asw_s_fywk, 'asw_s_fywk_min': asw_s_fywk_min,
        'asw_s_equiv': asw_s_fywk / fywk_min,
        'V_Rd_s_closed': v_rd_s_closed, 'link_share_ok': link_share_ok,
        'sl_max': sl_max, 'st_max': st_max, 'st_actual': st_actual,
        # Kontrollen gjelder de TELLENDE radene (en rad holdt utenfor V_Rd,s feiler
        # ikke detaljeringen til de som baerer); ingen tellende rad oppfyller -> False.
        'sl_ok_all': all(r['sl_ok'] for r in rows if r['counted']),
        'st_ok': st_actual <= st_max,
        'asw_min_ok': asw_s_fywk >= asw_s_fywk_min,
    }


def results():
    out = {}
    for name, geo in example_geometry().items():
        m, x = m_rd(geo)
        out[name] = {'M_Rd': m, 'x': x, **shear(geo)}
    return out


def main():
    res = results()
    for name in ('ex1', 'ex2', 'ex3', 'ex4'):
        r = res[name]
        geo = example_geometry()[name]
        print(f'=== {name} ===  (M_Ed = {geo["M_Ed"] / 1e6:.0f} kNm, V_Ed = {geo["V_Ed"] / 1e3:.0f} kN)')
        print(f'  M_Rd     = {r["M_Rd"] / 1e6:10.2f} kNm   (x = {r["x"]:.2f} mm, '
              f'utnyttelse {abs(geo["M_Ed"]) / r["M_Rd"]:.0%})')
        print(f'  d        = {r["d"]:10.2f} mm     A_sl = {r["Asl"]:.1f} mm2')
        print(f'  V_Rd,c   = {r["V_Rd_c"] / 1e3:10.2f} kN')
        for rid, row in r['rows'].items():
            print(f'  V_Rd,s {rid} = {row["V_Rd_s"] / 1e3:8.2f} kN  '
                  f'(A_sw/s = {row["asw_s"]:.4f}, s_l ok: {row["sl_ok"]}, '
                  f'telles: {row["counted"]})')
        print(f'  V_Rd,s   = {r["V_Rd_s"] / 1e3:10.2f} kN   V_Rd,max = '
              f'{r["V_Rd_max"] / 1e3:.2f} kN   utnyttelse V_Ed/V_Rd = '
              f'{geo["V_Ed"] / r["V_Rd"]:.0%}')
        print(f'  rho_w,min: Sum A_sw/s f_ywk = {r["asw_s_fywk"]:.1f} N/mm  >=  '
              f'{r["asw_s_fywk_min"]:.1f} N/mm : {r["asw_min_ok"]}')
        print(f'  s_l,max  = {r["sl_max"]:10.2f} mm  alle rader ok: {r["sl_ok_all"]}')
        print(f'  s_t      = {r["st_actual"]:10.2f} mm  s_t,max = {r["st_max"]:.2f}: '
              f'{r["st_ok"]}')
        print(f'  A_sw/s ekv. (laveste f_ywk) = {r["asw_s_equiv"]:.4f}  >=  asw_s_min = '
              f'{r["asw_s_min"]:.4f}')
        print(f'  9.2.2(4): lukket V_Rd,s = {r["V_Rd_s_closed"] / 1e3:.2f} kN  '
              f'(0,5 V_Ed = {0.5 * geo["V_Ed"] / 1e3:.2f} kN): {r["link_share_ok"]}')


if __name__ == '__main__':
    main()
