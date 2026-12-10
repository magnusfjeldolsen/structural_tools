"""engine.py — ULS-motoren. Eneste stedet i modulen som snakker med `structuralcodes`.

HVORFOR DENNE FILA IKKE VET AT DEN KJØRER I EN NETTLESER
Det finnes ingen `import js` og ingen `import pyodide` her, ikke engang for framdrift.
`run(payload, progress=None)` tar en helt vanlig callable. Det er det som gjør at
`tests/python/test_engine.py` kan kjøre nøyaktig den samme koden under skrivebords-CPython
som nettleseren kjører, mot nøyaktig den samme payload-fila som `payload.js` produserer.
Uten det kravet ville «samme M_Rd i CPython som i nettleseren» vært en påstand ingen kunne
etterprøve, og alle senere avvik ville dukket opp som en brukerrapport i stedet for som en
rød test.

HVORFOR ALT GÅR GJENNOM ÉN JSON-KONTRAKT
`run()` tar en dict og gir en dict, og begge er ren JSON (planens §5). Motoren returnerer
aldri et `structuralcodes`-objekt, aldri en `numpy.float64` og aldri en `ndarray` — de tre
tingene `json.dumps` enten nekter å serialisere eller serialiserer til noe `JSON.parse`
kaster på. `_num()` og `_arr()` under er den ene porten alt tall passerer gjennom, og
`json.dumps(..., allow_nan=False)` til slutt er sikringen som gjør at en glipp blir en feil
her i stedet for en tom graf i UI-et.

FORTEGNSREGELEN — v4: vi overtar `structuralcodes` sitt eget fortegn
`structuralcodes` bruker `n > 0` = strekk og `theta = 0` = trykksone øverst. En vanlig
bjelke med underkantarmering får derfor NEGATIVT `m_y` for feltmoment. Fram til runde 4
ble det fortegnet snudd om til en størrelse i JSON-grensa, med det rå fortegnet gjemt i
`meta.moment_sign`. Det er det IKKE lenger (plan v4 §1): `bending.M_Rd`, hele
M–κ-kurven (`moment_curvature.moment`/`.kappa`), `nm_domain.m` og
`combinations[i].M_Ed`/`M_Rd` krysser JSON-grensa RÅ, i pakkens eget fortegn.
`meta.moment_sign` og `meta.domain_theta` er fjernet — ingen produksjonskode leste dem
lenger, og et fortegn som bare ligger i `meta` uten at noen leser det er en felle, ikke
en funksjon. UI-en har i stedet fått opplysningsplikt (planens §1.7): «sagging negative»
og en levende tolkningslinje under momentfeltet.

`utilisation` er det ene, bevisste unntaket: den er ALLTID en STØRRELSE,
`|M_Ed|/|M_Rd|`, fordi utnyttelse ikke har noe fortegn å vise fram — to snitt med samme
utnyttelse skal se like «fulle» ut uansett om det er felt- eller støttemoment.

Ett unntak til, og det er bevisst: `mc_chi` (inndata til moment–krumning) og
`moment_curvature.chi_plan` (rutenettet) er FORTSATT STØRRELSER. Pakka vil ha
krumningen i sitt eget roterte system, der den alltid er negativ uansett `theta` —
`theta` er allerede bakt inn i rotasjonen. `chi_input = [-abs(v)]` i `_moment_curvature`
under SKAL stå (plan §1.4); fjernes det, brekker JS-drevet moment–krumning for
støttemoment.

HVORFOR EN FORBEREDT SEKSJON LIGGER SOM MODULGLOBAL
Moment–krumning drives ett krumningspunkt om gangen fra JS (planens §3.7), for å få
determinat framdrift og ekte avbrytbarhet. Da må den forberedte `BeamSection`-en overleve
mellom kall — å bygge den på nytt per punkt ville kostet mer enn selve integrasjonen, og
`n_min`/`n_max` er lazy-cachet på kalkulatoren og ville blitt regnet 20 ganger.

ADVARSLER ER UNNTAK I structuralcodes
`structuralcodes/__init__.py` avslutter med `filterwarnings(action='error', ...)`, så
manglende konvergens kommer som et unntak og ikke som en advarsel. Vi nedgraderer den én
gang ved import og fanger hver analyse i `catch_warnings(record=True)`. Pakketeksten er
engelsk og hører hjemme i `detail`, aldri i et norsk UI.
"""

from __future__ import annotations

import json
import math
import platform
import sys
import time
import traceback
import warnings

# DE SMAA SVARENE HELE MOTOREN STILLER ligger i `csc_common`. Aatte funksjoner
# som kalles fra BAADE bruddgrensen og bruksgrensen; kriteriet for aa staa der er
# nettopp det. Se filhodet der for hvorfor det ikke er en sekkepost.
# BRUKSGRENSEN er sin egen modul. EN port inn: `_compute_sls`. Se filhodet der
# for maalingen som viste at det var den rette soemmen.
from csc_sls import _compute_sls  # noqa: E402

from csc_polygon import PolygonError, is_polygon, validated_polygon  # noqa: E402

# FORSPENNING (sak #84). Spennlagets materiale, det lineaer-elastiske polygonsnittet og
# stegene t0 / t_inf / belastet. Alt her er ADDITIVT: uten et lag med `prestress` blir
# ingenting fra modulen kalt, og svaret er tegn for tegn det samme som foer.
from csc_prestress import (  # noqa: E402
    PrestressError,
    Stages,
    equivalent_diameter,
    is_prestressed,
    prestress_material,
)

from csc_common import (  # noqa: E402  -- maa komme etter sys.path i worker-en
    _depth,
    _is_hogging,
    _layer_z,
    _num,
    _tension_layers,
    _three_valued_and,
    _warning,
    _weighted_depth,
)

import numpy as np
from shapely import Point, Polygon
from structuralcodes.codes import ec2_2004
from structuralcodes.core.errors import StructuralCodesWarning
from structuralcodes.geometry import CompoundGeometry, PointGeometry, SurfaceGeometry
from structuralcodes.materials.concrete import ConcreteEC2_2004
from structuralcodes.materials.reinforcement import ReinforcementEC2_2004
from structuralcodes.sections import BeamSection

import structuralcodes

ENGINE_VERSION = '1.0.0'
SCHEMA = 1

# Nedgraderingen må stå på modulnivå og kjøre ved import: `catch_warnings` alene hjelper
# ikke, siden filteret pakka satte er 'error' og et 'always' inne i blokka må legges over.
warnings.filterwarnings('always', category=StructuralCodesWarning)

# Tøyningsgrensene er LOVAVHENGIGE. Resultatet bærer både verdien og navnet, ellers trykker
# rapporten «eps_cu2» over et tall som i virkeligheten er eps_cu3.
_STRAIN_LIMITS = {
    'parabolarectangle': ('eps_c2', 'eps_cu2'),
    'bilinearcompression': ('eps_c3', 'eps_cu3'),
    'sargin': ('eps_c1', 'eps_cu1'),
    'popovics': ('eps_c1', 'eps_cu1'),
}

# Modulglobal forberedt seksjon, se hodekommentaren. Nøkkelen er geometrien + de valgene
# som faktisk endrer den; `theta` står bevisst UTENFOR, fordi BeamSection roterer selv.
_PREPARED = {'key': None, 'bundle': None}


def _arr(a):
    """`.tolist()` gjør ndarray til liste; `_num` gjør numpy.float64 til float."""
    return [_num(x) for x in np.asarray(a).tolist()]


def _abs_arr(a):
    """Størrelser, ikke fortegn — se FORTEGNSREGELEN i hodekommentaren."""
    return [None if x is None else abs(x) for x in _arr(a)]


def _int_arr(a):
    return [int(x) for x in np.asarray(a).tolist()]


def _drain(recorded, warnings_out):
    """Gjør fangede `StructuralCodesWarning` om til kontraktens advarselsobjekter.

    Teksten pakka gir er engelsk og full av interne klassenavn. Den går i `detail` for den
    som vil grave; `message` er norsk og handlingsbar.
    """
    for w in recorded:
        if not issubclass(w.category, StructuralCodesWarning):
            continue
        warnings_out.append(_warning(
            'no_convergence',
            'The calculation did not fully converge. The result must be judged with '
            'care — check that the reinforcement and cross-section are reasonable.',
            w.message,
        ))


class _Capture:
    """`with _Capture() as cap:` — fanger advarsler uten å la dem bli unntak."""

    def __enter__(self):
        self._ctx = warnings.catch_warnings(record=True)
        self.records = self._ctx.__enter__()
        warnings.simplefilter('always', StructuralCodesWarning)
        return self

    def __exit__(self, *exc):
        self._ctx.__exit__(*exc)
        return False


def _strip_polygon(strip):
    w = float(strip['width'])
    hh = float(strip['height'])
    z = float(strip['z'])
    return Polygon([
        (-w / 2, z - hh / 2), (w / 2, z - hh / 2),
        (w / 2, z + hh / 2), (-w / 2, z + hh / 2),
    ])


def _build(payload):
    """Bygger materialer, geometri og seksjon. Ingen beregning skjer her."""
    sec = payload['section']
    c = sec['concrete']
    s = sec['steel']
    opts = payload.get('options', {})

    conc = ConcreteEC2_2004(
        fck=float(c['fck']),
        gamma_c=float(c['gamma_c']),
        alpha_cc=float(c['alpha_cc']),
        constitutive_law=c['law'],
    )
    steel = ReinforcementEC2_2004(
        fyk=float(s['fyk']),
        Es=float(s['Es']),
        ftk=float(s['ftk']),
        epsuk=float(s['epsuk']),
        gamma_s=float(s['gamma_s']),
        gamma_eps=float(s['gamma_eps']),
        constitutive_law=s['law'],
    )

    # FRITT TVERRSNITT (sak #83). `geom` er `None` for rektangelet, og hele rektangelveien
    # under er da tegn for tegn den samme som foer -- fixturene er beviset.
    #
    # For polygonet er `b`/`h` det OMSKREVNE rektangelet, avledet av polygonet selv og ALDRI
    # lest fra `sec['b']`/`sec['h']`: to kilder til hoeyden er nettopp feilformen veikartet
    # advarer mot. Motoren regner i payloadens system (omskrevet rektangel sentrert i
    # origo, se `csc_polygon`), men `structuralcodes` faar geometrien FLYTTET slik at
    # betongens tyngdepunkt ligger i origo -- pakka regner momentene om origo, og
    # aksialkraften skal virke i tyngdepunktet, slik den gjoer i rammeanalysen `M_Ed` kom
    # fra. For rektangelet er de to punktene det samme, og ingenting flyttes.
    geom = None
    if is_polygon(sec):
        conc_poly, props = validated_polygon(sec)
        b = props['b']
        h = props['h']
        geom = props
    else:
        b = float(sec['b'])
        h = float(sec['h'])
        conc_poly = Polygon([
            (-b / 2, -h / 2), (b / 2, -h / 2), (b / 2, h / 2), (-b / 2, h / 2),
        ])

    subtract = bool(opts.get('subtract_bar_area', False))
    if subtract:
        # Begge integratorene legger stålarealet på som et EKSTRA ledd uten å punsjere
        # hull i betongpolygonet. Med `subtract_bar_area` punsjerer vi hullene selv — både
        # for punktjern og for den utsmurte stripa, ellers er innstillingen halv.
        for layer in sec['rebar']:
            if layer['kind'] == 'bars':
                for bar in layer['bars']:
                    hole = Point(float(bar['y']), float(bar['z'])).buffer(
                        float(bar['dia']) / 2.0, quad_segs=32
                    )
                    conc_poly = conc_poly.difference(hole)
            else:
                conc_poly = conc_poly.difference(_strip_polygon(layer['strip']))

    # FORSPENNING (sak #84): stegene regnes FOER seksjonen bygges, fordi tauets
    # initialtoeyning i bruddgrensen er eps_p* etter tap -- et svar fra stegene.
    stages, layer_materials = _prestress_bundle(payload, sec, conc_poly, geom)

    parts = [SurfaceGeometry(conc_poly, conc)]
    for layer in sec['rebar']:
        if layer['kind'] == 'bars':
            mat = layer_materials.get(layer['id'], steel)
            for bar in layer['bars']:
                parts.append(PointGeometry(
                    (float(bar['y']), float(bar['z'])),
                    # Spenntau: AREALLIK diameter (93 mm2 for 12,5 mm tau), se
                    # `csc_prestress.equivalent_diameter`. Slakkarmering: uendret.
                    (float(bar['dia']) if mat is steel
                     else equivalent_diameter(layer_materials['_area'][layer['id']])),
                    mat,
                    group_label=layer['id'],
                ))
        else:
            parts.append(SurfaceGeometry(
                _strip_polygon(layer['strip']), steel, group_label=layer['id']
            ))

    # Integratornavnet valideres her og ikke i `BeamSection`: et ukjent navn faller STILLE
    # tilbake til marin i pakkens fabrikk, så en skrivefeil ville gitt et resultat som ser
    # riktig ut men svarer på et annet spørsmål.
    integrator = opts.get('integrator', 'marin')
    if integrator != 'marin':
        raise ValueError(
            f"integrator='{integrator}' is not supported; only 'marin' is available "
            'because the fiber integrator requires the triangle package.'
        )

    compound = CompoundGeometry(parts)
    if geom is not None:
        compound = compound.translate(dx=-geom['y_c'], dy=-geom['z_c'])
    section = BeamSection(compound, integrator='marin')
    bundle = {'section': section, 'conc': conc, 'steel': steel, 'b': b, 'h': h, 'geom': geom}
    if layer_materials:
        bundle['layer_materials'] = {k: v for k, v in layer_materials.items() if k != '_area'}
        bundle['prestress'] = stages
    return bundle


def _prestress_bundle(payload, sec, conc_poly, geom):
    """`(stages, layer_materials)` for spennlagene; `(None, {})` uten spennlag.

    `layer_materials[id]` er et eget `ReinforcementEC2_2004` per spennlag med
    f_p0,1k -> fyk, f_pk -> ftk, E_p, eps_uk og INITIALTOEYNING. Initialtoeyningen er
    eps_p* etter tap (P_m,inf, gamma_P = 1) naar `payload.prestress` finnes; ellers
    eps_p0 = sigma_p0/E_p, og `_run_inner` sier fra med en advarsel.
    """
    tendons = [layer for layer in sec['rebar'] if is_prestressed(layer)]
    if not tendons:
        return None, {}
    for layer in tendons:
        if layer['kind'] != 'bars':
            raise PrestressError(f'Layer {layer["id"]}: a prestressed layer must be given as '
                                 'individual tendons, not as a smeared strip.')
    stages = None
    cfg = payload.get('prestress')
    if cfg is not None:
        z_ref = geom['z_c'] if geom is not None else 0.0
        stages = Stages(conc_poly, z_ref, sec['rebar'], float(sec['steel']['Es']),
                        float(sec['concrete']['fck']), cfg)
    out = {'_area': {}}
    for layer in tendons:
        m = prestress_material(layer)
        eps0 = stages.eps_p_star[layer['id']] if stages is not None else m['eps_p0']
        out[layer['id']] = ReinforcementEC2_2004(
            fyk=m['fp01k'], Es=m['Ep'], ftk=m['fpk'], epsuk=m['epsuk'],
            gamma_s=m['gamma_s'], gamma_eps=m['gamma_eps'], constitutive_law=m['law'],
            initial_strain=eps0,
        )
        out['_area'][layer['id']] = m['area_per_tendon']
    return stages, out


def _prepare(payload, progress=None):
    """Henter den forberedte seksjonen fra modulglobalen, eller bygger den på nytt."""
    opts = payload.get('options', {})
    key_obj = {
        'section': payload['section'],
        'subtract_bar_area': bool(opts.get('subtract_bar_area', False)),
        'integrator': opts.get('integrator', 'marin'),
    }
    if payload.get('prestress') is not None:
        # Stegdataene bestemmer tauets initialtoeyning i seksjonen (eps_p* etter tap).
        key_obj['prestress'] = payload['prestress']
    key = json.dumps(key_obj, sort_keys=True)
    if _PREPARED['key'] == key and _PREPARED['bundle'] is not None:
        return _PREPARED['bundle']

    if progress is not None:
        progress('section', 0, 1)
    bundle = _build(payload)
    _PREPARED['key'] = key
    _PREPARED['bundle'] = bundle
    if progress is not None:
        progress('section', 1, 1)
    return bundle


def reset_cache():
    """Brukes av tester som vil garantere en frisk seksjon. Ikke nødvendig i drift."""
    _PREPARED['key'] = None
    _PREPARED['bundle'] = None


def _effective_depth(rebar, tension, h, theta):
    """`d` etter EC2 9.2.1.1: trykkanten til tyngdepunktet i STREKKARMERINGEN.

    HVORFOR IKKE BARE ALLE LAG ARÉALVEKTET
    Det var første utgave av denne funksjonen, og det var feil på usikker side. Trekker man
    trykkarmeringen med i vektingen, synker `d`, og `A_s,min = 0.26·f_ctm/f_yk·b_t·d` blir
    for lav — i akkurat de snittene noen har lagt inn trykkarmering, altså de snittene der
    man minst har lyst til å bomme. Referansefixturene har ett lag og ville aldri avslørt
    det; derfor står det en egen tolagstest i `test_engine.py`.

    HVORFOR DET IKKE FINNES NOEN RESERVEGREN LENGER
    Fram til nå falt funksjonen tilbake på den geometriske strekksiden, og til slutt på ALLE
    lag, «slik at funksjonen alltid gir et tall å rapportere». Garantien VAR feilen. Den
    eneste kalleren har alltid et tøyningsplan, så reservegrenene kunne per konstruksjon
    bare slå til når planet sier «ingen lag i strekk» — altså bare når de motsier grunnlaget
    de skulle støtte seg på. Målt på referansebjelken som støttemoment med N = −500 kN ga
    reserven `d = 50 mm` og ρ = 6,28 % for et snitt som ikke har ett eneste jern på
    strekksiden, og rapporten trykte begge uten forbehold. Nå blir `d_eff`, `As_min`, `rho`
    og `x_over_d` `None`, `As_tension` blir 0, og A_s,min-kontrollen blir UBESVART i stedet
    for bestått med 42× margin på et oppdiktet grunnlag.

    Returnerer `(d_eff, As_tension, d_eff_all)`.
    """
    d_all, _as_all = _weighted_depth(rebar, h, theta)
    # `_weighted_depth([])` gir (None, 0.0) — nettopp «ingen dybde, ingen armering».
    d_eff, as_tension = _weighted_depth(tension, h, theta)
    return d_eff, as_tension, d_all


def _cracking_moment(b, h, fctm, n_ed):
    """`M_cr = W·(f_ctm − N_Ed/A_c)`, `W = b·h²/6` — riss-momentet for det urissede,
    rektangulære bruttotverrsnittet. Motoren bygger et rektangel og ingenting annet, så
    `W` er eksakt og ikke et anslag.

    HVORFOR `f_ctm` OG IKKE `f_ctm,fl` — BESLUTTET, IKKE GLEMT
    EC2 3.1.8 gir en høyere bøyestrekkfasthet `f_ctm,fl` for tynne snitt (faktoren er 1,0
    først ved h ≥ 600 mm). Vi bruker likevel `f_ctm`: det er samme `f_ct,eff` som EC2
    9.2.1.1 selv bruker, og hele kalibreringsargumentet for denne kontrollen hviler på den.
    For 300×600 er de to fasthetene identiske uansett (EC2 3.1.8 gir faktor 1,0 ved
    h = 600). Valget betyr noe bare for tynne snitt, der `f_ctm` er den MILDESTE av de to —
    en «retting» til `f_ctm,fl` ville altså gjort kontrollen strengere enn A_s,min den skal
    speile, og krevd at kalibreringen regnes om. IKKE endre dette i god tro.

    NIVAAET: `M_cr` er en middelverdi-stoerrelse (f_ctm, ingen materialfaktor).
    `checks.brittle_ok` sammenlikner den derfor mot `|M_Rd| · γ_s`, altså kapasiteten
    loeftet til KARAKTERISTISK nivaa — samme nivaa som A_s,min utledes paa. Uten det ble
    kontrollen 1,15 ganger strengere enn kalibreringen den speiler, og underkjente plater
    som oppfyller EC2 eksakt (h = 200 ga forholdstall 0,903). Se `brittle_ok` i `_run_inner`.

    KALIBRERINGEN, MÅLT: referansebjelken armert nøyaktig til A_s,min = 248,5 mm² ved
    d = 550 gir M_Rd = 63,09 kNm mot M_cr = 52,14 kNm — forholdstall 1,21 (62,70 kNm og
    1,20 med α_cc = 0,85). A_s,min ER kalibrert mot dette kriteriet, og forholdstallet over
    1 er nettopp hvorfor `brittle_ok` ikke blir en ny falsk alarm: der `d` er ekte, er
    A_s,min den bindende av de to, og `brittle_ok` slår bare til der `d` IKKE er ekte.
    (Planen anslo 56,5 kNm og 1,08 for hånd; tallene her er kjørt gjennom motoren.)

    FORTEGNET: `N_Ed` har strekk positivt, så et aksialTRYKK (negativt) LØFTER riss-momentet
    — det er hva `− N_Ed/A_c` gjør. Målt på referansebjelken: 52,14 kNm ved N = 0 mot
    102,14 kNm ved N = −500 kN.

    Blir tallet negativt, risser snittet av aksialstrekket alene, uten noe moment. Da er
    «må bære mer enn det som får det til å risse» oppfylt av et hvilket som helst
    `|M_Rd| ≥ 0`, og kontrollen består. Den er IKKE ubesvart: tilstanden er regnet, svaret
    er bare trivielt.
    """
    return (b * h * h / 6.0) * (fctm - n_ed / (b * h))


# Over denne graensen for |M_z|/|M_y| ved brudd sies det fra om at M_Rd forutsetter
# fastholding mot sideveis boeyning. VALGET: momentvektoren dreies da arctan(0,05) ≈ 2,9°
# fra y-aksen, og kapasiteten i fri (toakset) boeyning faller med omtrent kvadratet av
# forholdet -- under 0,3 % ved 0,05, altsaa godt under det andre usikkerheter i snittet
# gir. Reviewerens L-snitt (forhold 0,29) taper 6,8 %. Symmetriske snitt gir ~1e-9.
LATERAL_MZ_RATIO = 0.05


def _lateral_restraint_warning(combo_results):
    """Advarsel naar et fritt tverrsnitt trenger et betydelig M_z for aa holde
    noeytralaksen vannrett. Toakset boeyning bygges IKKE her; dette sier fra om antakelsen.
    """
    worst = None
    for c in combo_results:
        mz, my = c.get('M_z'), c.get('M_Rd')
        if mz is None or not my:
            continue
        ratio = abs(mz) / abs(my)
        if worst is None or ratio > worst[0]:
            worst = (ratio, c)
    if worst is None:
        return None, None
    if worst[0] <= LATERAL_MZ_RATIO:
        return None, worst[0]
    ratio, c = worst
    w = _warning(
        'lateral_restraint_assumed',
        f'M_Rd = {c["M_Rd"] / 1e6:.1f} kNm assumes the member is restrained against '
        f'sideways bending: the section is not symmetric about the vertical axis, and '
        f'holding the neutral axis horizontal needs M_z = {c["M_z"] / 1e6:.1f} kNm at the '
        f'same time ({ratio:.0%} of M_Rd). Without that restraint the resistance in free '
        'bending is lower. Biaxial bending is not computed by this module.',
        # Tallene ogsaa i `detail`: `results.js` viser kodetabellens faste tekst og kaster
        # `message` for en kjent kode.
        f'M_Rd = {c["M_Rd"] / 1e6:.1f} kNm requires M_z = {c["M_z"] / 1e6:.1f} kNm at the '
        f'same time; M_z/M_Rd = {ratio:.3f} > {LATERAL_MZ_RATIO} (combination {c["id"]})',
        severity='warning',
    )
    w['combo'] = c['id']
    w['combo_name'] = c['name']
    return w, ratio


def _bw_problem(raw, b_bbox):
    """Meldingen naar `section.bw` for et fritt tverrsnitt ikke kan brukes, ellers `None`.

    `None`-verdien (ikke oppgitt) haandteres av kalleren: da regnes ikke skjaer. Her
    gjelder det en OPPGITT verdi som er tull -- ikke et tall, ikke positiv, eller bredere
    enn det omskrevne rektangelet.
    """
    try:
        bw = float(raw)
    except (TypeError, ValueError):
        return f'The web width b_w = {str(raw)[:40]!r} is not a number.'
    if not math.isfinite(bw) or bw <= 0:
        return f'The web width b_w = {bw} must be a positive number.'
    if bw > b_bbox * (1 + 1e-9):
        return (f'The web width b_w = {bw:g} mm is wider than the cross-section itself '
                f'({b_bbox:g} mm bounding box). b_w is the web — for a hollow-core element '
                'the sum of the webs, for a T-beam the web — never the overall width.')
    return None


def _cracking_moment_polygon(geom, fctm, n_ed, theta):
    """`M_cr` for et fritt tverrsnitt: `W = I_y / e`, der `e` er avstanden fra
    tyngdepunktet til STREKKANTEN -- underkanten ved feltmoment, overkanten ved
    stoettemoment. Rektangelets `b·h²/6` er det samme tallet naar snittet er symmetrisk;
    for en T eller et hulldekke med ulik flens er de to `W` forskjellige, og den som
    gjelder er den paa strekksiden. Samme `f_ctm`-valg og samme fortegn paa `N_Ed` som
    `_cracking_moment` -- se der.
    """
    if _is_hogging(theta):
        e = geom['z_max'] - geom['z_c']
    else:
        e = geom['z_c'] - geom['z_min']
    return (geom['I_y'] / e) * (fctm - n_ed / geom['area'])


# Hvor langt utenfor tverrsnittet en nøytralakse fortsatt er et tall verdt å vise.
# EC2-felt 1 (rent trykk) har legitimt nøytralakse utenfor snittet, så grensa kan ikke
# være h/2 — men den må finnes, se `_neutral_axis`.
_NA_REACH = 10.0


def _neutral_axis(eps_a, chi_y, h, theta):
    """(z_na, x). Finnes det ingen meningsfull nøytralakse, er begge None.

    To tilfeller havner her. Det rene er `chi_y = 0`: `-eps_a/chi_y` blir ±Infinity, som
    ikke er gyldig JSON og som `JSON.parse` kaster på (§5.4). Det stygge er `chi_y` lik
    1e-13 — numerisk null ved N nær `n_min`, men ikke null nok til å bli uendelig. Det gir
    en nøytralakse 35 km unna, et endelig tall som passerer alle sikringer og tegnes som
    om det betydde noe. Begge skal bli `null`, og UI-et tegner «–».
    """
    if not chi_y:
        return None, None
    z_na = -eps_a / chi_y
    if not math.isfinite(z_na) or abs(z_na) > _NA_REACH * h:
        return None, None
    x = (z_na + h / 2.0) if _is_hogging(theta) else (h / 2.0 - z_na)
    return z_na, x


def _layer_state(rebar, eps_a, chi_y, steel, materials=None):
    """Tøyning og spenning per lag, regnet fra tøyningsplanet motoren alt har.

    Pakka kan i prinsippet gi det samme via `create_detailed_result()`, men den veien går
    gjennom `triangle` og finnes derfor ikke i nettleseren. Fem linjer her koster ingenting
    og virker begge steder.

    SPENNLAG (sak #84): `materials[id]` er lagets eget materiale. `eps` er fortsatt
    TVERRSNITTETS toeyning i laget (samme plan som alle andre lag, og det strekksettet
    leses av); `eps_0` er initialtoeyningen og `eps_total` det tauet faktisk har. `sigma`
    kommer fra lagets egen lov, som i pakka allerede er pakket inn med initialtoeyningen.
    Lag uten eget materiale faar noeyaktig de samme noeklene som foer.
    """
    fyd = steel.fyd()
    out = []
    for layer in rebar:
        z = _layer_z(layer)
        eps = eps_a + chi_y * z
        mat = (materials or {}).get(layer['id'])
        if mat is None:
            sigma = float(steel.constitutive_law.get_stress(np.array([eps]))[0])
            out.append({
                'id': layer['id'],
                'z': _num(z),
                'eps': _num(eps),
                'sigma': _num(sigma),
                'utilisation': _num(abs(sigma) / fyd) if fyd else None,
                'compression': bool(eps < 0),
            })
            continue
        sigma = float(mat.constitutive_law.get_stress(np.array([eps]))[0])
        eps0 = float(mat.initial_strain or 0.0)
        fpd = mat.fyd()
        out.append({
            'id': layer['id'],
            'z': _num(z),
            'eps': _num(eps),
            'sigma': _num(sigma),
            'utilisation': _num(abs(sigma) / fpd) if fpd else None,
            'compression': bool(eps < 0),
            'prestressed': True,
            'eps_0': _num(eps0),
            'eps_total': _num(eps + eps0),
            'eps_ud': _num(mat.epsud()),
        })
    return out


def _classify(tension, eps_s_max, eps_c_top, eps_yd, eps_ud, eps_cu, m_rd, m_cr):
    """Bruddform, i rekkefølgen §5.2 gir. Rekkefølgen ER klassifiseringen.

    `tension` er strekksettet fra `_tension_layers` — ikke `compression`-flaggene, se der
    for hvorfor de to ikke var samme utsagn. Vilkåret `eps_s_max < eps_yd` som sto på den
    første grenen er droppet fordi det er implisert: er strekksettet tomt, er ingen ε > 0,
    og da er `eps_s_max ≤ 0 < eps_yd` uansett.
    """
    if not tension:
        return 'compression_no_tension'
    if m_rd is not None and m_cr is not None and abs(m_rd) < m_cr:
        # FORAN `steel_rupture` og `over_reinforced`, med vilje. Når kapasiteten ligger
        # under riss-momentet, går snittet i stykker i det ØYEBLIKKET det risser — hele
        # armeringens tøyningshistorie etterpå er uten betydning, for den inntreffer aldri.
        # `over_reinforced` er ikke nødvendigvis galt som TØYNINGSTILSTAND her (betongen
        # knuses før jernet flyter), men det er galt som FORKLARING: det sier «du har for
        # mye armering» til en som har for lite på den siden det gjelder.
        return 'unreinforced_tension_zone'
    if eps_s_max >= eps_ud * (1 - 1e-3):
        return 'steel_rupture'
    if eps_c_top <= -eps_cu * (1 - 1e-3) and eps_s_max >= eps_yd:
        return 'concrete_crushing'
    return 'over_reinforced'


def _compression_zone_warning(payload, bundle, eps_a, chi_y, z_na):
    """Advarsel med et KVANTITATIVT anslag når et jernsenter ligger i trykksonen.

    «Marginalt på usikker side» er ikke handlingsbart. Feilen er dobbelttellingen av betong
    under jernet, og den kan anslås eksakt fra tøyningsplanet vi allerede har:
    kraften er Σ A_s·σ_c(ε_jern), momentbidraget om origo Σ A_s·σ_c(ε_jern)·z.
    """
    conc = bundle['conc']
    subtract = bool(payload.get('options', {}).get('subtract_bar_area', False))
    # Momentarmen maales fra punktet momentene regnes om: tyngdepunktet for et fritt
    # tverrsnitt (se `_build`), origo -- som ER tyngdepunktet -- for rektangelet.
    geom = bundle.get('geom')
    z_ref = geom['z_c'] if geom is not None else None
    force = 0.0
    moment = 0.0
    hits = []
    for layer in payload['section']['rebar']:
        z = _layer_z(layer)
        eps = eps_a + chi_y * z
        if eps >= 0:
            continue
        area = float(layer['area'])
        sigma_c = float(conc.constitutive_law.get_stress(np.array([eps]))[0])
        force += area * sigma_c
        moment += area * sigma_c * (z if z_ref is None else z - z_ref)
        hits.append(layer['id'])
    if not hits:
        return None

    ids = ', '.join(hits)
    if subtract:
        return _warning(
            'bar_in_compression_zone',
            f'The reinforcement in {ids} lies in the compression zone at failure. The '
            'concrete under the bars has been subtracted, so the resistance is not '
            'overestimated.',
            f'layers in compression: {ids}; subtract_bar_area=True, no double count.',
            severity='info',
        )
    return _warning(
        'bar_in_compression_zone',
        f'The reinforcement in {ids} lies in the compression zone at failure, and the '
        f'concrete it displaces is counted twice. The resistance is estimated to be about '
        f'{abs(moment) / 1e6:.1f} kNm on the unsafe side. Enable "subtract bar area" to '
        'remove the double counting.',
        # `z_na` tas bare med NÅR den finnes. Ved rent trykk er krumningen numerisk null og
        # `_neutral_axis` gir med rette `None` — og «z_na = None» i en advarsel er nøyaktig
        # den typen sitat av et tall som aldri ble regnet som §1.7 forbyr. Anslaget over
        # står uansett: det kommer fra tøyningsplanet, ikke fra nøytralaksen.
        f'sum A_s*sigma_c = {force:.1f} N, sum A_s*sigma_c*z = {moment:.1f} Nmm'
        + (f', z_na = {z_na:.3f}' if z_na is not None else ''),
    )


def _geometry_warnings_polygon(sec, poly):
    """Samme kontroll som rektangelet, mot det FAKTISKE polygonet med hull.

    Et jern i et hull eller i luften ved siden av steget integreres med full stålspenning
    og uten betong rundt -- motoren feiler ikke, den gir bare et tall. Kontrollen er at
    hele jernsirkelen (og hele stripa) ligger i betongen.
    """
    out = []
    # Et ørlite slingringsmonn for jern som ligger nøyaktig an mot en rand (avrundet
    # tegning, flyttallsstøy fra normaliseringen i `payload.js`).
    concrete = poly.buffer(1e-6)
    for layer in sec['rebar']:
        if layer['kind'] == 'bars':
            for bar in layer['bars']:
                r = float(bar['dia']) / 2.0
                circle = Point(float(bar['y']), float(bar['z'])).buffer(r, quad_segs=16)
                if not concrete.contains(circle):
                    out.append(_warning(
                        'bar_outside_section',
                        f'A bar in layer {layer["id"]} lies outside the concrete — outside '
                        'the outer boundary or in a hole. The calculated resistance is then '
                        'not physical.',
                        f'bar y={bar["y"]}, z={bar["z"]}, dia={bar["dia"]} not inside the '
                        'concrete polygon',
                        severity='error',
                    ))
                    break
        else:
            if not concrete.contains(_strip_polygon(layer['strip'])):
                out.append(_warning(
                    'bar_outside_section',
                    f'The smeared reinforcement strip in layer {layer["id"]} lies partly '
                    'outside the concrete. The calculated resistance is then not physical.',
                    f'strip {layer["strip"]} not inside the concrete polygon',
                    severity='error',
                ))
    return out


def _geometry_warnings(payload, bundle=None):
    """Jern utenfor tverrsnittet integreres glad og gir tøvete kapasitet uten noen feil."""
    out = []
    sec = payload['section']
    if bundle is not None and bundle.get('geom') is not None:
        poly, _props = validated_polygon(sec)
        return _geometry_warnings_polygon(sec, poly)
    b = float(sec['b'])
    h = float(sec['h'])
    for layer in sec['rebar']:
        if layer['kind'] == 'bars':
            for bar in layer['bars']:
                r = float(bar['dia']) / 2.0
                if abs(float(bar['z'])) + r > h / 2.0 + 1e-9 or \
                        abs(float(bar['y'])) + r > b / 2.0 + 1e-9:
                    out.append(_warning(
                        'bar_outside_section',
                        f'A bar in layer {layer["id"]} lies outside the cross-section. '
                        'The calculated resistance is then not physical.',
                        f'bar y={bar["y"]}, z={bar["z"]}, dia={bar["dia"]} '
                        f'outside b={b}, h={h}',
                        severity='error',
                    ))
                    break
        else:
            st = layer['strip']
            if abs(float(st['z'])) + float(st['height']) / 2.0 > h / 2.0 + 1e-9:
                out.append(_warning(
                    'bar_outside_section',
                    f'The smeared reinforcement strip in layer {layer["id"]} lies outside '
                    'the cross-section. The calculated resistance is then not physical.',
                    f'strip z={st["z"]}, height={st["height"]} outside h={h}',
                    severity='error',
                ))
    return out


# ------------------------------------------------------------------ #
# Skjær — EC2 6.2 (v4-planens §3–4)
# ------------------------------------------------------------------ #

def _ned_for_shear(n_ed_tension_positive: float) -> float:
    """Seksjons-API-et har strekk positiv; EC2-skjærfunksjonene har trykk positiv.

    Én funksjon som ikke gjør noe annet, med egen test. Snus dette fortegnet ved en
    feiltakelse, blir et snitt i strekk (der skjærkapasiteten SKAL være lav) i stedet
    regnet som om det sto i trykk — målt på referansebjelken en elleve gangers
    overestimering av `V_Rd,c`, på usikker side (plan §4.1a).
    """
    return -n_ed_tension_positive


def _shear_geometry(rebar, h, theta_c):
    """`A_sl` og `d` for ÉN gitt retning, rent GEOMETRISK — ingen tøyningsplan.

    EC2 6.2.2 sin `A_sl` er den ANKREDE bøyestrekkarmeringen («anchored at least
    (lbd + d) beyond the considered cross-section»), et forankringsbegrep knyttet til
    bøyestrekksiden. Det er IKKE «alle lag med ε > 0 ved brudd» — den tøyningsplan-baserte
    ruten (`_effective_depth`) er ukonservativ i feil retning ved aksialstrekk, fordi den
    da teller overkantarmeringen inn i skjærkapasiteten for et feltmoment (plan §4.1b).
    Regelen her er derfor bevisst en annen enn `_effective_depth`, og det er ikke en feil.

    Returnerer `(A_sl, d)`. `d = None` når ingen armering ligger på strekksiden.
    """
    hogging = _is_hogging(theta_c)
    tension = [l for l in rebar if (_layer_z(l) > 0 if hogging else _layer_z(l) < 0)]
    if not tension:
        return 0.0, None
    d, a_sl = _weighted_depth(tension, h, theta_c)
    return a_sl, d


def _shear_asl_d(rebar, h, m_ed, theta_c, warnings_out, combo_id, combo_name):
    """`A_sl`/`d` for én kombinasjon, med `M_Ed = 0`-regelen fra plan §4.1b.

    `M_Ed = 0` gir ingen strekkside fra momentet — da tas siden med MINST `A_sl`, den
    strengeste av de to, og det legges en `shear_asl_ambiguous`-advarsel slik at valget
    er synlig og ikke stille. Dette er trivielt beregnbart nettopp fordi regelen er
    geometrisk (§4.1b) — en tøyningsplan-basert regel ville ikke engang hatt et svar her
    uten en løst bruddtilstand.
    """
    if m_ed == 0.0:
        a_sag, d_sag = _shear_geometry(rebar, h, 0.0)
        a_hog, d_hog = _shear_geometry(rebar, h, math.pi)
        if d_sag is None and d_hog is None:
            return 0.0, None
        if d_sag is None or (d_hog is not None and a_hog < a_sag):
            a_sl, d = a_hog, d_hog
        else:
            a_sl, d = a_sag, d_sag
        w = _warning(
            'shear_asl_ambiguous',
            'M_Ed = 0 gives no tension side from the moment. The side with the least '
            'flexural tension reinforcement is used for A_sl and d — the more '
            'conservative of the two.',
            f'A_sl(sagging)={a_sag}, A_sl(hogging)={a_hog}',
            severity='info',
        )
        w['combo'] = combo_id
        w['combo_name'] = combo_name
        warnings_out.append(w)
        return a_sl, d
    return _shear_geometry(rebar, h, theta_c)


def _stirrup_rows_mode(stirrups):
    """Sann når bøylelista skal regnes RAD FOR RAD (v6, sak #102).

    Gamle payloader har høyst én rad og verken `kind` eller `leg_y` — de går den gamle
    veien under, tegn for tegn, og resultatet får INGEN nye felt (fixturene er beviset).
    `payload.js` sender `kind`/`leg_y` bare når det er mer enn én rad eller noe avviker
    fra det enkle tilfellet (v6-spec §2), så denne testen er den samme grensa sett fra
    motorsiden.
    """
    return len(stirrups) > 1 or any(('kind' in st) or ('leg_y' in st) for st in stirrups)


def _stirrup_rows(stirrups, sl_max):
    """Én post per bøylerad: `A_sw/s`, egen `f_ywk`, og om raden TELLES i `V_Rd,s`.

    EC2 9.2.2(6), `s_l,max = 0,75·d·(1 + cot α)`, gjelder avstanden mellom påfølgende
    bøyler. En rad med `s > s_l,max` står så glissent at en trykkdiagonal kan passere
    mellom to av dens bøyler uten å krysse den — den bidrar da ikke pålitelig og telles
    IKKE (v6-spec §3.2), så lenge minst én annen rad oppfyller kravet og bærer.

    Oppfyller INGEN rad kravet, telles alle, og `stirrup_spacing_ok` blir `False`.
    Det er nøyaktig dagens oppførsel for én rad, som spec-en krever beholdt for at
    fixturene skal stå, utvidet konsekvent til flere rader: hele bøylesystemet er da
    feildetaljert, og det er kontrollen (og `all_ok`) som sier det — ikke en
    `V_Rd,s` som stille faller til null. MÅLT hvorfor regelen trengs: eksempel 1 i
    spec §7 (1000 × 300, Ø10 c200) har `d = 247,6` og dermed `s_l,max = 185,7 < 200`
    for ALLE tre radene; uten denne grenen ville tre rader gitt lavere `V_Rd` enn én.

    En rad uten `f_ywk` arver den første radens som har en — samme regel som den gamle
    veien (`fywk = første ikke-None`).

    En rad som ikke kan være skjærarmering — `Ø ≤ 0`, `bein ≤ 0`, `s ≤ 0` eller ingen
    positiv `f_ywk` — telles ALDRI, og `invalid` sier hvorfor (en advarsel per rad i
    `_stirrup_payload_warnings`). Før ble en slik rad bare stille borte.

    `leg_y` med et annet antall enn `legs` er en motsigelse i payloaden: hvilke bein er
    de riktige? Da brukes ingen av dem (`leg_y = None`, `leg_y_mismatch`), og `s_t`
    blir ubesvart med grunn i stedet for målt på feil bein.
    """
    fallback_fywk = next((float(st['fywk']) for st in stirrups
                          if st.get('fywk') is not None), None)
    rows = []
    for i, st in enumerate(stirrups):
        spacing = float(st['spacing'])
        dia = float(st['dia'])
        legs = float(st.get('legs', 2))
        geometry_ok = dia > 0 and legs > 0
        leg_y = st.get('leg_y')
        leg_y_mismatch = leg_y is not None and len(leg_y) != int(round(legs))
        # Er `legs` og `leg_y` uenige, vet vi ikke hvilket tall som er riktig. Da
        # telles det MINSTE antallet bein i A_sw — den sikre lesningen (sluttrunden).
        # MÅLT før: legs = 6 med to posisjoner ga A_sw for seks bein. `leg_y` finnes
        # bare i v6-payloader, så den gamle veien er uendret.
        legs_asw = min(legs, float(len(leg_y))) if leg_y_mismatch else legs
        # Samme uttrykk, samme rekkefølge som den gamle summen — én rad skal gi
        # bit-identisk `asw_s`.
        asw_s_i = (legs_asw * math.pi * dia ** 2 / 4.0 / spacing
                   if spacing > 0 and geometry_ok else 0.0)
        fywk_i = float(st['fywk']) if st.get('fywk') is not None else fallback_fywk
        if not geometry_ok:
            invalid = 'geometry'
        elif not spacing > 0:
            invalid = 'spacing'
        elif not (fywk_i is not None and fywk_i > 0):
            invalid = 'fywk'
        else:
            invalid = None
        rows.append({
            'id': st.get('id', f'S{i + 1}'),
            'kind': st.get('kind') or ('outer' if i == 0 else 'inner'),
            'spacing': spacing,
            'dia': dia,
            'legs': legs,
            'asw_s': asw_s_i,
            'fywk': fywk_i,
            'usable': invalid is None,
            'invalid': invalid,
            'sl_ok': spacing > 0 and spacing <= sl_max,
            'leg_y': ([float(y) for y in leg_y]
                      if leg_y is not None and not leg_y_mismatch else None),
            'leg_y_mismatch': leg_y_mismatch,
            'leg_y_count': len(leg_y) if leg_y is not None else None,
        })
    usable = [r for r in rows if r['usable']]
    any_sl_ok = any(r['sl_ok'] for r in usable)
    for r in rows:
        r['counted'] = r['usable'] and (r['sl_ok'] or not any_sl_ok)
    return rows


def _stirrup_payload_warnings(stirrups):
    """Én advarsel per bøylerad som payloaden beskriver slik at den ikke kan regnes
    (v6, gjennomgangsrunde): før falt slike rader stille ut av `V_Rd,s`, eller
    `s_t` ble målt på bein som ikke hørte til raden. Uavhengig av lasten, så de regnes
    én gang og ikke per kombinasjon. `s_l,max` spiller ingen rolle her (gis som ∞).
    """
    out = []
    rows = _stirrup_rows(stirrups, math.inf)
    for r in rows:
        rid = r['id']
        if r['invalid'] == 'geometry':
            out.append(_warning(
                'stirrup_row_invalid',
                f'Stirrup row {rid} has diameter {r["dia"]:g} mm and {r["legs"]:g} legs; '
                'both must be positive. The row is NOT counted as shear reinforcement.',
                f'row={rid}, dia={r["dia"]}, legs={r["legs"]}',
                severity='warning',
            ))
        elif r['invalid'] == 'spacing':
            out.append(_warning(
                'stirrup_row_spacing_invalid',
                f'Stirrup row {rid} has spacing {r["spacing"]:g} mm; it must be positive. '
                'The row is NOT counted as shear reinforcement.',
                f'row={rid}, s={r["spacing"]}',
                severity='warning',
            ))
        elif r['invalid'] == 'fywk':
            out.append(_warning(
                'stirrup_row_no_fywk',
                f'Stirrup row {rid} has no positive yield strength f_ywk. The row is NOT '
                'counted as shear reinforcement.',
                f'row={rid}, fywk={r["fywk"]}',
                severity='warning',
            ))
        if r['leg_y_mismatch']:
            n_given = r['leg_y_count']
            out.append(_warning(
                'stirrup_row_leg_y_mismatch',
                f'Stirrup row {rid} gives {n_given} leg positions but has {r["legs"]:g} '
                f'legs. The leg positions are ignored, so the transverse leg spacing '
                f's_t (EC2 9.2.2(8)) cannot be checked, and A_sw counts only '
                f'{min(r["legs"], float(n_given)):g} legs (the smaller of the two).',
                f'row={rid}, len(leg_y)={n_given}, legs={r["legs"]}',
                severity='warning',
            ))
    if rows and not any(r['kind'] == 'outer' for r in rows):
        out.append(_warning(
            'stirrup_no_outer_row',
            'No stirrup row is a closed outer stirrup (kind "outer"). Its legs mark the '
            'web faces, so the transverse leg spacing s_t (EC2 9.2.2(8)) cannot be '
            'checked.',
            'kinds=' + ','.join(r['kind'] for r in rows),
            severity='warning',
        ))
    return out


def _stirrup_row_warnings(evaluated_shear, stirrups, stirrup_spacing_ok, min_sl_max,
                          asw_min_ok):
    """Advarslene radmodus legger på (v6-spec §3.2): én per rad som er holdt utenfor
    `V_Rd,s`, ÉN når ingen rad oppfyller `s_l,max` (alle telles, kontrollen feiler), og
    én når minimumsarmeringen ikke er oppfylt. Samlet over kombinasjonene, slik at en
    rad som faller ut i ti kombinasjoner gir én linje og ikke ti.

    HVER `False` I MOTOREN BÆRER EN NAVNGITT ADVARSEL (runde 11). Den gamle én-rad-veien
    har ingen advarsel for `stirrup_spacing_ok`/`asw_min_ok`; den står urørt for at
    fixturene skal stå, men radmodus er ny og får ordet med seg fra start.

    Radene regnes på nytt fra payloaden med hver kombinasjons `s_l,max`, fordi den
    offentlige radlista ikke sier om en rad er BRUKBAR: en rad uten `f_ywk` som står
    for glissent skal ikke få «holdt utenfor på grunn av avstanden» — den er holdt
    utenfor uansett, og har sin egen advarsel (`_stirrup_payload_warnings`).
    """
    out = []
    ignored = {}
    unusable_meeting = set()
    for s in evaluated_shear:
        if s.get('sl_max') is None:
            continue
        for r in _stirrup_rows(stirrups, s['sl_max']):
            if r['usable'] and not r['counted']:
                ignored.setdefault(r['id'], (r['spacing'], s['sl_max']))
                if s['sl_max'] < ignored[r['id']][1]:
                    ignored[r['id']] = (r['spacing'], s['sl_max'])
            if not r['usable'] and r['sl_ok']:
                unusable_meeting.add(r['id'])
    for row_id, (spacing, sl_max) in ignored.items():
        out.append(_warning(
            'stirrup_row_ignored_spacing',
            f'Stirrup row {row_id} has spacing {spacing:.0f} mm, above s_l,max = '
            f'{sl_max:.0f} mm (EC2 9.2.2(6)). A compression strut can pass between its '
            'stirrups, so the row is NOT counted in V_Rd,s. Reduce its spacing to make '
            'it count.',
            f'row={row_id}, s={spacing}, sl_max={sl_max}',
            severity='warning',
        ))
    if stirrup_spacing_ok is False and min_sl_max is not None:
        # Teksten skal ikke påstå noe om avstanden som ikke stemmer: en rad som
        # OPPFYLLER s_l,max men mangler f_ywk (eller har Ø/bein ≤ 0) telles ikke, og
        # da er det ikke avstanden som er problemet for den raden. MÅLT før: ytre
        # c200 med f_ywk = 0 og indre c300 ga «No stirrup row meets s_l,max».
        extra = ''
        if unusable_meeting:
            ids = ', '.join(sorted(unusable_meeting))
            extra = (f' Row(s) {ids} meet s_l,max but cannot be counted (no positive '
                     'f_ywk, or diameter/legs not positive) — see the row warning.')
        out.append(_warning(
            'stirrup_spacing_exceeded',
            f'No stirrup row that can be counted meets the maximum longitudinal spacing '
            f's_l,max = {min_sl_max:.0f} mm (EC2 9.2.2(6)). All countable rows are counted '
            'in V_Rd,s so that the capacity can be compared, but the detailing is not '
            'acceptable.' + extra,
            f'sl_max={min_sl_max}',
            severity='warning',
        ))
    if asw_min_ok is False:
        s0 = min(evaluated_shear, key=lambda s: (s['asw_s_fywk'] or 0.0)
                 - (s['asw_s_fywk_min'] or 0.0))
        out.append(_warning(
            'asw_min_not_met',
            'The shear reinforcement is below the minimum of EC2 9.2.2(5): '
            f'sum(A_sw/s · f_ywk) = {s0["asw_s_fywk"]:.1f} N/mm < 0.08·sqrt(f_ck)·b_w = '
            f'{s0["asw_s_fywk_min"]:.1f} N/mm (rows not counted in V_Rd,s are not counted '
            'here either).',
            f'asw_s_fywk={s0["asw_s_fywk"]}, asw_s_fywk_min={s0["asw_s_fywk_min"]}',
            severity='error',
        ))
    return out


def _stirrup_st_actual(rows):
    """Største tverravstand mellom nabobein i ÉN bøyleserie (EC2 9.2.2(8)).

    Returnerer `(st_actual, reason)`: `reason` er `None` når tallet er målt, ellers en
    kode som sier hvorfor det ikke kunne måles (se `_ST_NULL_REASONS`).

    REGELEN (v6, gjennomgangsrunde — samme regel i `section.js:stirrupStActual` og i
    `docs/bar-groups-hand-calc.py`, låst av `tests/fixtures/v6-st-cases.json`):

    1. «In a series of shear links» — bein som står i SAMME snitt langs bjelken. Bare
       de TETTESTE tellende radene (minst c/c; rader med lik c/c slås sammen) står i
       hver serie. En rad med større c/c mangler i annenhver serie og tetter ikke gapet.
       En rad som er holdt utenfor `V_Rd,s` (9.2.2(6), se `_stirrup_rows`) er ikke
       skjærarmering i denne beregningen og er ikke med i det hele tatt.
    2. Spennet måles ALLTID mellom stegets to sider — den ytre radens ytterste bein —
       også når den ytre bøyla ikke selv er i den tetteste serien. MÅLT før: eks. 1 med
       én indre bøyle c150 i [−300, −100] og resten c200 ga s_t = 200 (bare den indre
       radens egne bein ble målt), mens høyre halvdel av steget, 560 mm, hadde ingen bein
       i den serien. Med sidene med blir gapene 160/200/560.

    `None` (med grunn) når det ikke finnes noen ytre rad, når den ytre raden eller en
    rad i serien mangler brukbare `leg_y`, eller når ingen rad telles.
    """
    outer = next((r for r in rows if r['kind'] == 'outer'), None)
    if outer is None:
        return None, 'no_outer'
    if outer['leg_y'] is None or len(outer['leg_y']) < 2:
        return None, 'outer_legs'
    counted = [r for r in rows if r['counted']]
    if not counted:
        return None, 'no_counted'
    s_min = min(r['spacing'] for r in counted)
    series = [r for r in counted if r['spacing'] == s_min]
    if any(r['leg_y'] is None for r in series):
        return None, 'series_legs'
    ys = {min(outer['leg_y']), max(outer['leg_y'])}
    for r in series:
        ys.update(r['leg_y'])
    ys = sorted(ys)
    return max(y2 - y1 for y1, y2 in zip(ys, ys[1:])), None


# Grunnene `_stirrup_st_actual` kan gi, som tekst til `null_reasons`.
_ST_NULL_REASONS = {
    'no_outer': ('there is no outer stirrup row, so the web faces the transverse leg '
                 'spacing is measured between are unknown'),
    'outer_legs': ('the outer stirrup row has no usable leg positions (leg_y missing, or '
                   'its length differs from the number of legs)'),
    'no_counted': 'no stirrup row can be counted as shear reinforcement',
    'series_legs': ('a stirrup row in the densest series has no usable leg positions '
                    '(leg_y missing, or its length differs from the number of legs)'),
}

# EC2 9.2.2(4): minst β3 av den NØDVENDIGE skjærarmeringen skal være bøyler som omslutter
# strekkarmeringen (lukkede bøyler). 0,5 er EN 1992-1-1 sin anbefalte verdi — ingen
# NA-verdi (se modulens regel om lisensierte tabellverdier).
BETA3_CLOSED_SHARE = 0.5


def _link_share_check(evaluated_shear, warnings_out):
    """EC2 9.2.2(4): minst β3 = 0,5 av den NØDVENDIGE skjærarmeringen skal være bøyler
    som omslutter strekkarmeringen — her de lukkede radene (`outer`/`inner`).

    Per kombinasjon: «nødvendig» er det som skal til for `V_Ed`, så kravet er
    `Σ_lukket V_Rd,s,i ≥ β3·V_Ed`. Kravet gjelder bare når skjærarmering er nødvendig
    for bæreevnen, `V_Ed > V_Rd,c`; ellers er kontrollen oppfylt.

    Uten tellende `link`-rader er ALL skjærarmering lukkede bøyler, og andelen er 100 %
    uansett mengde. Da er kontrollen oppfylt: om mengden rekker, er `shear_ok` sin sak,
    og en β3-feil der ville bare sagt det samme bruddet to ganger med feil begrunnelse.

    En kombinasjon uten tall (`V_Rd_s_closed`/`V_Rd_c` `None`) hoppes over; returnerer
    `None` bare når INGEN kombinasjon kunne vurderes og det fantes lenker å vurdere.
    """
    worst = None
    answered = False
    ok = True
    for s in evaluated_shear:
        rows = s.get('rows') or []
        if not any(r['counted'] and r['kind'] == 'link' for r in rows):
            answered = True
            continue
        v_ed, v_rdc, closed = s.get('V_Ed'), s.get('V_Rd_c'), s.get('V_Rd_s_closed')
        if v_ed is None or v_rdc is None or closed is None:
            continue
        answered = True
        if v_ed <= v_rdc:
            continue
        need = BETA3_CLOSED_SHARE * v_ed
        if closed < need:
            ok = False
            if worst is None or (need - closed) > (worst[1] - worst[0]):
                worst = (closed, need, v_ed)
    if not answered:
        return None
    if not ok:
        closed, need, v_ed = worst
        warnings_out.append(_warning(
            'stirrup_link_share_low',
            f'Closed stirrups (outer/inner rows) carry V_Rd,s = {closed / 1e3:.1f} kN, less '
            f'than beta3·V_Ed = {BETA3_CLOSED_SHARE:g}·{v_ed / 1e3:.1f} = {need / 1e3:.1f} kN '
            '(EC2 9.2.2(4), beta3 = 0.5 recommended value). At least this share of the '
            'necessary shear reinforcement must be links enclosing the tension '
            'reinforcement; single-leg links do not count towards it.',
            f'V_Rd_s_closed={closed}, beta3={BETA3_CLOSED_SHARE}, V_Ed={v_ed}',
            severity='warning',
        ))
    return ok


def _shear_result(combo, rebar, h, shear_ctx, warnings_out):
    """Skjærkapasitet for ÉN kombinasjon (plan §4.2), eller `None` uten skjærdata.

    Regnes FØR aksialsjekken i `_solve_combo` og er uavhengig av bøyeløsningen —
    `A_sl`/`d` er geometriske (§4.1b), så skjær kan svares ut for ENHVER kombinasjon,
    også de utenfor `[n_min, n_max]` og de moment–krumning aldri løser. `V_Rd,c` legges
    ALDRI til `V_Rd,s` (EC2 6.2.3(2)) — `governing_mode` velger, det summeres ikke.
    """
    if shear_ctx is None:
        return None
    out = _shear_result_core(combo, rebar, h, shear_ctx, warnings_out)
    stirrups = shear_ctx['cfg'].get('stirrups') or []
    if _stirrup_rows_mode(stirrups):
        # De nye feltene finnes BARE i radmodus, slik at en gammel payload gir et svar
        # som er tegn for tegn det samme som før (fixturene). `setdefault`: kjernen har
        # allerede fylt dem ut der den kunne regne.
        out.setdefault('rows', None)
        out.setdefault('st_actual', None)
        out.setdefault('asw_s_fywk', None)
        out.setdefault('asw_s_fywk_min', None)
        out.setdefault('asw_s_equiv', None)
        out.setdefault('V_Rd_s_closed', None)
    return out


def _shear_result_core(combo, rebar, h, shear_ctx, warnings_out):
    m_ed = combo['M_Ed']
    n_ed = combo['N_Ed']
    theta_c = combo['theta']
    v_ed = abs(float(combo.get('V_Ed', 0.0) or 0.0))

    a_sl, d = _shear_asl_d(rebar, h, m_ed, theta_c, warnings_out, combo['id'], combo['name'])
    if shear_ctx['bw'] is None:
        # Fritt tverrsnitt uten oppgitt `b_w` (se `shear_ctx` i `_run_inner`). `reason`
        # finnes BARE her, slik at rektangelets svar er uendret tegn for tegn.
        return {
            'evaluated': False, 'reason': 'bw_missing', 'V_Ed': _num(v_ed),
            'V_Rd': None, 'V_Rd_c': None, 'V_Rd_s': None, 'V_Rd_max': None,
            'governing_mode': None, 'utilisation': None,
            'Asl': _num(a_sl), 'd': _num(d), 'bw': None, 'z': None,
            'asw_s': None, 'asw_s_min': None, 'asw_s_required': None,
            'sl_max': None, 'st_max': None,
        }
    bw = float(shear_ctx['bw'])

    if d is None or d <= 0 or bw <= 0:
        return {
            'evaluated': False, 'V_Ed': _num(v_ed),
            'V_Rd': None, 'V_Rd_c': None, 'V_Rd_s': None, 'V_Rd_max': None,
            'governing_mode': None, 'utilisation': None,
            'Asl': _num(a_sl), 'd': _num(d), 'bw': _num(bw), 'z': None,
            'asw_s': None, 'asw_s_min': None, 'asw_s_required': None,
            'sl_max': None, 'st_max': None,
        }

    cfg = shear_ctx['cfg']
    strut_deg = float(cfg.get('strut_angle_deg', 45.0))
    z_factor = float(cfg.get('z_factor', 0.9))
    z = z_factor * d
    stirrups = cfg.get('stirrups') or []
    rows_mode = _stirrup_rows_mode(stirrups)

    fck = shear_ctx['fck']
    fcd = shear_ctx['fcd']
    ac = shear_ctx['ac']
    gamma_s = shear_ctx['gamma_s']
    ned_shear = _ned_for_shear(n_ed)

    # Regnes selv (plan §3.3) — ikke en `structuralcodes`-funksjon, og ikke i stand til å
    # feile (ren aritmetikk). Regnes derfor FØR `structuralcodes`-kallene under, slik at
    # disse tallene alltid er med i svaret selv om selve kapasitetsberegningen skulle
    # avvises (se `except` under). Flere bøylerader summeres til én total, slik `VRds`
    # kan mates med `s = 1` og `Asw = asw_s` — samme knep som gjør at flere rader med
    # ulikt senteravstand kan kombineres til én kapasitet.
    asw_s = 0.0
    fywk = None
    for st in stirrups:
        spacing = float(st['spacing'])
        if spacing <= 0:
            continue
        dia = float(st['dia'])
        legs = float(st.get('legs', 2))
        asw_s += legs * math.pi * dia ** 2 / 4.0 / spacing
        if fywk is None and st.get('fywk') is not None:
            fywk = float(st['fywk'])

    sl_max = 0.75 * d
    st_max = min(0.75 * d, 600.0)

    rows = None
    extra = {}
    if rows_mode:
        # RAD FOR RAD (v6-spec §3.2). `asw_s` er summen av de TELLENDE radene — det er
        # tallet `V_Rd,s` bygger på, slik feltet alltid har betydd. Med blandet `f_ywk`
        # rapporteres `asw_s_min` (og `asw_s_required`) med den LAVESTE `f_ywk`: et
        # tall uttrykt i én stålkvalitet må bruke den svakeste for ikke å love for mye.
        # Selve minimumskontrollen gjøres kraftekvivalent på `asw_s_fywk` under.
        rows = _stirrup_rows(stirrups, sl_max)
        counted = [r for r in rows if r['counted']]
        asw_s = sum(r['asw_s'] for r in counted)
        fywk = min((r['fywk'] for r in counted), default=None)
        # EC2 9.2.2(5) kraftekvivalent: Σ (A_sw,i/s_i)·f_ywk,i ≥ 0,08·√f_ck·b_w. Med én
        # `f_ywk` er det nøyaktig `ρ_w ≥ ρ_w,min`, bare multiplisert med `f_ywk` på begge
        # sider; med blandet er det den eneste formen som ikke favoriserer noen rad.
        extra['asw_s_fywk'] = sum(r['asw_s'] * r['fywk'] for r in counted)
        # `None` uten noen `f_ywk` i det hele tatt — samme svar som `asw_s_min` har da.
        extra['asw_s_fywk_min'] = (
            (0.08 * math.sqrt(fck) * bw) if any(r['fywk'] for r in rows) else None
        )
        # `asw_s` (rå sum) og `asw_s_min` (med LAVESTE f_ywk) er ikke sammenliknbare når
        # f_ywk er blandet: en Ø8-rad i B400 teller like mye i `asw_s` som i B500.
        # `asw_s_equiv` er summen omregnet til den laveste f_ywk —
        # Σ(A_sw,i/s_i·f_ywk,i)/f_ywk,min — og er derfor tallet som skal stå ved siden av
        # `asw_s_min`: `asw_s_equiv ≥ asw_s_min` ⇔ den kraftekvivalente kontrollen.
        extra['asw_s_equiv'] = (extra['asw_s_fywk'] / fywk) if fywk else None
        extra['st_actual'], extra['st_reason'] = _stirrup_st_actual(rows)

    rho_w_min = (0.08 * math.sqrt(fck) / fywk) if fywk else None
    asw_s_min = (rho_w_min * bw) if rho_w_min is not None else None

    # `structuralcodes` sine skjærfunksjoner KAN kaste — `VRdmax`/`Asw_max` sin
    # `alpha_cw` avviser `sigma_cp = NEd/Ac > fcd` (EC2 6.2.3(3), trykkspenningen kan
    # ikke overstige betongens trykkfasthet). Det treffer nettopp en kombinasjon langt
    # utenfor `[n_min, n_max]` — akkurat den typen rad skjær SKAL kunne svare ut (§4.1b)
    # uten selv å ha et gyldig aksialtrykk for trykkstaven. Motoren skal ALDRI kaste
    # (hodekommentarens «kaster aldri»), så dette er `evaluated: False` med en advarsel,
    # ikke en unntak som velter hele kjøringen.
    try:
        v_rd_c = float(ec2_2004.VRdc(
            fck=fck, d=d, Asl=a_sl, bw=bw, NEd=ned_shear, Ac=ac, fcd=fcd,
        ))
        if stirrups and fywk:
            fywd = fywk / gamma_s
            if rows_mode:
                # V_Rd,s = Σ_i (A_sw,i/s_i)·z·f_ywd,i·cot θ — hver rad med SIN `f_ywk`
                # (EC2 6.8 er lineær i A_sw·f_ywd, så summen er eksakt). Ikke-tellende
                # rader får 0, ikke `None`: de står i tabellen med bidrag null.
                v_rd_s = 0.0
                for r in rows:
                    r['V_Rd_s'] = (float(ec2_2004.VRds(
                        Asw=r['asw_s'], s=1.0, z=z, theta=strut_deg, fyk=r['fywk'],
                        alpha=90.0, gamma_s=gamma_s,
                    )) if r['counted'] else 0.0)
                    v_rd_s += r['V_Rd_s']
                # Bidraget fra LUKKEDE bøyler (`outer`/`inner`) — grunnlaget for
                # EC2 9.2.2(4)-kontrollen `stirrup_link_share_ok`.
                extra['V_Rd_s_closed'] = sum(r['V_Rd_s'] for r in rows
                                             if r['kind'] in ('outer', 'inner'))
            else:
                v_rd_s = float(ec2_2004.VRds(
                    Asw=asw_s, s=1.0, z=z, theta=strut_deg, fyk=fywk, alpha=90.0,
                    gamma_s=gamma_s,
                ))
            v_rd_max = float(ec2_2004.VRdmax(
                bw=bw, z=z, fck=fck, theta=strut_deg, NEd=ned_shear, Ac=ac, fcd=fcd,
                alpha=90.0,
            ))
            asw_s_required = float(ec2_2004.Asw_s_required(
                Ved=v_ed, z=z, theta=strut_deg, fywd=fywd, alpha=90.0,
            ))
            v_rd = min(v_rd_s, v_rd_max)
            governing_mode = 'stirrups' if v_rd_s <= v_rd_max else 'strut_crushing'
        else:
            # Tom bøyleliste — EC2 6.2.1(4): kapasiteten ER `V_Rd,c`, ikke et
            # spesialtilfelle av bøylevegen. Standard for plate.
            v_rd_s = None
            v_rd_max = None
            asw_s_required = None
            v_rd = v_rd_c
            governing_mode = 'no_stirrups'
    except ValueError as exc:
        w = _warning(
            'shear_not_evaluated',
            'The shear capacity could not be computed for this load combination — the '
            'axial force is too far outside the range the cross-section can carry for '
            'the compression strut check to apply.',
            str(exc),
            severity='warning',
        )
        w['combo'] = combo['id']
        w['combo_name'] = combo['name']
        warnings_out.append(w)
        out = {
            'evaluated': False, 'V_Ed': _num(v_ed),
            'V_Rd': None, 'V_Rd_c': None, 'V_Rd_s': None, 'V_Rd_max': None,
            'governing_mode': None, 'utilisation': None,
            'Asl': _num(a_sl), 'd': _num(d), 'bw': _num(bw), 'z': _num(z),
            'asw_s': _num(asw_s), 'asw_s_min': _num(asw_s_min), 'asw_s_required': None,
            'sl_max': _num(sl_max), 'st_max': _num(st_max),
        }
        if rows_mode:
            for r in rows:
                r['V_Rd_s'] = None
            out.update(_rows_public(rows, gamma_s, extra))
        return out

    if v_rd:
        utilisation = v_ed / v_rd
    else:
        utilisation = 0.0 if not v_ed else None

    out = {
        'evaluated': True,
        'V_Ed': _num(v_ed),
        'V_Rd': _num(v_rd),
        'V_Rd_c': _num(v_rd_c),
        'V_Rd_s': _num(v_rd_s),
        'V_Rd_max': _num(v_rd_max),
        'governing_mode': governing_mode,
        'utilisation': _num(utilisation),
        'Asl': _num(a_sl),
        'd': _num(d),
        'bw': _num(bw),
        'z': _num(z),
        'asw_s': _num(asw_s),
        'asw_s_min': _num(asw_s_min),
        'asw_s_required': _num(asw_s_required),
        'sl_max': _num(sl_max),
        'st_max': _num(st_max),
    }
    if rows_mode:
        out.update(_rows_public(rows, gamma_s, extra))
    return out


def _rows_public(rows, gamma_s, extra):
    """De nye skjærfeltene i radmodus (v6-spec §3.2), klare for JSON.

    `rows[i]`: `{id, kind, asw_s, fywd, V_Rd_s, spacing, sl_ok, counted}`. `V_Rd_s` er
    radens bidrag (0 for en rad som ikke telles, `None` når kapasiteten ikke lot seg
    regne). `asw_s_fywk`/`asw_s_fywk_min` [N/mm] er minimumskontrollen i kraftform;
    `asw_s_equiv` [mm²/mm] er den samme summen uttrykt i laveste f_ywk, sammenliknbar
    med `asw_s_min`. `V_Rd_s_closed` [N] er bidraget fra lukkede bøyler (9.2.2(4)).
    """
    public = []
    for r in rows:
        public.append({
            'id': r['id'],
            'kind': r['kind'],
            'asw_s': _num(r['asw_s']),
            'fywd': _num(r['fywk'] / gamma_s) if r['fywk'] else None,
            'V_Rd_s': _num(r.get('V_Rd_s')),
            'spacing': _num(r['spacing']),
            'sl_ok': bool(r['sl_ok']),
            'counted': bool(r['counted']),
        })
    return {
        'rows': public,
        'st_actual': _num(extra['st_actual']),
        'asw_s_fywk': _num(extra['asw_s_fywk']),
        'asw_s_fywk_min': _num(extra['asw_s_fywk_min']),
        'asw_s_equiv': _num(extra['asw_s_equiv']),
        'V_Rd_s_closed': _num(extra.get('V_Rd_s_closed')),
    }


def _select_shear_governing(combo_results):
    """Samme regel som `_select_governing` (§4.3), men for skjær og UAVHENGIG av
    `within_limits` — skjær kan jo regnes utenfor `[n_min, n_max]` (§4.1b). En rad med
    stor `V_Ed` og lite `M_Ed` skal kunne styre skjær uten å være i nærheten av å styre
    bøying, derav et EGET merke (plan §4.3).
    """
    # `and c.get('checked')` er EKSPLISITT (planens felle 15/§E5, felle 1 i STEG 2):
    # en ukontrollert rad har `shear: None` (§E4), som allerede filtreres bort av
    # `c.get('shear')` alene — men implisitt falsy-filtrering er ikke bevis, det
    # er tilfeldighet. Dobbelt sikring, ikke en omgåelse.
    candidates = [i for i, c in enumerate(combo_results)
                  if c.get('shear') and c['shear'].get('evaluated') and c.get('checked')]
    if not candidates:
        return None
    best = candidates[0]
    for i in candidates[1:]:
        u_i = combo_results[i]['shear']['utilisation'] or 0.0
        u_best = combo_results[best]['shear']['utilisation'] or 0.0
        if u_i > u_best:
            best = i
    return combo_results[best]['id']


# ------------------------------------------------------------------ #
# Lastkombinasjoner — §4
# ------------------------------------------------------------------ #

def _normalise_loads(payload, opts):
    """Bygger kombinasjonslista fra BEGGE payload-former (§4.2).

    Den gamle formen `{"N_Ed": …, "M_Ed": …}` finnes i alle committede fixturer og i
    `tests/python/test_engine.py`, og skal fortsatt virke UENDRET — den blir én
    kombinasjon `C1` med `options.theta` som retning. Den nye formen har egen `theta` per
    kombinasjon; `options.theta` er bare standarden for en kombinasjon som ikke oppgir sin
    egen (§4.2).

    `V_Ed` er nytt i v4 (plan §1.2/§4.1c), en STØRRELSE — `VRds`/`VRdmax` er symmetriske i
    V, og fortegnet betyr ingenting. Mangler feltet (alle eksisterende fixturer), blir det
    `0.0`, og skjærblokka viser bare kapasitet uten utnyttelse.

    Returnerer `(combos, active_id)`.
    """
    loads = payload['loads']
    default_theta = float(opts.get('theta', 0.0))

    if 'combinations' in loads:
        combos = []
        for c in loads['combinations']:
            theta = c.get('theta')
            # STEG 2: ÉN KILDE til både `type` og `checked`. Ukjent/manglende
            # type (alle payloader fra før denne runden, eller en ugyldig
            # streng) faller til `'uls'` — den KONSERVATIVE retningen: raden
            # blir kontrollert, ikke stille sluppet forbi. `checked` regnes
            # HER og BARE her; ingen annen kodelinje skal utlede den av `type`
            # på nytt (planens felle 6/§E1).
            combo_type = c.get('type')
            combo_type = combo_type if combo_type in ('uls', 'characteristic', 'quasi_permanent') else 'uls'
            combos.append({
                'id': c['id'],
                'name': c.get('name', ''),
                'type': combo_type,
                'checked': combo_type == 'uls',
                'N_Ed': float(c['N_Ed']),
                'M_Ed': float(c['M_Ed']),
                'theta': float(theta) if theta is not None else default_theta,
                'V_Ed': float(c.get('V_Ed', 0.0) or 0.0),
            })
        active_id = loads.get('active') or (combos[0]['id'] if combos else None)
        return combos, active_id

    # Den GAMLE `loads`-formen (uten `combinations`): alle eksisterende
    # fixturer skal gi NØYAKTIG samme tall som før — raden er alltid `uls`,
    # alltid kontrollert.
    combo = {
        'id': 'C1',
        'name': '',
        'type': 'uls',
        'checked': True,
        'N_Ed': float(loads['N_Ed']),
        'M_Ed': float(loads['M_Ed']),
        'theta': default_theta,
        'V_Ed': float(loads.get('V_Ed', 0.0) or 0.0),
    }
    return [combo], 'C1'


def _unsolved_combo(combo, n_ed, m_ed, theta_c, v_ed, shear, within_limits):
    """En `combinations[i]`-rad UTEN bøyeløsning — skjæret står, bøyefeltene er `None`.

    Formen er den samme som `_solve_combo` ellers returnerer, slik at leserne (`results.js`,
    `report.js`) ikke trenger å vite hvorfor feltene er tomme. To grunner gir denne raden:
    kombinasjonen ligger utenfor `[n_min, n_max]` (§4.4, `within_limits: False`), eller
    M–κ tok med raden BARE for skjærets skyld (§10 C2, `within_limits: True`).
    """
    return {
        'id': combo['id'], 'name': combo['name'],
        'type': combo['type'], 'checked': combo['checked'],
        'N_Ed': _num(n_ed), 'M_Ed': _num(m_ed), 'theta': _num(theta_c),
        'V_Ed': _num(v_ed), 'shear': shear,
        'M_Rd': None, 'utilisation': None,
        'x': None, 'x_over_d': None, 'eps_a': None, 'chi_y': None,
        'eps_c_top': None, 'eps_s_max': None, 'failure_mode': None, 'layers': None,
        # STEG 2: `None`, IKKE `bool(within_limits)`. En ukontrollert (SLS) rad
        # har ikke fått aksialsjekken kjørt — `False` der ville vært en PÅSTAND
        # OM ET TALL SOM ALDRI BLE REGNET, og `report.js` trykker da «Outside
        # [N_min, N_max]» på en rad ingen aksialsjekk har rørt (planens felle 5).
        # Kalles med `False`/`True` fortsatt for en ULS-rad (utenfor grensene,
        # hhv. tatt med bare for skjærets skyld) — bare der ER sjekken kjørt.
        'within_limits': None if within_limits is None else bool(within_limits),
        # EKSPLISITT, ikke utledet. En leser kunne i prinsippet sluttet seg til det
        # samme av at `M_Rd is None` mens `within_limits` er True, men da ville
        # rapporten stått med en tom statuscelle den dagen noen la til enda en grunn
        # til at bøyningen ikke ble løst.
        'flexure_solved': False,
    }


def _solve_combo(combo, sc, rebar, steel, b, h, fctm, eps_yd, eps_ud, eps_cu,
                  n_min, n_max, shear_ctx, warnings_out, solve_flexure=True, geom=None,
                  materials=None, prestress=None):
    """Løser bruddtilstanden for ÉN lastkombinasjon.

    Returnerer `(public, extra)`. `public` er NØYAKTIG formen `combinations[i]` skal ha i
    resultatet (§4.3) og går rett ut som JSON. `extra` er interne mellomregninger
    (`d_eff`, `as_tension`, `d_eff_all`, `z_na`, `m_cr`, `has_tension`) som bare
    GOVERNING-kombinasjonen trenger videre (til `section_props`/`checks`/`meta`, §4.3) — å
    regne dem for alle kombinasjonene ville vært bortkastet arbeid for rader ingen speiler.

    Utenfor `[n_min, n_max]` (§4.4): `within_limits: False`, alle bøye-utfallsfelt `None`,
    og en `axial_out_of_range`-advarsel MERKET med hvilken kombinasjon det gjelder — ellers
    forsvinner navnet bak `results.js` sin kodetabell når meldinga vises (§4.4). Advarselen
    stopper IKKE resten av kombinasjonene.

    Skjær (§4.1b) regnes FØR denne aksialsjekken og er ikke omfattet av den — `A_sl`/`d`
    er geometriske, ikke hentet fra bøyeløsningen, så skjær har et svar for ENHVER
    kombinasjon uansett hva aksialsjekken under sier.

    `solve_flexure=False` gir skjær og aksialsjekk, men hopper over selve bruddtilstanden
    (§10 C2). Det er M–κ sine ikke-aktive rader: de er med i lista utelukkende for at
    `shear_governing` og skjærkontrollene skal bli de samme som i de to andre analysene.
    """
    n_ed = combo['N_Ed']
    m_ed = combo['M_Ed']
    theta_c = combo['theta']
    v_ed = float(combo.get('V_Ed', 0.0) or 0.0)

    shear = _shear_result(combo, rebar, h, shear_ctx, warnings_out)
    # `M_cr` avhenger BARE av geometrien, `f_ctm` og `N_Ed` — aldri av bruddtilstanden.
    # Derfor har den et svar også for radene under, som ikke løser bøyningen, og skal
    # regnes her oppe én gang i stedet for to ganger lenger nede.
    m_cr = (_cracking_moment(b, h, fctm, n_ed) if geom is None
            else _cracking_moment_polygon(geom, fctm, n_ed, theta_c))
    if materials:
        # FORSPENT SNITT (review B1): rissmomentet UTEN forspenning er feil tall. Maalt: et
        # hulldekke med 2 tau ga M_cr = 49,6 og `brittle_ok: True` mens M_cr med forspenning
        # ved t_inf er 82,0 -- snittet ryker idet det risser. Tallet er stegtabellens
        # (`Stages.cracking_moment`), for retningen kombinasjonen boeyer, ved dens N_Ed.
        # Uten en langtidstilstand finnes det ikke, og da er det `None` -- ikke det gamle.
        m_cr = _prestressed_cracking_moment(prestress, theta_c, n_ed)
    # `has_tension: None` betyr «ikke regnet», ikke «ingen strekk» — de to gir ULIKE
    # kontrollsvar lenger nede, og må derfor være skillbare her.
    no_extra = {'d_eff': None, 'as_tension': None, 'd_eff_all': None, 'z_na': None,
                'm_cr': m_cr, 'has_tension': None}

    if n_ed < n_min or n_ed > n_max:
        warning = _warning(
            'axial_out_of_range',
            f'The axial force N_Ed = {n_ed / 1e3:.1f} kN is outside what the cross-section '
            f'can carry: the permitted range is {n_min / 1e3:.1f} kN to {n_max / 1e3:.1f} '
            'kN (compression negative). Increase the cross-section or the reinforcement, '
            'or reduce the load.',
            f'n={n_ed} outside [n_min={n_min}, n_max={n_max}]',
        )
        warning['combo'] = combo['id']
        warning['combo_name'] = combo['name']
        warnings_out.append(warning)
        public = _unsolved_combo(combo, n_ed, m_ed, theta_c, v_ed, shear, False)
        extra = dict(no_extra)
        return public, extra

    if not solve_flexure:
        # Raden er med BARE for skjæret (§10 C2). Bøyeløsningen under koster en full
        # bruddtilstand — og M–κ betaler den på nytt for HVERT κ-punkt, fordi
        # `solver-client.js` kjører én motorrunde per punkt. Med 20+ punkter ville
        # «skjær for alle kombinasjoner» blitt 20+ ganger dyrere enn den er verdt, mens
        # selve skjæret koster mikrosekunder og er allerede regnet over.
        return _unsolved_combo(combo, n_ed, m_ed, theta_c, v_ed, shear, True), dict(no_extra)

    with _Capture() as cap:
        bend = sc.calculate_bending_strength(theta=theta_c, n=n_ed)
    _drain(cap.records, warnings_out)

    # RÅ, i pakkens eget fortegn — se hodekommentarens FORTEGNSREGEL (plan v4 §1.4).
    m_rd_signed = float(bend.m_y)
    eps_a = float(bend.eps_a)
    chi_y = float(bend.chi_y)
    if geom is not None:
        # Pakka regnet i et system der betongens tyngdepunkt ligger i origo (se `_build`);
        # alt herfra -- lagtøyninger, nøytralakse, `eps_a` i svaret -- er i payloadens
        # system, der lagenes `z` står. ε(z) = eps_a' + χ·(z − z_c) = (eps_a' − χ·z_c) + χ·z.
        eps_a = eps_a - chi_y * geom['z_c']
    z_na, x = _neutral_axis(eps_a, chi_y, h, theta_c)
    layers = _layer_state(rebar, eps_a, chi_y, steel, materials)
    eps_s_max = max((l['eps'] for l in layers if l['eps'] is not None), default=None)
    eps_edge = eps_a + chi_y * (-h / 2.0 if _is_hogging(theta_c) else h / 2.0)

    # Strekksettet kan først avgjøres NÅ, og regnes ÉN gang: EC2 9.2.1.1 sin `d` gjelder
    # strekkarmeringen, og hvilke lag som står i strekk ser man i tøyningsplanet ved brudd,
    # ikke i geometrien alene. Herfra tres det samme settet gjennom til bruddformen, `d_eff`,
    # `As_tension` og videre til duktilitet og A_s,min i `_run_inner`.
    # (Dette er IKKE skjærets `A_sl`/`d` — se `_shear_geometry` for hvorfor de to skal
    # være ulike funksjoner.)
    tension = _tension_layers(rebar, layers)
    # FLYTING FOR SPENNLAG (review F1). `_classify` og duktiliteten spoer «flyter
    # strekkarmeringen» med SLAKKarmeringens eps_yd paa TVERRSNITTStoeyningen. For et tau er
    # det feil spoersmaal: det flyter naar den TOTALE toeyningen (eps + eps_0) naar
    # f_pd/E_p. Maalt: N = -1650 kN ga `ductility_ok: True` med sigma_p = 1370 < f_pd = 1426.
    # `eps_yield` er derfor den toeyningen som, sammenliknet med eps_yd, gir samme dom som
    # lagets egen flytekriterium -- for slakke lag er den bare `eps`.
    eps_yield = eps_s_max
    if materials and tension:
        ratios = []
        for st in [l for l in layers if l['eps'] is not None and l['eps'] > 0]:
            mat = materials.get(st['id'])
            if mat is None:
                ratios.append(st['eps'] / eps_yd)
            else:
                ratios.append(st['eps_total'] / float(mat.epsyd))
        eps_yield = max(ratios) * eps_yd if ratios else eps_s_max
    failure_mode = _classify(
        tension, eps_yield, eps_edge, eps_yd, eps_ud, eps_cu, m_rd_signed, m_cr,
    )
    # SPENNTAU SOM RYKER (sak #84). `_classify` ser tverrsnittstoeyningen mot SLAKK-
    # armeringens eps_ud. Et tau ryker paa sin EGEN totale toeyning (eps + eps_0) mot sin
    # egen eps_ud -- ofte lenge foer slakkarmeringen ville gjort det.
    if failure_mode in ('concrete_crushing', 'over_reinforced') and any(
            l.get('prestressed') and l['eps_total'] is not None and l['eps_ud']
            and l['eps_total'] >= l['eps_ud'] * (1 - 1e-3) for l in layers):
        failure_mode = 'steel_rupture'
    d_eff, as_tension, d_eff_all = _effective_depth(rebar, tension, h, theta_c)

    public = {
        'id': combo['id'], 'name': combo['name'],
        'type': combo['type'], 'checked': combo['checked'],
        'N_Ed': _num(n_ed), 'M_Ed': _num(m_ed), 'theta': _num(theta_c),
        'V_Ed': _num(v_ed), 'shear': shear,
        'M_Rd': _num(m_rd_signed), 'utilisation': _num(_utilisation(m_ed, m_rd_signed)),
        # Se `_capacity_opposes_load`. Flagget staar paa raden og ikke bare i
        # `utilisation`, fordi `utilisation = None` alene ikke kan skilles fra «kunne
        # ikke regnes» -- og de to skal foere til hver sin dom.
        'capacity_opposes_load': _capacity_opposes_load(m_rd_signed, theta_c),
        'x': _num(x), 'x_over_d': _num(x / d_eff) if (x is not None and d_eff) else None,
        'eps_a': _num(eps_a), 'chi_y': _num(chi_y),
        'eps_c_top': _num(eps_edge), 'eps_s_max': _num(eps_s_max),
        'failure_mode': failure_mode, 'layers': layers,
        'within_limits': True,
        'flexure_solved': True,
    }
    if geom is not None:
        # Fritt tverrsnitt: tøyningsplanet holdes VANNRETT (θ = 0/π), og for et snitt
        # som ikke er symmetrisk om z-aksen krever det et moment om z-aksen samtidig.
        # Det kastet motoren stille (review av #83). Bare for polygonet, så rektangelets
        # svar er tegn for tegn uendret. Se `LATERAL_MZ_RATIO`.
        public['M_z'] = _num(float(bend.m_z))
    extra = {
        'd_eff': d_eff, 'as_tension': as_tension, 'd_eff_all': d_eff_all, 'z_na': z_na,
        'm_cr': m_cr, 'has_tension': bool(tension), 'eps_yield': eps_yield,
    }
    return public, extra


def _select_governing(combo_results):
    """§4.3 sin regel, håndhevet eksplisitt — IKKE overlatt til hva `max()` måtte finne på.

    1. Bare `within_limits: True` er kandidater.
    2. Størst `utilisation` blant dem.
    3. Uavgjort — OGSÅ når alle er 0, som i den committede fixturen, der `M_Ed = 0` gjør at
       samtlige kombinasjoner starter likt — vinner FØRSTE i rekkefølgen. `>` og ikke `>=`
       under er hele knepet: `best` byttes bare ut ved et STRENGT større tall, så en senere
       kombinasjon med samme utnyttelse aldri fortrenger en tidligere.
    4. Ingen kandidater ⇒ `None`.
    """
    # `and c['checked']` er EKSPLISITT (planens felle 15/§E5) — `within_limits: None`
    # (en ukontrollert SLS-rad) er allerede falsy og ville filtrert seg selv bort her,
    # men implisitt falsy-filtrering er nettopp den slags kobling denne kodebasen
    # skriver kommentarer mot, ikke koden selv.
    candidates = [i for i, c in enumerate(combo_results) if c['within_limits'] and c['checked']]
    if not candidates:
        return None
    best = candidates[0]
    for i in candidates[1:]:
        if (combo_results[i]['utilisation'] or 0.0) > (combo_results[best]['utilisation'] or 0.0):
            best = i
    return best


# ------------------------------------------------------------------ #
# run()
# ------------------------------------------------------------------ #

def _scipy_flavour():
    """`meta.scipy` skal si hva som faktisk regnet tallet, ikke hva vi hadde tenkt.

    Markøren settes av `wasm_stubs.install_stubs()`. Motoren importerer ikke den fila —
    den skal virke også når noen kjører den med ekte scipy på skrivebordet.
    """
    return 'stub' if getattr(sys.modules.get('scipy'), '__csc_stub__', False) else 'real'


def _error(code, message, detail=''):
    return {
        'ok': False,
        'schema': SCHEMA,
        'error': {'code': code, 'message': message, 'detail': str(detail)},
    }


def _capacity_opposes_load(m_rd, theta):
    """Peker kapasiteten MOTSATT VEI av den retningen lasten virker i?

    `calculate_bending_strength(theta, n)` kan for et USYMMETRISK armert snitt med
    aksialkraft gi et moment med motsatt fortegn av det `theta` ber om. Snittet har da
    INGEN kapasitet i lastens retning -- tallet som kommer tilbake er kapasiteten den
    andre veien, og den er irrelevant for lasten som staar paa.

    MAALT foer denne vakten, referansebjelken 300x600 med 3O20 i UNDERKANT og
    aksialstrekk N = +300 kN, stoettemoment (theta = pi):

        M_Ed = +70 kNm  ->  M_Rd = -70,51 kNm,  eta = 0,993,  bending_ok TRUE,
                            all_ok TRUE,  ADVARSLER: INGEN

    En groenn rapport for et snitt uten kapasitet i lastens retning. Uavhengig bevis:
    M-N-omhyllingen har ikke ETT eneste positivt moment ved N = +300 kN, saa straalen fra
    origo mot (+300, +70) krysser den aldri. Terskelen er ~30 kN aksialstrekk; SYMMETRISKE
    snitt rammes aldri, usymmetriske rammes ved strekk og naer `n_min`. Trykkgrenen fanges
    i praksis av `brittle_ok`; strekkgrenen gav ingenting.

    SAMMENLIKNINGEN GAAR MOT `theta`, IKKE MOT FORTEGNET PAA `M_Ed`.

    Det var det foerste forsoeket, og det gav FALSKE POSITIVER paa den gamle
    payload-formen, der `M_Ed` er en STOERRELSE og retningen staar i `theta`:
    `test_engine.py:746` og fixturene bruker den formen, og `M_Ed: +150e6` med
    `theta: 0.0` betyr der feltmoment. `theta` er derimot det
    `calculate_bending_strength` FAKTISK ble kalt med, i begge former, og dermed den
    eneste entydige kilden til hvilken vei lasten virker.

    Feltmoment (theta = 0) skal gi NEGATIV kapasitet, stoettemoment (theta = pi) positiv
    -- `structuralcodes` sin egen konvensjon. Null er ikke en retning; en kapasitet paa
    null haandteres av kalleren.
    """
    if not m_rd:
        return False
    return (m_rd > 0) != _is_hogging(theta)


def _utilisation(m_ed, m_rd):
    """Alltid den VERTIKALE utnyttelsen, M_Ed/M_Rd(N_Ed), i alle tre analysene.

    Radiell λ er et sekundært lastvei-tall og regnes i `charts.js`. Samme snitt og samme
    last skal aldri kunne vise to ulike η i to faner.

    Utnyttelsen staar UROERT naar kapasiteten peker motsatt vei: `abs/abs` er fortsatt
    det formelen gir, og raden baerer `capacity_opposes_load` ved siden av. Det er
    FLAGGET som feller dommen, ikke et manglende tall -- en `None` her ville ikke
    kunnet skilles fra «kunne ikke regnes», og de to skal foere til hver sin dom.
    """
    if not m_ed:
        return 0.0
    if not m_rd:
        return None
    return abs(m_ed) / abs(m_rd)


def _active_row_detail(row):
    """`detail` for `mc_active_not_uls`: hvilken rad som er aktiv, og hvilken type den har."""
    return 'active={0} type={1}'.format(row.get('id'), row.get('type'))


def run(payload: dict, progress=None) -> dict:
    """Kjører én analyse og gir resultatet i §5.2-form. Kaster aldri.

    `progress` er `progress(phase, done, total)` eller `None`. Worker-en sender inn en
    lambda som `postMessage`-er; skrivebordstesten sender `None` eller en liste-appender.

    Sjekken er `callable()` og ikke `is not None`, fordi JS sin `null` kommer inn som et
    `JsNull`-objekt — som verken ER `None` eller kan kalles. Målt under ekte Pyodide:
    `run_json(payload, null)` krasjet med «'JsNull' object is not callable» før dette.
    `null` er den naturlige måten en JS-konsument skriver «ingen framdrift» på, så
    motoren må tåle den.
    """
    if not callable(progress):
        progress = None
    t0 = time.perf_counter()
    try:
        result = _run_inner(payload, progress, t0)
    except PolygonError as exc:
        # Et ugyldig fritt tverrsnitt er et SVAR brukeren skal lese, ikke en krasj: meldingen
        # sier hva som er galt med geometrien, og stacktracen hører ikke hjemme noe sted.
        # Meldingen staar OGSAA foerst i `detail`: `results.js` viser kodetabellens faste
        # tekst for en kjent kode og kaster `message` -- og «hull 2 og 3 overlapper» er
        # nettopp det brukeren trenger aa lese.
        return _error('invalid_geometry', exc.message,
                      exc.message + (f' ({exc.detail})' if exc.detail else ''))
    except PrestressError as exc:
        # Samme grep som for geometrien: en feil i spennlaget (feil fortegn, mangler A_p,
        # sigma_p0 over f_p0,1k) er et svar brukeren skal lese, ikke en krasj.
        return _error('invalid_prestress', exc.message,
                      exc.message + (f' ({exc.detail})' if exc.detail else ''))
    except Exception as exc:  # noqa: BLE001 — en motor som kaster låser UI-et
        return _error(
            type(exc).__name__,
            'The calculation could not be completed. Check the inputs and try again.',
            f'{exc}\n{traceback.format_exc()}',
        )

    # Siste sikring, §5.4. Slår den til, er det en feil i motoren og ikke i inndataen —
    # da skal den oppdages her og ikke som en tom graf hos brukeren.
    try:
        json.dumps(result, allow_nan=False)
    except (ValueError, TypeError) as exc:
        return _error(
            'non_serialisable_result',
            'The calculation produced a value that cannot be passed on. This is a bug '
            'in the module, not in your inputs.',
            exc,
        )
    return result


def _run_inner(payload, progress, t0):
    if int(payload.get('schema', SCHEMA)) != SCHEMA:
        return _error(
            'schema_mismatch',
            f'The payload uses schema version {payload.get("schema")}, the engine '
            f'expects {SCHEMA}.',
            'schema mismatch',
        )

    analysis = payload['analysis']
    if analysis not in ('bending', 'moment_curvature', 'nm_domain'):
        return _error(
            'unknown_analysis',
            f'Unknown analysis type "{analysis}".',
            f'analysis={analysis}',
        )

    opts = payload.get('options', {})
    combos, active_id = _normalise_loads(payload, opts)

    bundle = _prepare(payload, progress)
    section = bundle['section']
    conc = bundle['conc']
    steel = bundle['steel']
    b = bundle['b']
    h = bundle['h']
    sc = section.section_calculator

    rebar = payload['section']['rebar']
    # `section.type` ble sendt fra `payload.js` og lest av INGEN -- null treff i hele
    # motoren foer runde 11. EC2 6.2.1(4) sitt unntak fra minimums-skjaerarmering
    # gjelder plater og deler av mindre betydning, IKKE bjelker (9.2.2(5)), og det
    # skillet kan ikke tas uten aa vite hvilken av delene snittet er.
    section_type = str(payload['section'].get('type') or 'beam')
    as_total = sum(float(l['area']) for l in rebar)
    fctm = float(conc.fctm)
    fyk = float(payload['section']['steel']['fyk'])
    # FRITT TVERRSNITT: `geom` er polygonets egne stoerrelser (`csc_polygon`), `None` for
    # rektangelet. Rektangeluttrykkene staar URØRT -- `0.04 * b * h` og `0.04 * (b * h)` er
    # ikke samme flyttall, og fixturene skal vaere tegn for tegn de samme.
    geom = bundle.get('geom')
    if geom is not None and payload['section'].get('bw') is not None:
        # `b_w` UTEN OEVRE GRENSE ga skjaerkapasitet paa usikker side uten et ord (review
        # av #83): hulldekket med b_w = 1200 (det omskrevne rektangelet, den mest
        # sannsynlige feilinntastingen) fikk V_Rd,c 147,7 kN der stegene gir 45,9 kN.
        # En b_w bredere enn snittet finnes ikke -- det er en FEIL, ikke en advarsel.
        bw_problem = _bw_problem(payload['section']['bw'], b)
        if bw_problem:
            return _error('invalid_bw', bw_problem, bw_problem)
    as_max = 0.04 * b * h if geom is None else 0.04 * geom['area']

    warnings_out = list(_geometry_warnings(payload, bundle))
    geometry_ok = not any(w['code'] == 'bar_outside_section' for w in warnings_out)

    # SLS (spec §4): `result.sls` finnes BARE naar payloaden har et `sls`-objekt OG minst
    # én kombinasjon er `characteristic`/`quasi_permanent`. Uten det skal `result` vaere
    # BIT FOR BIT som uten dette kapittelet (AC9) -- derfor `sls_result = None` og en
    # betinget noekkel paa `common` (under), ikke `common['sls'] = None` alltid.
    sls_cfg = payload.get('sls')
    sls_result = None
    # BRUKSGRENSEN ER IKKE TILGJENGELIG FOR ET FRITT TVERRSNITT. `csc_sls` er bygget paa
    # et rektangel fra bunnen av: det lineaer-elastiske snittet integrerer `b·x` i lukket
    # form, og `h_c,eff`/`A_c,eff` i lign. 7.10 forutsetter en strekksone med bredde `b`.
    # Aa mate den med det omskrevne rektangelet ville regnet et hulldekke som massivt --
    # en rissvidde for et snitt som ikke finnes, uten feilmelding. Kontrollen blir derfor
    # UBESVART med grunnen i klartekst (`sls_ok: None` under), ikke stille utelatt.
    sls_unavailable = False
    # FORSPENNING (sak #84): `csc_sls` kjenner ikke initialtoeyning -- et spenntau ville
    # blitt regnet som slakk armering uten forspenning, og rissvidden for et snitt som i
    # virkeligheten staar i trykk. Bruksgrensen er derfor ubesvart ogsaa for rektangelet
    # naar det finnes et spennlag; stegspenningene i `result.prestress` er svaret i stedet.
    layer_materials = bundle.get('layer_materials')
    ps_stages = bundle.get('prestress')
    if sls_cfg is not None and layer_materials and any(
        c['type'] in ('characteristic', 'quasi_permanent') for c in combos
    ):
        sls_unavailable = 'prestress'
        warnings_out.append(_warning(
            'sls_not_available_prestress',
            'The serviceability checks (stress limits and crack width) are not available '
            'for a prestressed section. The concrete and tendon stresses for each '
            'characteristic and quasi-permanent combination are given in the prestress '
            'stage table instead (stage "loaded"); they are facts, not checks against a '
            'limit.',
            'prestressed layer present; csc_sls has no initial strain',
            severity='warning',
        ))
    elif sls_cfg is not None and any(
        c['type'] in ('characteristic', 'quasi_permanent') for c in combos
    ):
        if geom is None:
            sls_result = _compute_sls(payload, sls_cfg, combos, bundle, warnings_out)
        else:
            sls_unavailable = True
            warnings_out.append(_warning(
                'sls_not_available_custom_section',
                'Serviceability checks (stresses and crack width) are not available for a '
                'custom cross-section. They assume a rectangular section, and computing them '
                'with the bounding box would treat holes and voids as solid concrete. The '
                'characteristic and quasi-permanent combinations have NOT been checked.',
                'section.shape=polygon; csc_sls integrates b*x in closed form',
                severity='warning',
            ))

    # Aksialsjekken skjer PER KOMBINASJON inne i `_solve_combo` (§4.4), ikke lenger som ett
    # globalt forhåndssjekk som velter hele kjøringen. `check_axial_load` ville ellers
    # kastet en rå engelsk ValueError fra innsiden av hver eneste kapasitetsberegning.
    n_min = float(sc.n_min)
    n_max = float(sc.n_max)

    # `shear_ctx` er `None` uten `section.shear` i payloaden — alle eksisterende fixturer
    # (før v4) mangler feltet, og skal fortsatt kjøre uendret uten en skjærblokk (§10 D1).
    shear_cfg = payload['section'].get('shear')
    shear_ctx = None
    if shear_cfg:
        if geom is None:
            bw_shear = b
            ac_shear = b * h
        else:
            # `b_w` er STEGBREDDEN (EC2 6.2.2/6.2.3), og den kan ikke leses av et vilkaarlig
            # polygon -- for et hulldekke er den summen av stegene i det smaleste snittet,
            # for en T stegets bredde. Den maa derfor gis eksplisitt. Mangler den, svarer
            # skjaer «ikke regnet» med grunn, og regner ALDRI med det omskrevne rektangelet.
            raw_bw = payload['section'].get('bw')
            bw_shear = float(raw_bw) if raw_bw is not None and float(raw_bw) > 0 else None
            ac_shear = geom['area']
        shear_ctx = {
            'bw': bw_shear, 'fck': float(conc.fck), 'fcd': float(conc.fcd()),
            'ac': ac_shear, 'gamma_s': float(steel.gamma_s), 'cfg': shear_cfg,
        }

    law_c = payload['section']['concrete']['law']
    eps_c_name, eps_cu_name = _STRAIN_LIMITS.get(law_c, ('eps_c2', 'eps_cu2'))
    eps_c = float(getattr(conc, eps_c_name))
    eps_cu = float(getattr(conc, eps_cu_name))
    eps_yd = float(steel.epsyd)
    eps_ud = float(steel.epsud())

    # Kombinasjonsløkka går over ALLE radene i alle tre analysene (§10 C2). Skjær er rent
    # geometrisk — `_shear_result` leser bare `bw`, `A_sl`/`d`, kombinasjonens fortegn på
    # `M_Ed`, `N_Ed`, `V_Ed` og materialene, ALDRI et tøyningsplan — så det har et svar for
    # enhver rad uten at bruddtilstanden er løst. Løste M–κ som før bare den aktive raden,
    # kunne `shear_governing` per definisjon aldri peke på noen annen enn den aktive, og
    # skjærtallene ble dermed avhengige av HVILKEN analyse brukeren tilfeldigvis kjørte.
    # Det er nettopp det skjær ikke skal være.
    #
    # BØYNINGEN løses derimot fortsatt bare for den aktive raden i M–κ (`solve_flexure`):
    # `solver-client.js` kjører én motorrunde per κ-punkt, så alt løkka gjør her betales
    # 20+ ganger per kurve. Skjær tåler det (mikrosekunder), en bruddtilstand gjør det ikke.
    #
    # Framdrift: løkka er den ENESTE skriveren av 'solve'-fasen — men bare for bøying og
    # M–N. M–κ har sin egen, indre skriver i `_moment_curvature` (§4.5), og to skrivere til
    # samme fase ville vært en felle, ikke en funksjon; derfor tier løkka for M–κ.
    is_mc = analysis == 'moment_curvature'
    emit_solve_progress = progress is not None and not is_mc
    # Den aktive radens indeks må stå FØR løkka: det er den ene raden M–κ løser bøyning for.
    # Reserven `0` er samme regel som `_normalise_loads` bruker når `active` ikke finnes.
    active_index = next((i for i, c in enumerate(combos) if c['id'] == active_id), 0)
    combo_results = []
    combo_extras = []
    n_combos = len(combos)
    for i, combo in enumerate(combos):
        if emit_solve_progress:
            progress('solve', i, n_combos)
        if not combo['checked']:
            # En `characteristic`/`quasi_permanent`-rad skal ALDRI
            # bruddgrense-kontrolleres. Den ER regnet, men i `_compute_sls`, mot
            # EC2 7.2/7.3.4 og med lineaer-elastiske lover -- her har den ingen
            # kapasitet aa sammenlikne seg med.
            # `shear=None` er kjernen: uten den kunne raden blitt `shear_governing`
            # (report.js, fet skrift) og alene satt `shear_ok: false` for en
            # tilstand ingen bruddgrensekontroll faktisk har rørt (planens felle 1).
            combo_results.append(_unsolved_combo(
                combo, combo['N_Ed'], combo['M_Ed'], combo['theta'],
                float(combo.get('V_Ed', 0.0) or 0.0), None, None,
            ))
            combo_extras.append({'d_eff': None, 'as_tension': None, 'd_eff_all': None,
                                  'z_na': None, 'm_cr': None, 'has_tension': None})
            continue
        public, extra = _solve_combo(
            combo, sc, rebar, steel, b, h, fctm, eps_yd, eps_ud, eps_cu, n_min, n_max,
            shear_ctx, warnings_out,
            solve_flexure=(not is_mc or i == active_index), geom=geom,
            materials=layer_materials, prestress=ps_stages,
        )
        combo_results.append(public)
        combo_extras.append(extra)
    if emit_solve_progress:
        progress('solve', n_combos, n_combos)

    lateral_ratio = None
    if geom is not None:
        lateral, lateral_ratio = _lateral_restraint_warning(combo_results)
        if lateral is not None:
            warnings_out.append(lateral)

    if is_mc:
        # KURVEN regnes for DEN AKTIVE kombinasjonen alene (§4.3): `chi_plan` er bare
        # meningsfullt for én kombinasjon om gangen (§3.7), og alt M–κ-blokka ellers speiler
        # (θ, N_Ed, M_Rd, `section_props`) hører til nettopp den raden. Derfor er den aktive
        # raden også `ref` her, og ikke den med størst utnyttelse — ellers ville
        # overskriftens retning og kurven beskrevet to forskjellige kombinasjoner.
        # `fallback_index` MÅ av samme grunn være den aktive raden og ikke rad 0: de andre
        # radene har ingen bøyeløsning (`solve_flexure=False`), så `_moment_curvature` og
        # `_compression_zone_warning` ville fått `M_Rd = None` i hendene.
        #
        # STEG 2: dette lener seg på at `active_index` peker på en KONTROLLERT (uls) rad.
        # Det garanteres av `enforceActiveCombo` i store.js (js-siden) — finnes en
        # uls-rad, kan `activeCombo` aldri stå på en SLS-rad. Motoren her stoler på den
        # garantien i stedet for å gjenoppfinne den: er den brutt (et API-kall utenom
        # store.js), er det en feil i kalleren, ikke noe engine.py skal late som ikke skjedde.
        fallback_index = active_index
        governing_index = (
            active_index if combo_results[active_index]['within_limits'] else None
        )
    else:
        # STEG 2 (§E5, sikkerhetskritisk): FØRSTE KONTROLLERTE rad, ikke rad 0. Er rad 0
        # en SLS-rad, blir `d_eff = None` der ⇒ `as_min = None` ⇒ `as_min_ok = None` —
        # riktignok `None` og ikke en stille `True` (den feilen er lukket av runde 6), men
        # `ref` ville likevel pekt på feil rad og gjort `brittle_ok`/`ductility_ok`
        # ubesvart uten grunn, selv når en fullt gyldig uls-rad finnes lenger ned i lista.
        fallback_index = next((i for i, c in enumerate(combo_results) if c['checked']), 0)
        governing_index = _select_governing(combo_results)

    # Skjær har sitt EGET, uavhengige governing-valg (§4.3) — en rad med stor `V_Ed` og
    # lite `M_Ed` kan styre skjær uten å være i nærheten av å styre bøying. Etter at løkka
    # ble felles er dette valget det samme i alle tre analysene, som det skal være.
    shear_governing_id = _select_shear_governing(combo_results)

    # §4.3 regel 4: ingen kandidater ⇒ `governing: null`, og toppnivåfeltene speiler i
    # stedet reserveraden, slik at figurer og tabeller har noe å vise. Reserven er den
    # FØRSTE kombinasjonen for bøying og M–N, men den AKTIVE for M–κ — der er det den
    # aktive raden blokka handler om, også når den ligger utenfor [n_min, n_max].
    has_candidate = governing_index is not None
    ref_index = governing_index if has_candidate else fallback_index
    ref = combo_results[ref_index]
    ref_extra = combo_extras[ref_index]
    governing_id = ref['id'] if has_candidate else None

    d_eff = ref_extra['d_eff']
    as_tension = ref_extra['as_tension']
    d_eff_all = ref_extra['d_eff_all']
    m_cr = ref_extra['m_cr']
    has_tension = ref_extra['has_tension']

    # A_s,min etter EC2 9.2.1.1 regnes HER og ikke via `ec2_2004.As_min` — den funksjonen
    # har signaturen As_min(A_ct, sigma_s, fct_eff, k, kc) og er rissviddeminimumet etter
    # 7.3.2, et helt annet krav. Bøyeminimumet finnes ikke i pakka. Den bruker GOVERNING
    # sin `d_eff` (§4.3) — de andre kombinasjonenes tøyningsplan er ikke det UI og rapport
    # viser fram.
    # FRITT TVERRSNITT: `b_t` er strekksonens middelbredde, og den er ikke ett tall for et
    # polygon -- den avhenger av hvor nøytralaksen ligger, og for en opp-ned T er den
    # flensen, ikke steget. Vi gjetter ikke: A_s,min blir UBESVART med grunn.
    if geom is None:
        as_min = max(0.26 * fctm / fyk * b * d_eff, 0.0013 * b * d_eff) if d_eff else None
    else:
        as_min = None

    if ref['within_limits']:
        cz = _compression_zone_warning(
            payload, bundle, ref['eps_a'], ref['chi_y'], ref_extra['z_na'],
        )
        if cz is not None:
            warnings_out.append(cz)

    # ---------------------------------------------------------------- #
    # Kontrollene — TREVERDIGE (plan runde 6 §1.1)
    # ---------------------------------------------------------------- #
    # `True` = kravet gjelder og er oppfylt. `False` = kravet gjelder og er ikke oppfylt.
    # `None` = motoren kan ikke hevde noen av delene, enten fordi klausulen ikke gjelder
    # denne tilstanden eller fordi tilstanden aldri ble regnet. Grunnen til `None` ligger
    # ALLTID i `warnings` (`assessment_incomplete`), aldri i kontrollverdien.
    #
    # Det gamle `bool(as_min is None or …)` og `bool(eps_s_max is not None and …)` sto ved
    # siden av hverandre med to MOTSATTE konvensjoner for det samme ukjente: den ene lot
    # ukjent bli bestått, den andre lot ukjent bli et påstått brudd. Begge var feil. Målt
    # på referansebjelken som støttemoment med N = −500 kN ga de til sammen «A_s,min OK med
    # 42× margin» og «over-reinforced» for et snitt uten ett eneste jern på strekksiden.
    #
    # `null_reasons` samles opp mens kontrollene avgjøres, slik at grunnen skrives ned DER
    # den er kjent og ikke rekonstrueres etterpå av den som formulerer advarselen.
    eps_s_max = ref['eps_s_max']
    null_reasons = {}

    # DUKTILITET spør om STREKKarmeringen flyter ved brudd. Finnes det ingen strekkarmering,
    # finnes ikke spørsmålet — og `eps_s_max` er da ikke en strekktøyning i det hele tatt,
    # bare den minst negative trykktøyningen. Er strekksettet derimot ikke tomt, ER
    # `eps_s_max` lik maks over strekksettet (maksimum over alle lag oppnås nødvendigvis i
    # et lag med ε > 0), så feltet beholder sin betydning uendret og leses her direkte.
    if has_tension is None:
        ductility_ok = None
        null_reasons['ductility_ok'] = (
            'no failure state was computed for the governing load combination'
        )
    elif not has_tension:
        ductility_ok = None
        null_reasons['ductility_ok'] = (
            'no reinforcement layer is in tension at failure, so there is no tensile '
            'strain to compare with ε_yd'
        )
    else:
        # `eps_yield` finnes bare naar et lag er forspent (review F1, se `_solve_combo`):
        # tau maales med total toeyning mot sin egen f_pd/E_p. Ellers er den `eps_s_max`.
        eps_y = ref_extra.get('eps_yield')
        ductility_ok = bool((eps_s_max if eps_y is None else eps_y) >= eps_yd)

    # A_s,min sammenliknes mot `As_tension`, ikke mot `As_total`: kravet gjelder armeringen
    # på strekksiden, og `rho` rett nedenfor har brukt samme teller i flere runder allerede
    # med den samme begrunnelsen — teller og nevner må gjelde den samme armeringen.
    # `as_min` er `None` nøyaktig når `d_eff` er det, altså når strekksettet er tomt eller
    # bruddtilstanden aldri ble regnet. Da er surrogatet A_s,min ∝ d ikke definert.
    if as_min is None and geom is not None:
        as_min_ok = None
        null_reasons['as_min_ok'] = (
            'A_s,min is not available for a custom cross-section: the mean width of the '
            'tension zone b_t in A_s,min = 0.26·f_ctm/f_yk·b_t·d is not a single number for '
            'an arbitrary polygon, and the bounding-box width would overstate it'
        )
    elif as_min is None:
        as_min_ok = None
        null_reasons['as_min_ok'] = (
            'the effective depth d is undefined — no reinforcement is in tension at '
            'failure, so A_s,min = 0.26·f_ctm/f_yk·b_t·d cannot be formed'
        )
    else:
        as_min_ok = bool(as_tension >= as_min)

    as_max_ok = bool(as_total <= as_max)
    # `axial_ok` er sant BARE hvis samtlige KONTROLLERTE kombinasjoner ligger innenfor
    # (§4.4). Filteret `c['checked']` er IKKE valgfritt (planens felle 6/§E5): uten det
    # slipper `within_limits: None` (en SLS-rad) gjennom `all()` som `False` — Python
    # regner `all([None])` som usant — og motoren ville påstått at aksialkraften er
    # utenfor området på grunn av en rad ingen aksialsjekk faktisk har rørt.
    axial_ok = all(c['within_limits'] for c in combo_results if c['checked'])

    # BØYEKONTROLLEN, som manglet helt: `_utilisation` regnet tallet og ingen leste det.
    # Målt på referansebjelken med M_Ed = −500 kNm mot M_Rd = −215,0 kNm ga motoren
    # η = 2,33 og «Overall assessment: OK» uten en eneste advarsel.
    #
    # DEFINISJONSMENGDEN er radene som er BÅDE innenfor `[n_min, n_max]` og faktisk løst.
    # Ikke bare governing: i M–κ løses bare den aktive raden, og de uløste må falle UT av
    # mengden i stedet for å telles som bestått. Er mengden tom, er kontrollen ubesvart.
    #
    # TERSKELEN er nøyaktig `η ≤ 1,0`, uten toleranse. Det er ikke en smaksak:
    # `results.js` har `UTILISATION_THRESHOLDS.over = 1.0` og bruker strengt `x > 1.0` til
    # den røde pilla. En slakk på 1e-6 her ville gitt η = 1,0000005 med rød pille «Capacity
    # exceeded» ved siden av en grønn kontrollrad «OK» — nøyaktig den selvmotsigelsen
    # tabellen finnes for å hindre.
    # `and c['checked']` (§E5, planens felle 6-typen): en SLS-rad har `flexure_solved:
    # False` allerede (§E4 hopper over bruddløsningen), så filteret ville i praksis
    # virket uten det — men implisitt kobling er den sviktformen denne kodebasen
    # skriver kommentarer mot, ikke koden selv.
    bending_rows = [c for c in combo_results
                    if c['within_limits'] and c['flexure_solved'] and c['checked']]
    over_utilised = [c for c in bending_rows
                      if c['utilisation'] is not None and c['utilisation'] > 1.0]
    # Kapasiteten peker motsatt vei av lasten -- snittet baerer ikke i det hele tatt i
    # den retningen. Det er et BRUDD, ikke en ubesvart kontroll, og skal derfor gi
    # `False` og ikke `None`: «kan ikke gaa god for» ville vaert for mildt for et snitt
    # der kapasiteten i lastens retning er null.
    opposed = [c for c in bending_rows if c.get('capacity_opposes_load')]

    # PER RAD, AV DE SAMME MENGDENE. Seksjon 6 kan vise EN valgt lastkombinasjon
    # i stedet for envelopen, og trenger da et svar paa «holder DENNE raden».
    #
    # Svaret hoerer hjemme her og ikke i visningslaget: terskelen er `eta <= 1,0`
    # UTEN toleranse (se begrunnelsen over `over_utilised`), og
    # definisjonsmengden er `within_limits and flexure_solved and checked`. Begge
    # er valg med en historie. En kopi av dem i `results.js` ville vaert to
    # kilder til den samme dommen, og den ene ville sakket etter.
    #
    # Det er altsaa INGEN ny regel her -- bare en merkelapp paa `bending_rows`,
    # `over_utilised` og `opposed`, som alle er regnet ferdig over.
    _scope_ids = {c['id'] for c in bending_rows}
    _bad_ids = {c['id'] for c in over_utilised} | {c['id'] for c in opposed}
    for c in combo_results:
        if c['id'] not in _scope_ids or c['utilisation'] is None:
            # Utenfor definisjonsmengden, eller uten et tall aa maale mot: UBESVART.
            # `False` ville paastaatt et brudd ingen har regnet, og `True` ville
            # vaert den «bestaatt uten aa ha regnet noe» kodebasen har lukket
            # tre ganger foer.
            c['bending_ok'] = None
        else:
            c['bending_ok'] = c['id'] not in _bad_ids

    if opposed:
        bending_ok = False
        worst = opposed[0]
        warnings_out.append(_warning(
            'capacity_opposite_direction',
            f'Load combination "{worst["id"]}" acts in one direction while the computed '
            f'resistance acts in the other: M_Ed = {worst["M_Ed"] / 1e6:.1f} kNm against '
            f'M_Rd = {worst["M_Rd"] / 1e6:.1f} kNm. The section has no bending resistance '
            'in the direction of this load — add reinforcement on the tension face.',
            ', '.join(f'{c["id"]}: M_Ed={c["M_Ed"]}, M_Rd={c["M_Rd"]}, N_Ed={c["N_Ed"]}'
                      for c in opposed),
            severity='error',
        ))
    elif over_utilised:
        bending_ok = False
    elif not bending_rows:
        bending_ok = None
        null_reasons['bending_ok'] = (
            'no load combination has both an axial force within [N_min, N_max] and a '
            'computed failure state'
        )
    elif any(c['utilisation'] is None for c in bending_rows):
        bending_ok = None
        null_reasons['bending_ok'] = (
            'the bending resistance is zero for at least one combination, so the '
            'utilisation M_Ed/M_Rd is not a number'
        )
    else:
        bending_ok = True

    # SPRØBRUDD: `|M_Rd| ≥ M_cr`. Dette er det fysiske kriteriet EC2 9.2.1.1 er et forenklet
    # surrogat FOR, og 9.2.1.1(1) sier selv at et snitt under A_s,min «should be considered
    # as unreinforced». Kontrollen trengs ved siden av A_s,min fordi surrogatet degenererer
    # nettopp der `d` gjør det: i støttemomentet med bare underkantarmering er A_s,min
    # 22,6 mm² mot 942 mm² armering — bestått med 42× margin — mens M_Rd = 6,4 kNm ligger
    # under M_cr = 52,1 kNm. Snittet går i stykker i det øyeblikket det risser.
    #
    # Den leser GOVERNING sin `M_Rd` og `M_cr`, samme rad som `d_eff`, `As_min` og `rho`,
    # og samme `M_cr` som `section_props` viser — ett tall, én kilde, én rad. Kontrollen
    # dekker dermed ikke en ikke-styrende kombinasjon med en annen `N_Ed`.
    if ref['M_Rd'] is None:
        brittle_ok = None
        null_reasons['brittle_ok'] = (
            'no bending resistance was computed for the governing load combination'
        )
    elif m_cr is None and layer_materials:
        # FORSPENT SNITT UTEN LANGTIDSTILSTAND (review B1): rissmomentet MED forspenning
        # finnes ikke, og det uten forspenning er feil tall. Ubesvart, ikke bestaatt.
        brittle_ok = None
        null_reasons['brittle_ok'] = (
            'the cracking moment of a prestressed section depends on the prestress after '
            'losses, and the long-term state is not available for this section ('
            + (ps_stages.unavailable[0] if ps_stages is not None and ps_stages.unavailable
               else 'no prestress stage data')
            + '), so M_Rd cannot be compared with M_cr'
        )
    else:
        # MATERIALNIVAAET MAA VAERE DET SAMME PAA BEGGE SIDER.
        #
        # EC2 9.2.1.1 utleder A_s,min med KARAKTERISTISK flytespenning:
        #   A_s,min = 0,26 * f_ctm / f_yk * b_t * d
        # mens `M_Rd` er en DIMENSJONERENDE kapasitet og baerer gamma_s = 1,15.
        # Sammenliknes de to raatt, blir kontrollen systematisk 1,15 ganger strengere
        # enn den A_s,min-kalibreringen den skal speile — og da underkjenner den snitt
        # som oppfyller EC2 eksakt.
        #
        # MAALT, plate 1000 x h armert NOEYAKTIG til A_s,min (altsaa as_min_ok = True):
        #   h = 200  d/h = 0,795   M_Rd/M_cr = 0,903   <-- ville feilet
        #   h = 300  d/h = 0,863               1,065
        #   h = 600  d/h = 0,925               1,223
        # Forholdet skalerer som (d/h)^2, fordi M_Rd ~ A_s,min*f_yd*z ~ d^2 mens
        # M_cr ~ h^2. Bjelker ligger paa d/h ~ 0,87-0,92 og gikk klar; plater ligger paa
        # 0,73-0,80 og gjorde det ikke. Feilen ville altsaa rammet nettopp plater, og
        # bare dem — den vanskeligste sorten aa oppdage.
        #
        # 0,903 * 1,15 = 1,038. Faktoren som manglet ER gamma_s, ikke en justering.
        # Vi loefter derfor kapasiteten til karakteristisk nivaa i sammenlikningen.
        # Brukerens tilfelle bestaar fortsatt ikke: 6,4 / 52,1 = 0,123, og 0,141 med
        # gamma_s — et snitt uten strekkarmering blir ikke reddet av et materialnivaa.
        gamma_s = float(steel.gamma_s) or 1.15
        brittle_ok = bool(abs(ref['M_Rd']) * gamma_s >= m_cr)

    # ADVARSLER: en advarsel legges BARE når den tilhørende kontrollen er `False`, aldri på
    # `None`. `if not ok` ville slått til på begge — og gjorde det: `ductility_limit` trykte
    # ordrett «eps_s_max=None < eps_yd=0.00217» ut i rapporten, en påstand om et bruddplan
    # som aldri ble regnet. Ingen advarsel skal sitere et tall som ikke finnes; testen
    # `test_no_warning_quotes_a_value_that_was_never_computed` håndhever det.
    if as_min_ok is False:
        warnings_out.append(_warning(
            'as_min_not_met',
            f'The tension reinforcement area {as_tension:.0f} mm² is less than the '
            f'minimum reinforcement {as_min:.0f} mm² per EC2 9.2.1.1.',
            f'As_tension={as_tension} < As_min={as_min}',
            severity='error',
        ))
    if as_max_ok is False:
        warnings_out.append(_warning(
            'as_max_exceeded',
            f'The reinforcement area {as_total:.0f} mm² exceeds the maximum reinforcement '
            f'{as_max:.0f} mm² (0.04·A_c) per EC2 9.2.1.1.',
            f'As={as_total} > As_max={as_max}',
            severity='error',
        ))
    if ductility_ok is False:
        warnings_out.append(_warning(
            'ductility_limit',
            'The reinforcement does not yield at failure — the cross-section is '
            'over-reinforced and will fail without warning. Increase the cross-section or '
            'reduce the reinforcement.',
            f'eps_s_max={eps_s_max} < eps_yd={eps_yd}',
        ))
    # `over_utilised` og IKKE `bending_ok is False`. De to var det samme helt til
    # `capacity_opposes_load` kom til: den setter ogsaa `bending_ok = False`, men har
    # sin EGEN advarsel (`capacity_opposite_direction`) og ingen utnyttelse aa rangere
    # etter -- `max()` over en tom liste kastet. Betingelsen skal spoerre om det den
    # faktisk handler om.
    if over_utilised:
        # ÉN advarsel som navngir den verste raden, ikke én per rad. `axial_out_of_range`
        # legger én per kombinasjon fordi hver av dem har sin egen grunn til å ligge
        # utenfor; her er grunnen den samme for alle, og en liste med ti like meldinger
        # ville skjult de andre advarslene i stedet for å opplyse. Antallet står i `detail`.
        worst = max(over_utilised, key=lambda c: c['utilisation'])
        warning = _warning(
            'bending_capacity_exceeded',
            f'The design moment exceeds the bending resistance: M_Ed = '
            f'{worst["M_Ed"] / 1e6:.1f} kNm against M_Rd = {worst["M_Rd"] / 1e6:.1f} kNm, '
            f'utilisation {worst["utilisation"]:.3f}. Increase the cross-section or the '
            'reinforcement, or reduce the load.',
            f'M_Ed={worst["M_Ed"]}, M_Rd={worst["M_Rd"]}, '
            f'utilisation={worst["utilisation"]} > 1.0 '
            f'({len(over_utilised)} of {len(bending_rows)} combinations)',
            severity='error',
        )
        # Samme merking som `axial_out_of_range` (§4.4): uten `combo` kaster `results.js`
        # sin kodetabell motorens egen `message`, og hvilken rad det gjelder forsvinner.
        warning['combo'] = worst['id']
        warning['combo_name'] = worst['name']
        warnings_out.append(warning)
    if brittle_ok is False:
        warnings_out.append(_warning(
            'brittle_failure_risk',
            f'The bending resistance {abs(ref["M_Rd"]) / 1e6:.1f} kNm is below the '
            f'cracking moment {m_cr / 1e6:.1f} kNm. The cross-section fails the moment it '
            'cracks, without warning — EC2 9.2.1.1(1) treats such a section as '
            'unreinforced. Add reinforcement on the tension side.',
            f'|M_Rd|={abs(ref["M_Rd"])} < M_cr={m_cr}',
            severity='error',
        ))

    # Skjærkontrollene (§4.3) er UAVHENGIGE av `within_limits`/`governing_index` — de leser
    # `combo_results[i]['shear']` direkte, som finnes for enhver kombinasjon (§4.1b).
    # `asw_s`/`asw_s_min` avhenger bare av `bw`/`fywk`/bøylene, ikke av lasten, og er derfor
    # samme tall for alle evaluerte kombinasjoner — det holder å lese det første.
    # `c['checked'] and` er EKSPLISITT (§E5): en ukontrollert rad har `shear: None`
    # (§E4), som allerede ville filtrert seg bort — men filteret her skal si det med
    # ord, ikke stole på at en annen kodelinje tilfeldigvis satte feltet til noe falsy.
    evaluated_shear = [c['shear'] for c in combo_results
                        if c['checked'] and c.get('shear') and c['shear'].get('evaluated')]
    stirrups_cfg = (shear_ctx['cfg'].get('stirrups') or []) if shear_ctx else []
    # RADER SOM HAR EN SKJAERKRAFT MEN IKKE BLE REGNET (runde 11).
    #
    # `_shear_row` returnerer `evaluated: False` naar `d` mangler -- f.eks. et
    # stoettemoment paa en bjelke uten toppjern, der det ikke finnes noen strekkside aa
    # maale `d` fra. Det er riktig aa la vaere aa regne. Men `shear_ok` falt da tilbake
    # paa `True`, og MAALT gav referansebjelken med `V_Ed = 900 kN`:
    #
    #     shear: evaluated=False, V_Rd=None, d=None
    #     checks.shear_ok = TRUE,  advarsler: ingen skjaeradvarsel i det hele tatt
    #
    # Det er samme feilform runde 6 lukket for `as_min_ok` og `ductility_ok`: en
    # kontroll som svarer BESTAATT uten aa ha regnet noe. `None` er det aerlige svaret,
    # og `null_reasons` baerer grunnen videre til `assessment_incomplete`.
    unevaluated_with_load = [
        c for c in combo_results
        if c['checked'] and c.get('shear') and not c['shear'].get('evaluated')
        and (c['shear'].get('V_Ed') or 0.0) > 0.0
    ]
    # PER RAD, samme predikat som `all(...)` under bruker. Skrevet ut EN gang og
    # brukt begge steder, slik at envelope-dommen og radens egen dom ikke kan
    # komme i utakt.
    def _row_shear_ok(combo):
        sh = combo.get('shear')
        if not sh:
            # Ingen skjaerblokk i det hele tatt: ingenting aa kontrollere.
            return True
        if not sh.get('evaluated'):
            # Ikke regnet. Har raden last, er det ubesvart; har den det ikke,
            # er det ingenting aa svare paa.
            return None if (sh.get('V_Ed') or 0.0) > 0.0 and combo.get('checked') else True
        return sh['V_Rd'] is None or sh['V_Ed'] <= sh['V_Rd']

    for c in combo_results:
        c['shear_ok'] = _row_shear_ok(c)

    if evaluated_shear:
        shear_ok = all(s['V_Rd'] is None or s['V_Ed'] <= s['V_Rd'] for s in evaluated_shear)
        if unevaluated_with_load and shear_ok:
            # Noen rader gikk bra, andre ble ikke regnet: da kan vi ikke gaa god for
            # snittet, men vi skal heller ikke paastaa brudd. `False` fra en regnet rad
            # blir staaende -- et maalt brudd er sterkere enn en manglende maaling.
            shear_ok = None
    elif unevaluated_with_load:
        shear_ok = None
    else:
        # Ingen rad hadde skjaerkraft i det hele tatt. Da er det ingenting aa kontrollere,
        # og `True` er riktig -- ikke «ubesvart».
        shear_ok = True

    if shear_ok is None:
        ids = ', '.join(c['id'] for c in unevaluated_with_load)
        if any(c['shear'].get('reason') == 'bw_missing' for c in unevaluated_with_load):
            null_reasons['shear_ok'] = (
                f'the shear resistance could not be evaluated for load combination(s) '
                f'{ids}: a custom cross-section needs the web width b_w to be given '
                'explicitly — it cannot be read from the polygon'
            )
        else:
            null_reasons['shear_ok'] = (
                f'the shear resistance could not be evaluated for load combination(s) '
                f'{ids}: there is no reinforcement on the tension side to measure the '
                'effective depth d from'
            )

    rows_mode = bool(stirrups_cfg) and _stirrup_rows_mode(stirrups_cfg)
    # `s_t,max`-kontrollen (9.2.2(8)) finnes bare når payloaden bærer beinposisjoner.
    # Uten `leg_y` (gammel payload) regnes det som før — ingen ny nøkkel i `checks`.
    has_leg_y = rows_mode and any(st.get('leg_y') is not None for st in stirrups_cfg)
    stirrup_transverse_spacing_ok = None
    # EC2 9.2.2(4) — bare i radmodus, slik at en gammel payload har nøyaktig de samme
    # nøklene i `checks` som før.
    stirrup_link_share_ok = None
    if rows_mode:
        warnings_out.extend(_stirrup_payload_warnings(stirrups_cfg))
    if stirrups_cfg and evaluated_shear:
        if rows_mode:
            # Kraftekvivalent (v6-spec §3.2) og PER KOMBINASJON: hvilke rader som telles
            # avhenger av `s_l,max = 0,75·d`, og `d` følger momentets fortegn.
            if any(s['asw_s_fywk_min'] is None for s in evaluated_shear):
                # Ingen rad har noen f_ywk: minstekravet er ikke regnet, og «bestått»
                # ville vært en påstand uten dekning (MÅLT før: `True` med A_sw/s = 0).
                asw_min_ok = None
                null_reasons['asw_min_ok'] = (
                    'no stirrup row has a yield strength f_ywk, so the minimum shear '
                    'reinforcement (EC2 9.2.2(5)) could not be compared'
                )
            else:
                asw_min_ok = all(s['asw_s_fywk'] >= s['asw_s_fywk_min']
                                 for s in evaluated_shear)
        else:
            asw_s_min_ref = evaluated_shear[0]['asw_s_min']
            asw_min_ok = bool(asw_s_min_ref is None
                              or evaluated_shear[0]['asw_s'] >= asw_s_min_ref)
        min_sl_max = min(
            (s['sl_max'] for s in evaluated_shear if s['sl_max'] is not None), default=None,
        )
        if rows_mode:
            # RADMODUS (v6, gjennomgangsrunde): sann når HVER TELLENDE rad oppfyller
            # s_l,max i hver kombinasjon. En rad som er holdt utenfor `V_Rd,s` fordi den
            # står for glissent, er ikke skjærarmering i beregningen — den har sin egen
            # advarsel (`stirrup_row_ignored_spacing`), men feiler ikke detaljeringen
            # til de radene som faktisk bærer. Oppfyller INGEN brukbar rad kravet, telles
            # alle, og kontrollen feiler som før.
            stirrup_spacing_ok = all(
                r['sl_ok'] for s in evaluated_shear for r in (s.get('rows') or [])
                if r['counted']
            )
        else:
            # Én rad, gammel form: uendret predikat (fixturene).
            stirrup_spacing_ok = bool(
                min_sl_max is None
                or all(float(st['spacing']) <= min_sl_max for st in stirrups_cfg)
            )
        if rows_mode:
            warnings_out.extend(_stirrup_row_warnings(evaluated_shear, stirrups_cfg,
                                                      stirrup_spacing_ok, min_sl_max,
                                                      asw_min_ok))
            stirrup_link_share_ok = _link_share_check(evaluated_shear, warnings_out)
            if stirrup_link_share_ok is None:
                null_reasons['stirrup_link_share_ok'] = (
                    'the shear capacity of the stirrup rows could not be computed, so the '
                    'share of closed stirrups (EC2 9.2.2(4)) is unknown'
                )
        if has_leg_y:
            st_pairs = [(s['st_actual'], s['st_max']) for s in evaluated_shear]
            if any(a is None for a, _m in st_pairs):
                stirrup_transverse_spacing_ok = None
                s0 = next(s for s in evaluated_shear if s['st_actual'] is None)
                _st, reason = _stirrup_st_actual(_stirrup_rows(stirrups_cfg, s0['sl_max']))
                null_reasons['stirrup_transverse_spacing_ok'] = (
                    'the transverse leg spacing could not be measured: '
                    + _ST_NULL_REASONS.get(reason, 'the leg positions are incomplete')
                )
            else:
                worst = max(st_pairs, key=lambda p: p[0] - p[1])
                stirrup_transverse_spacing_ok = all(a <= m for a, m in st_pairs)
                if not stirrup_transverse_spacing_ok:
                    warnings_out.append(_warning(
                        'stirrup_transverse_spacing_exceeded',
                        f'The largest transverse spacing between stirrup legs in one '
                        f'series is {worst[0]:.0f} mm, above s_t,max = {worst[1]:.0f} mm '
                        '(EC2 9.2.2(8)). Add inner stirrup legs or links so that no two '
                        'neighbouring legs are further apart. Rows with a larger '
                        'spacing than the densest row are not in every series and do '
                        'not close the gap.',
                        f'st_actual={worst[0]}, st_max={worst[1]}',
                        severity='warning',
                    ))
    elif not stirrups_cfg and geom is not None and any(
            (c['shear'].get('V_Ed') or 0.0) > 0.0
            for c in combo_results if c['checked'] and c.get('shear')):
        # FRITT TVERRSNITT UTEN BOEYLER, MED SKJAERKRAFT. Om minimumsskjaerarmering kreves,
        # avhenger av om delen er en BJELKE (9.2.2(5): ja) eller en plate/et hulldekke
        # (6.2.1(4): unntatt). Det kan ikke leses av polygonet, og begge gjetningene er
        # gale for den andre halvdelen av brukerne -- svaret er derfor ubesvart, med grunn.
        asw_min_ok = None
        stirrup_spacing_ok = True
        null_reasons['asw_min_ok'] = (
            'a custom cross-section without shear reinforcement: whether EC2 9.2.2(5) '
            'requires minimum stirrups (beam) or 6.2.1(4) exempts it (slab, hollow-core '
            'element) cannot be told from the polygon — judge it yourself'
        )
    elif not stirrups_cfg and section_type == 'beam' and any(
            (c['shear'].get('V_Ed') or 0.0) > 0.0
            for c in combo_results if c['checked'] and c.get('shear')):
        # EN BJELKE UTEN BOEYLER, MED SKJAERKRAFT (runde 11).
        #
        # EC2 6.2.1(4) unntar deler der skjaerarmering ikke er noedvendig for
        # baereevnen -- plater, dekker, og deler av mindre betydning. Unntaket gjelder
        # IKKE bjelker: 9.2.2(5) krever rho_w >= rho_w,min uansett.
        #
        # MAALT foer dette: 300x600 bjelke, tom boeyleliste, V_Ed = 60 kN gav
        # `asw_min_ok = True`. `asw_s_min` er regnet og ligger i svaret (0,2629 mm2/mm),
        # men ble aldri brukt. `payload.section.type` ble sendt fra `payload.js` og lest
        # av INGEN -- null treff paa `section['type']` i hele motoren.
        asw_min_ok = False
        stirrup_spacing_ok = True
        # HVER `False` I MOTOREN BAERER EN NAVNGITT ADVARSEL. Uten den sier
        # rapporten «NOT OK» i en rad og ingenting om hvorfor -- og raden er den
        # eneste som svarer. (Fanget i gjennomgang: dommen var riktig, taushet
        # var det ikke.)
        warnings_out.append(_warning(
            'asw_min_not_met',
            'A beam with a shear force has no shear reinforcement. EC2 9.2.2(5) '
            'requires at least the minimum ratio rho_w,min in beams; the exemption in '
            '6.2.1(4) covers slabs and members of minor importance, not beams.',
            'section type=beam, stirrups=0',
            severity='error',
        ))
    elif stirrups_cfg and not evaluated_shear:
        # Boeyler finnes, men INGEN rad lot seg regne -- da er minimumskravet ubesvart,
        # ikke bestaatt. Samme feilform som `shear_ok` hadde 20 linjer over, og den
        # faller ikke ned i `else`-grenen lenger.
        asw_min_ok = None
        stirrup_spacing_ok = None
        null_reasons['asw_min_ok'] = (
            'no load combination with a shear force could be evaluated, so the minimum '
            'shear reinforcement could not be compared against anything'
        )
        if has_leg_y:
            null_reasons['stirrup_transverse_spacing_ok'] = (
                'no load combination with a shear force could be evaluated, so d and '
                's_t,max are unknown'
            )
        if rows_mode:
            null_reasons['stirrup_link_share_ok'] = (
                'no load combination with a shear force could be evaluated, so the share '
                'of closed stirrups in the necessary shear reinforcement is unknown'
            )
    else:
        # EC2 6.2.1(4)/9.3.2: unntatt uten skjærarmering (plan §4.4) — plata er nettopp
        # dette tilfellet, og skal ikke feile bare fordi den ikke har bøyler.
        asw_min_ok = True
        stirrup_spacing_ok = True

    checks = {
        'as_min_ok': as_min_ok,
        'as_max_ok': as_max_ok,
        'ductility_ok': ductility_ok,
        'brittle_ok': brittle_ok,
        'axial_ok': axial_ok,
        'geometry_ok': bool(geometry_ok),
        'bending_ok': bending_ok,
        # IKKE `bool(...)`. `shear_ok` er TREVERDIG siden runde 11: `None` naar en rad
        # med skjaerkraft ikke lot seg regne. `bool(None)` er `False`, altsaa «brudd»,
        # og det er en sterkere paastand enn motoren har dekning for.
        'shear_ok': shear_ok,
        # IKKE `bool(...)`: begge er treverdige naar boeyler finnes men ingen rad lot
        # seg regne. `bool(None)` er `False`, altsaa «brudd», og det er en sterkere
        # paastand enn motoren har dekning for.
        'asw_min_ok': asw_min_ok,
        'stirrup_spacing_ok': stirrup_spacing_ok,
    }
    if has_leg_y:
        # BARE med beinposisjoner i payloaden (v6-spec §3.2): en gammel payload skal ha
        # nøyaktig de samme nøklene som før. Treverdig som de to over.
        checks['stirrup_transverse_spacing_ok'] = stirrup_transverse_spacing_ok
    if rows_mode:
        # EC2 9.2.2(4), BARE i radmodus (samme grunn som over).
        checks['stirrup_link_share_ok'] = stirrup_link_share_ok
    if sls_unavailable == 'prestress':
        checks['sls_ok'] = None
        null_reasons['sls_ok'] = (
            'serviceability checks are not available for a prestressed section — the '
            'stresses per combination are reported in the prestress stage table, but '
            'not checked against the EC2 7.2/7.3 limits'
        )
    elif sls_unavailable:
        # Se `sls_unavailable` over. Bare naar det FINNES bruksgrenserader: uten dem er det
        # ingenting aa svare paa, og en ubesvart kontroll ville vaert stoey.
        checks['sls_ok'] = None
        null_reasons['sls_ok'] = (
            'serviceability checks are not available for a custom cross-section — they '
            'assume a rectangle, and the characteristic/quasi-permanent combinations were '
            'not checked'
        )
    # ALLE kontrollene, ikke bare de fire bøyningen alltid hadde. En «Overall assessment:
    # OK» som overser en aksialkraft utenfor [n_min, n_max] eller en strøket skjærkontroll
    # er aktivt misvisende i et verktøy som dimensjonerer betong — rapporten viser nettopp
    # denne raden som samlet vurdering. `_three_valued_and` leser `checks` slik den står,
    # så en kontroll som legges til over blir med i totalen uten at noen må huske det.
    checks['all_ok'] = _three_valued_and(checks)

    # «–» i «Overall assessment» betyr presist «motoren kan ikke gå god for dette snittet».
    # Den påstanden må kunne forklares, ellers står streken like uforklart som en grønn
    # hake ville gjort. Advarselen er derfor ikke pynt: den er den eneste bæreren av
    # grunnen til at kontrollen er ubesvart (§1.1).
    if null_reasons:
        ordered = [k for k in checks if k in null_reasons]
        warnings_out.append(_warning(
            'assessment_incomplete',
            'The overall assessment is incomplete: '
            + str(len(ordered))
            + (' check could not be evaluated.' if len(ordered) == 1
               else ' checks could not be evaluated.'),
            # GRUNNENE HOERER HJEMME I `detail`, IKKE I `message`.
            # `describeWarning` i `js/results.js` KASTER motorens `message` for enhver
            # kode den kjenner, og viser bare `detail`. Laa grunnene i `message`, fikk
            # brukeren noekkelnavnene «as_min_ok, ductility_ok» og aldri hvorfor — mens
            # planens §1.1 krever at grunnen til «–» ALLTID naar fram. Maalt: grunnene
            # overlevde ikke til skjermen foer dette ble flyttet.
            ' '.join(f'{key}: {null_reasons[key]}.' for key in ordered),
            severity='warning',
        ))

    theta_ref = ref['theta']

    common = {
        'ok': has_candidate,
        'schema': SCHEMA,
        'analysis': analysis,
        'meta': {
            'structuralcodes_version': structuralcodes.__version__,
            'engine_version': ENGINE_VERSION,
            'runtime': _runtime_name(),
            'integrator': 'marin',
            'scipy': _scipy_flavour(),
            'theta': _num(theta_ref),
            'direction': 'hogging' if _is_hogging(theta_ref) else 'sagging',
            'subtract_bar_area': bool(opts.get('subtract_bar_area', False)),
            'wall_time_ms': None,  # settes helt til slutt
        },
        'materials': {
            'fck': _num(conc.fck),
            'fcd': _num(conc.fcd()),
            'fctm': _num(fctm),
            'alpha_cc': _num(payload['section']['concrete']['alpha_cc']),
            'gamma_c': _num(payload['section']['concrete']['gamma_c']),
            'Ecm': _num(conc.Ecm),
            'law_concrete': law_c,
            'eps_c': _num(eps_c),
            'eps_cu': _num(eps_cu),
            'eps_c_name': eps_c_name,
            'eps_cu_name': eps_cu_name,
            'fyk': _num(steel.fyk),
            'ftk': _num(steel.ftk),
            'Es': _num(steel.Es),
            'k': _num(payload['section']['steel'].get('k')),
            'gamma_s': _num(payload['section']['steel']['gamma_s']),
            'gamma_eps': _num(payload['section']['steel']['gamma_eps']),
            'law_steel': payload['section']['steel']['law'],
            'fyd': _num(steel.fyd()),
            'ftd': _num(steel.ftd()),
            'eps_yd': _num(eps_yd),
            'eps_uk': _num(steel.epsuk),
            'eps_ud': _num(eps_ud),
        },
        'section_props': {
            'Ag': _num(b * h) if geom is None else _num(geom['area']),
            'As_total': _num(as_total),
            # ρ er EC2 sin ρ_l: STREKKARMERINGEN over `b_t·d`, med samme `d` som under.
            # Teller og nevner må gjelde den samme armeringen. `As_total/(b·d_eff)` ville
            # vært total armering delt på strekkarmeringens dybde — en størrelse som ikke
            # betyr noe for et dobbeltarmert snitt, men som en leser tar for ρ_l.
            # `d_eff_all` og `As_tension` ligger ved siden av slik at rapporten kan vise
            # hva som er med i hvilket tall — valget skal være synlig, ikke gjemt bort.
            # Fritt tverrsnitt: `b_t` er ikke definert (se `as_min` over), og da er heller
            # ikke ρ_l = A_s/(b_t·d) det.
            'rho': _num(as_tension / (b * d_eff)) if (d_eff and geom is None) else None,
            'b_t': _num(b) if geom is None else None,
            'd_eff': _num(d_eff),
            'd_eff_all': _num(d_eff_all),
            'As_tension': _num(as_tension),
            'As_min': _num(as_min),
            'As_max': _num(as_max),
            # Riss-momentet for GOVERNING sin `N_Ed` — samme rad og samme tall som
            # `checks.brittle_ok` leser. Står her og ikke per kombinasjon nettopp for at
            # det ikke skal finnes to M_cr å velge mellom for den som tegner eller trykker.
            #
            # `None` når referanseraden ligger UTENFOR [n_min, n_max]. `M_cr` regnes før
            # aksialsjekken (den avhenger ikke av bruddtilstanden), så uten denne vakten
            # trykte rapporten et riss-moment for en lasttilstand motoren selv hadde
            # forkastet: målt 2052 kNm ved N = −20 000 kN, som svarer til 111 MPa
            # aksialspenning i en C30 — 3,7 ganger f_ck. Samme doktrine som `d_eff`, `ρ`
            # og `A_s,min` allerede følger her: et tall uten grunnlag skal ikke stå.
            'M_cr': _num(m_cr) if ref.get('within_limits') else None,
            'n_min': _num(n_min),
            'n_max': _num(n_max),
        },
        'checks': checks,
        'warnings': warnings_out,
    }
    if geom is not None:
        # Bare for det frie tverrsnittet: rektangelets svar skal vaere tegn for tegn det
        # samme som foer. `z_c` er i payloadens system (omskrevet rektangel sentrert i
        # origo) -- punktet momentene og aksialkraften regnes om. `I_y` er betongens
        # brutto treghetsmoment om den vannrette tyngdepunktsaksen.
        common['section_props'].update({
            'shape': 'polygon',
            'I_y': _num(geom['I_y']),
            'y_c': _num(geom['y_c']),
            'z_c': _num(geom['z_c']),
            'b_bbox': _num(b),
            'h_bbox': _num(h),
            # b_w SOM BLE REGNET MED (None = ikke oppgitt, skjaer ikke regnet). Rapporten
            # leser den herfra, ikke fra tilstanden: tallet paa papiret skal vaere det
            # motoren brukte.
            'bw': _num(shear_ctx['bw']) if shear_ctx else None,
            # Stoerste |M_z|/|M_Rd| ved brudd over de loeste radene. Over
            # `LATERAL_MZ_RATIO` forutsetter M_Rd fastholding mot sideveis boeyning.
            'mz_ratio': _num(lateral_ratio),
            'mz_ratio_limit': LATERAL_MZ_RATIO,
        })
    if sls_result is not None:
        common['sls'] = sls_result
        # «OVERALL ASSESSMENT» SKAL SE BRUKSGRENSEN OGSAA.
        #
        # Kommentaren over `checks['all_ok']` sier det allerede, om et annet
        # tilfelle: «en Overall assessment: OK som overser ... er aktivt
        # misvisende i et verktoey som dimensjonerer betong». SLS var nettopp
        # det tilfellet én gang til.
        #
        # MAALT foer denne linja: en rissvidde paa 0,226 mm mot en grense paa
        # 0,05 -- altsaa 4,5 ganger over -- gav `checks['all_ok'] = True`, og
        # overskriften sto groenn med «STATUS OK». Advarselen `
        # sls_crack_width_exceeded` laa riktignok i lista, men en advarsel ved
        # siden av en groenn hake blir ikke lest.
        #
        # `sls['all_ok']` er allerede treverdig (`_three_valued_and` over
        # `sls['checks']`), saa den kan mates rett inn i den samme OG-en:
        # `False` slaar `None` slaar `True`. `sls['all_ok']` staar uroert ved
        # siden av, for den som vil vite hvilken av de to som feilet.
        checks['all_ok'] = _three_valued_and({
            'uls': checks['all_ok'],
            'sls': sls_result['all_ok'],
        })

    if layer_materials:
        common['prestress'] = _prestress_result(payload, ps_stages, combos, warnings_out)
        # Review B1: ETT rissmoment, og det skal staa hva det er. For et forspent snitt er
        # `M_cr` over det MED forspenning etter tap (t_inf), i governing-radens retning og
        # ved dens N_Ed -- samme tall som `brittle_ok` leser.
        common['section_props']['M_cr_basis'] = 'prestressed_long_term'

    if not has_candidate:
        # Full konvolutt, ikke bare `{ok, schema, error}` (§4.4): figurer, tabeller og
        # rapport skal fortsatt ha noe å tegne selv når ingen kombinasjon var innenfor.
        #
        # STEG 2 (§E6): TO ULIKE SITUASJONER, TO ULIKE MELDINGER. Ingen `uls`-rad i det
        # hele tatt er IKKE det samme som «alle uls-radene ligger utenfor aksialgrensene»
        # — den hardkodede `axial_out_of_range`-teksten skal bare brukes i det andre
        # tilfellet. Nevner IKKE aksialkraftområdet i det første, siden ingen aksialsjekk
        # faktisk ble kjørt mot noen rad.
        # TRE SITUASJONER, IKKE TO. Den tredje: moment-krumning der den AKTIVE raden
        # ikke er en uls-rad, mens det FINNES uls-rader lenger ned. Da er
        # `governing_index` None fordi den aktive radens `within_limits` er None — ikke
        # fordi noen aksialkraft ligger utenfor. Motoren trykte da
        # «No load combination has an axial force within the range ...» med et konkret
        # kN-intervall, samtidig som `checks.axial_ok` sto `true` i SAMME svar. To kilder
        # til samme faktum, som motsier hverandre, og den ene lyver med et tall.
        #
        # Kommentaren over `fallback_index` sa at motoren «stoler paa» at
        # `enforceActiveCombo` i store.js holder den aktive raden paa en uls-rad. Den
        # garantien holder gjennom UI-et, men en payload kan bygges utenom storen — og da
        # skal motoren si hva som faktisk er galt, ikke finne paa et aksialkraftproblem.
        if is_mc and any(c['checked'] for c in combo_results)                 and not combo_results[active_index]['checked']:
            common['error'] = {
                'code': 'mc_active_not_uls',
                'message': (
                    # RETTET (spec §6.3): denne raden var ALDRI en paastand om at SLS
                    # var uimplementert -- den paastanden ble usann i det motoren fikk
                    # en SLS-seksjon (§4). Meldingen sier na bare hva som ER sant: den
                    # AKTIVE raden har ingen bruddtilstand aa spore, mens en eventuell
                    # SLS-rad ELLERS i lista fortsatt er evaluert, i sin egen seksjon.
                    'Moment-curvature is computed for the active load combination, and '
                    'that row is not of type ULS, so there is no failure state to '
                    'trace for it. Any serviceability rows are still evaluated in the '
                    'serviceability section of the result. Make a ULS combination the '
                    'active one.'
                ),
                'detail': _active_row_detail(combo_results[active_index]),
            }
        elif not any(c['checked'] for c in combo_results):
            common['error'] = {
                'code': 'no_uls_combination',
                'message': (
                    # RETTET (spec §6.3), samme grunn som over.
                    'No load combination is of type ULS, so there is no resistance '
                    'check. Any serviceability rows are still evaluated in the '
                    'serviceability section of the result.'
                ),
                'detail': 'combinations contain no row with type == "uls"',
            }
        else:
            common['error'] = {
                'code': 'axial_out_of_range',
                'message': (
                    'No load combination has an axial force within the range this '
                    f'cross-section can carry: [{n_min / 1e3:.1f} kN, {n_max / 1e3:.1f} kN] '
                    '(compression negative).'
                ),
                'detail': f'n_min={n_min}, n_max={n_max}',
            }

    # Bruddtilstanden ved GOVERNING sin N_Ed, med de nøkkelnavnene UI og rapport leser
    # GENERISK. Den hører hjemme i mer enn én analyseblokk: `calculate_bending_strength`
    # kjøres uansett hvilken analyse som er valgt, og tøyningsplanet den gir er det samme
    # uansett hva vi tegner ved siden av. Å la det bli liggende ubrukt i M–N-analysen —
    # der brukeren oftest VIL inspisere nøytralakse og bruddform, fordi det er søyler med
    # aksialkraft — ville vært å kaste bort et svar vi allerede har regnet.
    if analysis == 'bending':
        common['bending'] = {
            'N_Ed': ref['N_Ed'], 'M_Ed': ref['M_Ed'], 'M_Rd': ref['M_Rd'],
            'eps_a': ref['eps_a'], 'chi_y': ref['chi_y'],
            'x': ref['x'], 'x_over_d': ref['x_over_d'],
            'eps_c_top': ref['eps_c_top'], 'eps_s_max': ref['eps_s_max'],
            'failure_mode': ref['failure_mode'], 'layers': ref['layers'],
            'utilisation': ref['utilisation'],
            'combinations': combo_results,
            'governing': governing_id,
            'shear_governing': shear_governing_id,
        }
    elif analysis == 'moment_curvature':
        if ref['within_limits']:
            mc = _moment_curvature(
                sc, ref['theta'], ref['N_Ed'], ref['M_Ed'], ref['M_Rd'], ref['chi_y'],
                opts, warnings_out, progress,
            )
        else:
            # Ingen tøyningsplan å drive en kurve fra — se `_solve_combo` sin
            # `axial_out_of_range`-advarsel over. Kurven blir tom, ikke gjettet på.
            mc = {
                'N_Ed': ref['N_Ed'], 'kappa': [], 'moment': [], 'chi_plan': None,
                'yield_index': None, 'M_Rd': None, 'M_Ed': ref['M_Ed'],
                'utilisation': None, 'truncated': False,
            }
        mc['combinations'] = combo_results
        # §4.3 krever `governing` i HVER analyseblokk, også når det bare er én kombinasjon
        # å velge blant — ellers står M–κ igjen som eneste blokk uten den nøkkelen.
        mc['governing'] = governing_id
        mc['shear_governing'] = shear_governing_id
        common['moment_curvature'] = mc
        common['meta']['mc_active_combo'] = ref['id']
    else:
        # Omhyllingen regnes med TVERRSNITTETS EGEN retning (`options.theta`), IKKE med
        # governing sin — governing kan hoppe fra felt- til støttemoment bare fordi
        # brukeren endrer ett tall i kombinasjonstabellen, og omhyllingen skal stå stille
        # mens man redigerer (§4.1). Med RÅ `m` (§1.4/§1.5) trengs det ikke lenger noe eget
        # sonde-kall for å finne et fortegn å dreie med — `dom.m_y` er allerede riktig i
        # pakkens egen konvensjon, og punktmengden er dessuten identisk for θ = 0 og θ = π
        # (bare traverseringsrekkefølgen snur, verifisert i planens §1.5) — så selve valget
        # av `domain_theta` er nå bare en bekvemmelighet, ikke en nødvendighet.
        domain_theta = float(opts.get('theta', 0.0))

        arrays = _nm_domain_arrays(sc, domain_theta, opts, warnings_out)
        common['nm_domain'] = dict(
            arrays,
            eps_a=ref['eps_a'], chi_y=ref['chi_y'],
            x=ref['x'], x_over_d=ref['x_over_d'],
            eps_c_top=ref['eps_c_top'], eps_s_max=ref['eps_s_max'],
            failure_mode=ref['failure_mode'], layers=ref['layers'],
            N_Ed=ref['N_Ed'], M_Ed=ref['M_Ed'],
            M_Rd_at_N=ref['M_Rd'], M_Rd=ref['M_Rd'],
            utilisation=ref['utilisation'],
            N_min=_num(n_min), N_max=_num(n_max),
            combinations=combo_results, governing=governing_id,
            shear_governing=shear_governing_id,
            # `domain_theta` sier hvilken theta omhyllingen ble regnet med. `meta` er en
            # søsken av `nm_domain`, ikke en forelder — `charts.js` får bare
            # `result.nm_domain` alene, så blokka må være selvforsynt (§1.5 fjernet den
            # tilsvarende `meta.domain_theta`, som ingen produksjonskode leste).
            domain_theta=_num(domain_theta),
        )

    common['meta']['wall_time_ms'] = _num(round((time.perf_counter() - t0) * 1000, 1))
    return common


def _prestress_result(payload, stages, combos, warnings_out):
    """`result.prestress` (sak #84). Finnes BARE naar et lag har `prestress`.

    `uls_prestrain` sier hvilken initialtoeyning tauet hadde i bruddgrensen: `long_term`
    (eps_p* etter tap, P_m,inf) naar stegene er regnet, ellers `sigma_p0` (foer ethvert
    tap, paa usikker side for M_Rd i sagging) -- og da med en advarsel.
    """
    from csc_prestress import prestress_layers, prestress_limit_warning
    if stages is None:
        for layer in prestress_layers(payload['section']['rebar']):
            lim = prestress_limit_warning(layer['id'], prestress_material(layer))
            if lim is not None:
                warnings_out.append(_warning('prestress_above_limit', lim[0], lim[1]))
        warnings_out.append(_warning(
            'prestress_stages_missing',
            'No prestress stage data was given, so no losses were computed. The bending '
            'resistance uses the prestress before transfer, σ_p0, which overstates the '
            'prestrain of the tendon in the long term.',
            'payload.prestress is missing',
        ))
        return {'uls_prestrain': 'sigma_p0', 'stages': None, 'losses': None}
    out = stages.result(combos)
    out['uls_prestrain'] = 'long_term'
    for code, message, detail in stages.warnings + stages.run_warnings:
        warnings_out.append(_warning(code, message, detail))
    if stages.transfer_cracked:
        warnings_out.append(_warning(
            'prestress_cracked_at_transfer',
            'The section cracks at transfer: the tensile stress exceeds f_ctm(t0). The '
            'transfer stage is computed as cracked (no concrete in tension), and the losses '
            'use that cracked state. The long-term and loaded stages, and the brittle-failure '
            'check that needs the long-term cracking moment, are NOT given — the long-term '
            'model starts from an uncracked section.',
            f'sigma_top={out["stages"][0]["sigma_c_top"]}, '
            f'sigma_bottom={out["stages"][0]["sigma_c_bottom"]}, '
            f'f_ctm(t0)={out["stages"][0]["f_ct"]}',
        ))
    elif stages.unavailable is not None:
        warnings_out.append(_warning(
            'prestress_long_term_not_available', stages.unavailable[1],
            f'reason={stages.unavailable[0]}'))
    # Review F8: skjaeret faar ingen hjelp av forspenningen -- si det.
    if payload['section'].get('shear') and any(
            (c.get('V_Ed') or 0) > 0 for c in combos if c.get('type', 'uls') == 'uls'):
        warnings_out.append(_warning(
            'prestress_shear_not_included',
            'The shear resistance V_Rd,c does not include the compressive stress σ_cp from the '
            'prestress (on the safe side), and the shear-tension check of EC2 6.2.2(2) / '
            'EN 1168 for hollow-core elements is not carried out.',
            'shear computed with N_Ed only', severity='info'))
    return out


def _prestressed_cracking_moment(stages, theta, n_ed):
    """M_cr (STOERRELSE, samme konvensjon som `_cracking_moment`) for et forspent snitt i
    retningen `theta` boeyer, ved `n_ed`. `None` uten langtidstilstand (review B1)."""
    if stages is None:
        return None
    direction = 'hogging' if _is_hogging(theta) else 'sagging'
    m = stages.cracking_moment(direction, n_ed)
    if m is None:
        return None
    return -m if direction == 'sagging' else m


def _runtime_name():
    """Rapporten skal kunne si hvor tallet ble regnet uten at motoren importerer `js`."""
    if sys.platform == 'emscripten':
        return f'pyodide (python {platform.python_version()})'
    return f'cpython {platform.python_version()}'


# Hvor mye det siste M–κ-punktet får avvike fra M_Rd før vi sier fra. Noen få promille er
# konvergenstoleranse; mer enn det er et annet likevektspunkt.
_MC_ENDPOINT_TOL = 3e-3


def _moment_curvature(sc, theta, n_ed, m_ed, m_rd, bend_chi_y, opts,
                      warnings_out, progress):
    """M–κ. Enten hele kurven i ett kall, eller ETT punkt når JS driver den.

    JS-drevet modus finnes fordi moment–krumning er den eneste analysen som tar mer enn et
    blunk (~32 integrasjoner per punkt): da får framdriftslinja ekte telling, og «Avbryt»
    er å la være å sende neste bit i stedet for å rive ned en 10 MB runtime.

    `chi_plan` er alltid med i svaret, også når vi regner alt selv. Det er den eneste
    måten JS kan vite HVILKE krumninger som skal kjøres — grensene regnes inne i pakka av
    `_prepare_chi_array`, og JS har ingen mulighet til å gjette dem.

    BRUDDPUNKTET REGNES SOM BØYEKAPASITET, IKKE SOM ET FASTKRUMNINGS-LØS
    Pakkas løkke fører forrige punkts tøyningsnivå videre som startgjett. Deler man løkka
    opp — som JS må for å få determinat framdrift — mister man det, og ved bruddkrumningen
    er det nettopp der det betyr mest: målt på standardtilstanden (C30/37, α_cc 0,85,
    3Ø20) ga siste punkt **126,2 kNm drevet mot 201,0 kNm samlet**, 37 % for lavt, og
    ingenting feilet. Ved bruddkrumningen finnes det mer enn ett likevektsplan, og et
    dårlig startgjett lander på feil ett.

    Løsningen er ikke å føre startgjettet videre, men å slutte å gjette: bruddpunktet på
    M–κ-kurven ER bøyekapasiteten, og `calculate_bending_strength` regner den eksakt med
    fastpunkt-metoden. Vi bytter derfor inn det tallet i BEGGE modi. At det gjelder begge
    er poenget — ellers ville en drevet kurve og et samlet kall endt på ulike verdier, og
    da er «driv kurven punkt for punkt» ikke lenger den samme beregningen.

    Uansett legges `mc_endpoint_mismatch` når pakkas eget siste punkt avviker fra `M_Rd`
    med mer enn noen få promille. At en 37 %-feil kunne vises helt uten varsel er den
    delen av dette som er verst; sjekken står igjen selv om innbyttet skulle svikte.
    """
    pre = int(opts.get('mc_pre_yield', 10) or 10)
    post = int(opts.get('mc_post_yield', 10) or 10)
    mc_chi = opts.get('mc_chi', None)

    chi_plan = _chi_plan(sc, theta, n_ed, pre, post, warnings_out)

    if mc_chi is None:
        chi_input = None
        expected = pre + post
    else:
        # `mc_chi` er FORTSATT en STØRRELSE (plan v4 §1.4), selv om resten av M–κ-kurven nå
        # er rå. Pakka vil ha krumningen i sitt eget roterte system, der den alltid er
        # negativ uansett `theta` — `theta` er allerede innbakt i rotasjonen. Fjernes denne
        # `abs`-en, brekker JS-drevet moment–krumning for støttemoment: krevde vi
        # fortegnsatt inndata, måtte hver konsument vite nøyaktig hvilket fortegn pakka
        # venter, og en glipp der ga et moment på 0,4 kNm i stedet for 114 kNm uten at noe
        # feilet. Fortegnsatt inndata godtas fortsatt, men absoluttverdien er sannheten.
        raw = mc_chi if isinstance(mc_chi, (list, tuple)) else [mc_chi]
        chi_input = [-abs(float(v)) for v in raw]
        expected = len(chi_input)

    if progress is not None:
        progress('solve', 0, expected)

    with _Capture() as cap:
        res = sc.calculate_moment_curvature(
            theta=theta,
            n=n_ed,
            num_pre_yield=pre,
            num_post_yield=post,
            chi=chi_input,
        )
    _drain(cap.records, warnings_out)

    # `calculate_moment_curvature` AVKORTER arrayene ved manglende konvergens og bryter.
    # Derfor er `len(res.chi_y)` fasiten, aldri pre+post.
    got = len(res.chi_y)
    truncated = bool(got < expected)
    if truncated:
        warnings_out.append(_warning(
            'mc_truncated',
            f'The moment–curvature curve stopped after {got} of {expected} points '
            'because the calculation no longer converged. The curve is valid as far as '
            'it goes.',
            f'len(chi_y)={got}, expected={expected}',
        ))

    yield_index = pre - 1 if (mc_chi is None and got >= pre) else None

    # RÅ, i pakkens eget fortegn (plan v4 §1.4) — `chi_plan` under er det ENE unntaket som
    # fortsatt er en størrelse, se `_chi_plan`.
    kappa = _arr(res.chi_y)
    moment = _arr(res.m_y)

    # Hvilke av punktene vi nettopp regnet ER bruddkrumningen?
    ultimate = chi_plan[-1] if chi_plan else None
    targets = []
    if ultimate:
        if chi_input is None:
            # Samlet kall: bruddpunktet er det siste, med mindre kurven ble avkortet.
            if not truncated and got:
                targets = [got - 1]
        else:
            targets = [i for i, c in enumerate(chi_input)
                       if i < got and math.isclose(abs(c), ultimate, rel_tol=1e-9)]

    for i in targets:
        package_m = moment[i]
        if package_m is not None and m_rd and \
                abs(package_m - m_rd) / abs(m_rd) > _MC_ENDPOINT_TOL:
            # `info`, ikke `warning`: α_cc 0,85 er norsk NA og UI-ets standard, så denne
            # utløses ved omtrent hver eneste M–κ-kjøring. En advarsel som alltid står der
            # slutter å bety noe og lærer brukeren å overse de som teller. Og innholdet
            # forsvarer den ikke — sluttpunktet som RAPPORTERES er eksakt. Meldinga sier
            # derfor hva som skjedde, og ingenting spekulativt om resten av kurven:
            # nabopunktene er målt til å ligge der de skal.
            warnings_out.append(_warning(
                'mc_endpoint_mismatch',
                f'At the ultimate curvature, the fixed-curvature solution gave '
                f'{package_m / 1e6:.1f} kNm, while the bending resistance is '
                f'{m_rd / 1e6:.1f} kNm — the equilibrium search at failure found a '
                'different strain plane. The curve is terminated at the bending '
                'resistance, which is the exact value.',
                f'fixed-curvature m_y = {package_m}, calculate_bending_strength M_Rd = '
                f'{m_rd}, rel = {(package_m - m_rd) / m_rd:.6e}',
                severity='info',
            ))
        kappa[i] = _num(bend_chi_y) if bend_chi_y else kappa[i]
        moment[i] = _num(m_rd)

    if progress is not None:
        progress('solve', got, expected)

    return {
        'N_Ed': _num(n_ed),
        'kappa': kappa,
        'moment': moment,
        'chi_plan': chi_plan,
        'yield_index': yield_index,
        'M_Rd': _num(m_rd),
        'M_Ed': _num(m_ed),
        'utilisation': _num(_utilisation(m_ed, m_rd)),
        'truncated': truncated,
    }


def _chi_plan(sc, theta, n_ed, pre, post, warnings_out):
    """Krumningsrutenettet pakka ville brukt, som STØRRELSER.

    Bygges via pakkas eget `_prepare_chi_array` slik at et JS-drevet punktløp treffer
    nøyaktig de samme krumningene som et samlet løp ville gjort. Skulle den private
    metoden forsvinne i en oppgradering, faller vi tilbake til `None`: da mister JS bare
    muligheten til å drive punktvis, mens alt annet virker.

    HVORFOR INTEGRASJONSDATAENE MÅ ROTERES MED
    `calculate_moment_curvature` roterer den cachede `integration_data` med `-theta` FØR
    den kaller `_prepare_chi_array`, og tilbake etterpå. Gjør man ikke det samme her,
    leser `find_equilibrium_fixed_pivot` armeringsdata i feil koordinatsystem og finner
    en annen flyt- og bruddkrumning. For θ = 0 er rotasjonen identiteten, så feilen er
    usynlig; for θ = π ga den en plan på 10 punkter mot 20 i det samlede kallet, med
    verdier som ikke sammenfalt — altså en helt annen kurve, uten at noe feilet.
    """
    prepare = getattr(sc, '_prepare_chi_array', None)
    rotate_data = getattr(sc, '_rotate_integration_data', None)
    if prepare is None:
        return None
    rotated_data = False
    try:
        with _Capture() as cap:
            rotated = sc.section.geometry.rotate(-theta)
            if sc.integration_data is not None and rotate_data is not None:
                rotate_data(-theta)
                rotated_data = True
            chi = prepare(rotated, n_ed, pre, post, 1e-8, 100, 1e-2)
        _drain(cap.records, warnings_out)
        return _abs_arr(chi)
    except Exception:  # noqa: BLE001 — planen er en bekvemmelighet, ikke et resultat
        return None
    finally:
        # Cachen er delt med alle senere kall på den forberedte seksjonen (§3.7). Lot vi
        # den ligge rotert, ville neste beregning på samme snitt regnet på feil geometri.
        if rotated_data:
            rotate_data(theta)


def _nm_domain_arrays(sc, theta, opts, warnings_out):
    """Full kapasitetsomhylling — bare selve arrayene. `complete_domain` er alltid True.

    Uten begge halvplan finnes det ingen omhylling å treffe for et støttemoment, og 69
    punkter koster én integrasjon hver — omtrent samme pris som én bøyeberegning.

    Regnes ÉN gang per kjøring, med TVERRSNITTETS EGEN retning `options.theta` (§4.1) — ikke
    med governing sin, og ikke én gang per kombinasjon. Omhyllingen er en egenskap ved
    tverrsnittet og aksen den bøyes om, og skal derfor stå stille selv om governing hopper
    fra felt- til støttemoment fordi brukeren redigerer en rad i kombinasjonstabellen. Se
    kallet i `_run_inner`. `complete_domain=True` gir uansett begge grener i samme kall; å
    regne omhyllingen på nytt for hver kombinasjon ville vært 55 ms bortkastet per ekstra
    rad uten at et eneste tall endret seg. Lastpunktene selv (`combinations[i].N_Ed/M_Ed`)
    tegnes oppå denne ene omhyllingen i `charts.js` (§7).

    HVORFOR `m` HER ER RÅ, OG IKKE LENGER DREID MED ET EGET FORTEGN
    `complete_domain=True` gir BEGGE grener: kapasiteten i θ-retningen og kapasiteten
    motsatt vei. Fram til v4 ble den ene grenen dreid med et eget fortegn
    (`meta.moment_sign`, GOVERNING sitt fortegn) for at strålemetoden i `radialUtilisation`
    ikke skulle plukke feil, bitteliten gren. Nå som motoren overtar `structuralcodes` sitt
    eget fortegn overalt (plan v4 §1), er `dom.m_y` allerede riktig signert i pakkens egen
    konvensjon UTEN å måtte dreies — de to grenene ligger fortsatt i hvert sitt halvplan,
    bare uten et ekstra fortegnssteg her. M–κ har bare én gren og forblir upåvirket.
    """
    complete = bool(opts.get('complete_domain', True))
    with _Capture() as cap:
        dom = sc.calculate_nm_interaction_domain(theta=theta, complete_domain=complete)
    _drain(cap.records, warnings_out)

    return {
        'n': _arr(dom.n),      # FORTEGNSATT: trykk negativ (seksjons-API-ets N_Ed-konvensjon)
        'm': _arr(dom.m_y),    # RÅ: pakkens eget fortegn, se hodekommentaren
        'field_num': _int_arr(dom.field_num),
    }


def run_json(payload_json: str, progress=None) -> str:
    """JSON inn, JSON ut — porten worker-en bruker.

    Å gå via strenger i stedet for Pyodides proxy-konvertering er ikke pynt: det er den
    eneste måten å garantere at det JS får er nøyaktig det `json.dumps(allow_nan=False)`
    slapp gjennom. En proxy-konvertering ville sluppet `NaN` og `Infinity` rett videre til
    et `JSON.parse` som kaster.
    """
    return json.dumps(run(json.loads(payload_json), progress), allow_nan=False)
