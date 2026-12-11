"""test_bar_groups.py — sak #102: jerngrupper i samme rad og flere bøylerader (v6-spec).

Motoren mot den UAVHENGIGE håndregningen `docs/bar-groups-hand-calc.py` for de fire
eksemplene i v6-spec §7, innen 0,5 %. Payloadene skrives inn for hånd her, med
jernkoordinatene som TALL etter plasseringsreglene i spec §1.1 — en annen agent
skriver JS-sida som genererer dem i appen, og kontrakten (spec §2) er det eneste de to
deler. Første test binder tallene her til håndregningens egen plassering.

Ingen eksisterende fixtur er rørt: radmodus slår bare inn når payloaden har mer enn
én bøylerad eller `kind`/`leg_y` (se `engine._stirrup_rows_mode`), og `row` på lag
leses bare av SLS-ens `s`.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import math
import pathlib
import sys

import pytest

MODULE_DIR = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = MODULE_DIR / 'tests' / 'fixtures'
sys.path.insert(0, str(MODULE_DIR / 'python'))

import engine  # noqa: E402

HAND_TOL = 5e-3          # spec §8: innen 0,5 %


def _load_hand():
    path = MODULE_DIR / 'docs' / 'bar-groups-hand-calc.py'
    spec = importlib.util.spec_from_file_location('csc_bar_groups_hand', path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


HAND = _load_hand()
HAND_RESULTS = HAND.results()


@pytest.fixture(autouse=True)
def _fresh_section():
    engine.reset_cache()
    yield
    engine.reset_cache()


def near(a, b, rel=HAND_TOL):
    return math.isclose(a, b, rel_tol=rel, abs_tol=1e-9)


def _area(dia):
    return math.pi * dia * dia / 4.0


def _layer(lid, dia, ys, z, row=None):
    out = {'id': lid, 'kind': 'bars', 'area': len(ys) * _area(dia),
           'bars': [{'y': y, 'z': z, 'dia': dia} for y in ys]}
    if row is not None:
        out['row'] = row
    return out


# ------------------------------------------------------------------ #
# Payloadene (v6-spec §2), skrevet ut for hånd
# ------------------------------------------------------------------ #

def _base(b, h, rebar, stirrups, m_ed, v_ed):
    p = json.loads((FIXTURES / 'payload-beam-300x600.json').read_text(encoding='utf-8'))
    p['section']['b'] = b
    p['section']['h'] = h
    p['section']['rebar'] = rebar
    p['section']['shear'] = {'strut_angle_deg': 45.0, 'z_factor': 0.9,
                             'stirrups': stirrups}
    p['loads'] = {'combinations': [
        {'id': 'C1', 'name': 'ULS 1', 'N_Ed': 0.0, 'M_Ed': m_ed, 'theta': 0.0,
         'V_Ed': v_ed},
    ], 'active': 'C1'}
    return p


def payload_ex1():
    """1000 × 350: UK Ø16 c200 (dc 53) + Ø12 c200 (dc 51) i rad `L1`, OK 5Ø12 auto,
    ytre + to indre Ø10 c200. Beina: ytre ±460, indre snappet til Ø12 i ±300/±100."""
    rebar = [
        _layer('L1', 16.0, [-400.0, -200.0, 0.0, 200.0, 400.0], -122.0, row='L1'),
        _layer('L2', 12.0, [-300.0, -100.0, 100.0, 300.0], -124.0, row='L1'),
        _layer('L3', 12.0, [-449.0, -224.5, 0.0, 224.5, 449.0], 124.0),
    ]
    stirrups = [
        {'id': 'S1', 'dia': 10.0, 'spacing': 200.0, 'legs': 2, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'outer', 'leg_y': [-460.0, 460.0]},
        {'id': 'S2', 'dia': 10.0, 'spacing': 200.0, 'legs': 2, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'inner', 'leg_y': [-300.0, -100.0]},
        {'id': 'S3', 'dia': 10.0, 'spacing': 200.0, 'legs': 2, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'inner', 'leg_y': [100.0, 300.0]},
    ]
    return _base(1000.0, 350.0, rebar, stirrups, -140e6, 210e3)


def payload_ex4():
    """Referansen: eksempel 1 med bare Ø16-gruppa og én bøylerad Ø12 c200 — GAMMEL
    form, uten `row`, `kind` og `leg_y`, slik `payload.js` sender et enkelt snitt i dag.
    Bøyle-Ø 12 gir dc 55 (Ø16) og 53 (Ø12 i OK)."""
    rebar = [
        _layer('L1', 16.0, [-400.0, -200.0, 0.0, 200.0, 400.0], -120.0),
        _layer('L3', 12.0, [-447.0, -223.5, 0.0, 223.5, 447.0], 122.0),
    ]
    stirrups = [{'id': 'S1', 'dia': 12.0, 'spacing': 200.0, 'legs': 2, 'fywk': 500.0,
                 'alpha': 90.0}]
    return _base(1000.0, 350.0, rebar, stirrups, -100e6, 100e3)


def payload_ex2():
    """400 × 600: UK 3Ø25 + 2Ø16 flettet 25-16-25-16-25 i rad `L1` (ytterjern
    ±142,5, steg 71,25), andre rad 2Ø20 (dc = 45 + 25 + 25 + 10 = 105), ytre Ø10 c150
    (bein ±160) + binder Ø8 c300, ett bein snappet til Ø25 i y = 0."""
    rebar = [
        _layer('L1', 25.0, [-142.5, 0.0, 142.5], -242.5, row='L1'),
        _layer('L2', 16.0, [-71.25, 71.25], -247.0, row='L1'),
        _layer('L3', 20.0, [-145.0, 145.0], -195.0),
    ]
    stirrups = [
        {'id': 'S1', 'dia': 10.0, 'spacing': 150.0, 'legs': 2, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'outer', 'leg_y': [-160.0, 160.0]},
        {'id': 'S2', 'dia': 8.0, 'spacing': 300.0, 'legs': 1, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'link', 'leg_y': [0.0]},
    ]
    return _base(400.0, 600.0, rebar, stirrups, -380e6, 200e3)


def payload_ex3():
    """Som eksempel 2, men ytre Ø12 c150 (f_ywk 500) + indre Ø8 c250 (f_ywk 400).
    Største lukkede bøyle-Ø = 12 flytter alle jern 2 mm inn."""
    rebar = [
        _layer('L1', 25.0, [-140.5, 0.0, 140.5], -240.5, row='L1'),
        _layer('L2', 16.0, [-70.25, 70.25], -245.0, row='L1'),
        _layer('L3', 20.0, [-143.0, 143.0], -193.0),
    ]
    stirrups = [
        {'id': 'S1', 'dia': 12.0, 'spacing': 150.0, 'legs': 2, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'outer', 'leg_y': [-159.0, 159.0]},
        {'id': 'S2', 'dia': 8.0, 'spacing': 250.0, 'legs': 2, 'fywk': 400.0,
         'alpha': 90.0, 'kind': 'inner', 'leg_y': [-70.25, 70.25]},
    ]
    return _base(400.0, 600.0, rebar, stirrups, -380e6, 300e3)


PAYLOADS = {'ex1': payload_ex1, 'ex2': payload_ex2, 'ex3': payload_ex3, 'ex4': payload_ex4}


def _shear(result):
    return result['bending']['combinations'][0]['shear']


# ------------------------------------------------------------------ #
# Koordinatene her = håndregningens plassering
# ------------------------------------------------------------------ #

@pytest.mark.parametrize('name', sorted(PAYLOADS))
def test_payload_coordinates_are_the_hand_calc_placement(name):
    geo = HAND.example_geometry()[name]
    p = PAYLOADS[name]()
    ours = sorted((round(b['y'], 9), round(b['z'], 9), b['dia'], l['id'])
                  for l in p['section']['rebar'] for b in l['bars'])
    hand = sorted((round(y, 9), round(z, 9), dia, lid) for (y, z, dia, lid) in geo['bars'])
    assert ours == hand
    legs = {st['id']: st.get('leg_y') for st in p['section']['shear']['stirrups']}
    for r in geo['rows']:
        if name != 'ex4':
            assert legs[r['id']] == pytest.approx(r['leg_y'])


# ------------------------------------------------------------------ #
# Motor mot håndregning, innen 0,5 %
# ------------------------------------------------------------------ #

@pytest.mark.parametrize('name', ['ex1', 'ex2', 'ex3', 'ex4'])
def test_engine_matches_hand_calc(name):
    hand = HAND_RESULTS[name]
    result = engine.run(PAYLOADS[name]())
    assert result['ok'] is True

    # Bøyning: to grupper i samme rad med ULIK d (eks. 1: 297 og 299; eks. 2/3: 542,5 og
    # 547) — parabel-rektangel begge steder, likt mot likt.
    assert near(abs(result['bending']['M_Rd']), hand['M_Rd']), (
        result['bending']['M_Rd'], hand['M_Rd'])

    sh = _shear(result)
    assert sh['evaluated'] is True
    for key in ('Asl', 'd', 'z', 'V_Rd_c', 'V_Rd_s', 'V_Rd_max', 'V_Rd', 'asw_s',
                'asw_s_min', 'sl_max', 'st_max'):
        assert near(sh[key], hand[key]), (key, sh[key], hand[key])

    if name == 'ex4':
        return
    assert near(sh['st_actual'], hand['st_actual'])
    assert near(sh['asw_s_fywk'], hand['asw_s_fywk'])
    assert near(sh['asw_s_fywk_min'], hand['asw_s_fywk_min'])
    assert near(sh['asw_s_equiv'], hand['asw_s_equiv'])
    assert near(sh['V_Rd_s_closed'], hand['V_Rd_s_closed'])
    rows = {r['id']: r for r in sh['rows']}
    assert set(rows) == set(hand['rows'])
    for rid, hr in hand['rows'].items():
        assert near(rows[rid]['asw_s'], hr['asw_s'])
        assert near(rows[rid]['V_Rd_s'], hr['V_Rd_s'])
        assert rows[rid]['counted'] is hr['counted']
        assert rows[rid]['sl_ok'] is hr['sl_ok']

    checks = result['checks']
    assert checks['stirrup_spacing_ok'] is hand['sl_ok_all']
    assert checks['stirrup_transverse_spacing_ok'] is hand['st_ok']
    assert checks['asw_min_ok'] is hand['asw_min_ok']
    assert checks['stirrup_link_share_ok'] is hand['link_share_ok']


def test_two_groups_in_one_row_keep_their_own_depth():
    """Spec §3.1: ingen modellendring. Flyttes Ø12-gruppa ned på Ø16-gruppas `z` (én
    felles `d`), endres M_Rd — beviset på at motoren ser hver gruppes egen `d`, og at
    håndregningen over treffer DEN, ikke en midlet dybde."""
    real = engine.run(payload_ex1())
    engine.reset_cache()
    flat = payload_ex1()
    for bar in flat['section']['rebar'][1]['bars']:
        bar['z'] = -122.0
    one_d = engine.run(flat)
    assert abs(real['bending']['M_Rd']) > abs(one_d['bending']['M_Rd'])
    assert near(abs(real['bending']['M_Rd']), HAND_RESULTS['ex1']['M_Rd'], rel=1e-3)


# ------------------------------------------------------------------ #
# Ingen regresjon: én rad, gammel og ny form
# ------------------------------------------------------------------ #

def test_reference_example_old_payload_has_no_new_fields():
    result = engine.run(payload_ex4())
    sh = _shear(result)
    for key in ('rows', 'st_actual', 'asw_s_fywk', 'asw_s_fywk_min'):
        assert key not in sh
    assert 'stirrup_transverse_spacing_ok' not in result['checks']
    codes = {w['code'] for w in result['warnings']}
    assert not codes & {'stirrup_row_ignored_spacing', 'stirrup_spacing_exceeded',
                        'stirrup_transverse_spacing_exceeded'}
    # Eksemplet er gyldig detaljert: s = 200 ≤ s_l,max = 0,75·295 = 221,25.
    assert result['checks']['stirrup_spacing_ok'] is True
    assert near(sh['V_Rd_s'], HAND_RESULTS['ex4']['V_Rd_s'])


def test_single_row_old_form_is_counted_even_when_sl_max_fails():
    """Dagens oppførsel for én rad, uendret: raden telles i V_Rd,s selv om
    s = 250 > s_l,max = 221,25 — det er kontrollen som feiler, ikke kapasiteten."""
    p = payload_ex4()
    p['section']['shear']['stirrups'][0]['spacing'] = 250.0
    result = engine.run(p)
    sh = _shear(result)
    assert result['checks']['stirrup_spacing_ok'] is False
    expected = HAND_RESULTS['ex4']['V_Rd_s'] * 200.0 / 250.0
    assert near(sh['V_Rd_s'], expected)


def test_single_row_in_new_form_gives_bit_identical_numbers():
    """Spec §3.2: «Én rad skal gi bit-identisk tall som før» — også når JS sender raden
    med `kind`/`leg_y`."""
    old = _shear(engine.run(payload_ex4()))
    engine.reset_cache()
    p = payload_ex4()
    p['section']['shear']['stirrups'][0].update({'kind': 'outer', 'leg_y': [-459.0, 459.0]})
    new = engine.run(p)
    sh = _shear(new)
    for key, value in old.items():
        assert sh[key] == value, key
    assert sh['rows'][0]['counted'] is True
    assert sh['rows'][0]['V_Rd_s'] == old['V_Rd_s']
    assert sh['st_actual'] == 918.0
    assert new['checks']['stirrup_transverse_spacing_ok'] is False


def test_three_equal_rows_equal_one_row_with_three_times_the_legs():
    """EC2 6.8 er lineær i A_sw: tre like rader à 2 bein = én rad med 6 bein."""
    three = _shear(engine.run(payload_ex1()))
    engine.reset_cache()
    p = payload_ex1()
    p['section']['shear']['stirrups'] = [{'id': 'S1', 'dia': 10.0, 'spacing': 200.0,
                                          'legs': 6, 'fywk': 500.0, 'alpha': 90.0}]
    one = _shear(engine.run(p))
    assert math.isclose(three['V_Rd_s'], one['V_Rd_s'], rel_tol=1e-12)
    assert math.isclose(three['asw_s'], one['asw_s'], rel_tol=1e-12)


# ------------------------------------------------------------------ #
# s_l,max per rad (9.2.2(6))
# ------------------------------------------------------------------ #

def test_a_row_above_sl_max_is_not_counted_when_another_row_carries():
    """Binderen i eksempel 2 på c450 > s_l,max = 398,5: telles ikke og får egen advarsel.
    `stirrup_spacing_ok` er likevel `True` (gjennomgangsrunden): kontrollen gjelder de
    TELLENDE radene, og den ytre c150 oppfyller kravet. En rad som er holdt utenfor er
    ikke skjærarmering i beregningen og kan ikke feile detaljeringen til de som bærer."""
    p = payload_ex2()
    p['section']['shear']['stirrups'][1]['spacing'] = 450.0
    result = engine.run(p)
    sh = _shear(result)
    rows = {r['id']: r for r in sh['rows']}
    assert rows['S1']['counted'] is True and rows['S2']['counted'] is False
    assert rows['S2']['sl_ok'] is False and rows['S2']['V_Rd_s'] == 0.0
    assert near(sh['V_Rd_s'], HAND_RESULTS['ex2']['rows']['S1']['V_Rd_s'])
    assert near(sh['asw_s'], HAND_RESULTS['ex2']['rows']['S1']['asw_s'])
    assert result['checks']['stirrup_spacing_ok'] is True
    assert result['checks']['all_ok'] is True
    hits = [w for w in result['warnings'] if w['code'] == 'stirrup_row_ignored_spacing']
    assert len(hits) == 1 and 'S2' in hits[0]['detail']


def test_when_no_row_meets_sl_max_all_rows_count_and_the_check_fails():
    """Eksempel 1 med alle rader c250: d = 297,6 ⇒ s_l,max = 223,2 < 250 for ALLE rader
    (slik eksempel 1 var med h = 300 og c200). Da telles alle (som én rad i dag),
    `stirrup_spacing_ok` er `False`, og en navngitt advarsel sier hvorfor."""
    p = payload_ex1()
    for st in p['section']['shear']['stirrups']:
        st['spacing'] = 250.0
    result = engine.run(p)
    sh = _shear(result)
    assert all(r['counted'] and not r['sl_ok'] for r in sh['rows'])
    assert result['checks']['stirrup_spacing_ok'] is False
    assert result['checks']['all_ok'] is False
    codes = [w['code'] for w in result['warnings']]
    assert 'stirrup_spacing_exceeded' in codes
    assert 'stirrup_row_ignored_spacing' not in codes


# ------------------------------------------------------------------ #
# ρ_w,min kraftekvivalent med blandet f_ywk (9.2.2(5))
# ------------------------------------------------------------------ #

def test_mixed_fywk_reports_asw_s_min_with_the_lowest_fywk():
    sh = _shear(engine.run(payload_ex3()))
    assert near(sh['asw_s_min'], 0.08 * math.sqrt(30.0) / 400.0 * 400.0, rel=1e-12)
    rows = {r['id']: r for r in sh['rows']}
    assert near(rows['S1']['fywd'], 500.0 / 1.15, rel=1e-12)
    assert near(rows['S2']['fywd'], 400.0 / 1.15, rel=1e-12)


def test_minimum_is_checked_force_equivalent():
    """Ytre Ø6 c400 (500) + indre Ø6 c400 (400): Σ A_sw/s·f_ywk = 0,1414·500 +
    0,1414·400 = 127,2 N/mm < 0,08·√30·400 = 175,3 ⇒ ikke oppfylt, med advarsel."""
    p = payload_ex3()
    st = p['section']['shear']['stirrups']
    st[0].update({'dia': 6.0, 'spacing': 390.0})
    st[1].update({'dia': 6.0, 'spacing': 390.0})
    result = engine.run(p)
    sh = _shear(result)
    expected = 2 * _area(6.0) / 390.0 * (500.0 + 400.0)
    assert near(sh['asw_s_fywk'], expected, rel=1e-12)
    assert result['checks']['asw_min_ok'] is False
    assert any(w['code'] == 'asw_min_not_met' for w in result['warnings'])


# ------------------------------------------------------------------ #
# s_t,max fra beina (9.2.2(8))
# ------------------------------------------------------------------ #

def test_st_uses_the_densest_series_not_all_legs():
    """Eksempel 2: binderen står c300, ytre c150 — annenhver serie har bare de ytre
    beina, så s_t = 320 (ikke 160). Står binderen også c150, er den i hver serie og
    s_t = 160."""
    sh = _shear(engine.run(payload_ex2()))
    assert sh['st_actual'] == 320.0
    engine.reset_cache()
    p = payload_ex2()
    p['section']['shear']['stirrups'][1]['spacing'] = 150.0
    assert _shear(engine.run(p))['st_actual'] == 160.0


def test_st_check_fails_with_a_named_warning():
    p = payload_ex2()
    p['section']['b'] = 700.0
    p['section']['shear']['stirrups'][0]['leg_y'] = [-310.0, 310.0]
    result = engine.run(p)
    assert _shear(result)['st_actual'] == 620.0
    assert result['checks']['stirrup_transverse_spacing_ok'] is False
    assert any(w['code'] == 'stirrup_transverse_spacing_exceeded'
               for w in result['warnings'])


def test_st_is_unanswered_when_a_counted_row_has_no_leg_positions():
    """Binderen flyttes til c150, så den er i den tetteste serien — og mangler bein.
    (På c300 er den ikke i serien, og da trengs ikke beina dens: s_t = 320 måles.)"""
    p = payload_ex2()
    p['loads']['combinations'][0]['V_Ed'] = 200e3   # under V_Rd: bare s_t er ubesvart
    p['section']['shear']['stirrups'][1]['spacing'] = 150.0
    del p['section']['shear']['stirrups'][1]['leg_y']
    result = engine.run(p)
    assert _shear(result)['st_actual'] is None
    assert result['checks']['stirrup_transverse_spacing_ok'] is None
    assert result['checks']['all_ok'] is None
    assert any('stirrup_transverse_spacing_ok' in w['detail'] for w in result['warnings']
               if w['code'] == 'assessment_incomplete')


def test_multiple_rows_without_new_fields_still_sum_per_row():
    """Motoren tåler at `kind`/`leg_y` mangler: flere rader summeres per rad, men
    `s_t`-kontrollen legges ikke på uten beinposisjoner."""
    p = payload_ex3()
    for st in p['section']['shear']['stirrups']:
        st.pop('kind')
        st.pop('leg_y')
    result = engine.run(p)
    sh = _shear(result)
    assert near(sh['V_Rd_s'], HAND_RESULTS['ex3']['V_Rd_s'])
    assert [r['kind'] for r in sh['rows']] == ['outer', 'inner']
    assert sh['st_actual'] is None
    assert 'stirrup_transverse_spacing_ok' not in result['checks']


# ------------------------------------------------------------------ #
# SLS: s for en delt rad (spec §3.3)
# ------------------------------------------------------------------ #

def _with_sls(p):
    src = json.loads((FIXTURES / 'payload-beam-300x600-combos.json').read_text(encoding='utf-8'))
    p['sls'] = copy.deepcopy(src['sls'])
    p['loads']['combinations'].append({
        'id': 'C2', 'name': 'Quasi-permanent 1', 'type': 'quasi_permanent',
        'N_Ed': 0.0, 'M_Ed': -90e6, 'theta': 0.0, 'V_Ed': 0.0,
    })
    return p


def test_sls_spacing_of_a_shared_row_is_the_merged_gap():
    """Ø16 c200 + Ø12 c200 flettet ligger c100. Med `row` er `s = 100`; uten `row`
    (to uavhengige lag) er den som før, største per lag = 200. `phi_eq` (7.12) tar
    de blandede diameterne: (5·16² + 4·12²)/(5·16 + 4·12) = 14,5."""
    shared = engine.run(_with_sls(payload_ex1()))
    crack = shared['sls']['rows'][0]['crack']
    assert crack['bar_spacing'] == 100.0
    assert math.isclose(crack['phi_eq'], (5 * 256 + 4 * 144) / (5 * 16 + 4 * 12),
                        rel_tol=1e-12)

    engine.reset_cache()
    p = _with_sls(payload_ex1())
    for layer in p['section']['rebar']:
        layer.pop('row', None)
    assert engine.run(p)['sls']['rows'][0]['crack']['bar_spacing'] == 200.0


def _slab_strip(lid, dia, s, z, row=None):
    area = 1000.0 * _area(dia) / s
    out = {'id': lid, 'kind': 'strip', 'area': area,
           'strip': {'width': area / dia, 'height': dia, 'z': z}}
    if row is not None:
        out['row'] = row
    return out


@pytest.mark.parametrize('s2,expected', [(200.0, 100.0), (300.0, 200.0)])
def test_sls_spacing_of_a_shared_slab_row(s2, expected):
    """Plate: to striper med lik c/c forskyves s/2 (spec §4) ⇒ s/2 (antatt perfekt
    forskjøvet, grunnlag `staggered_equal`). Ulik c/c: den minste enkeltavstanden, som
    er EKSAKT største gap for to rutenett (skuffeprinsippet, `min_unequal`)."""
    p = json.loads((FIXTURES / 'payload-slab-1000x200-combos.json').read_text(encoding='utf-8'))
    p['section']['rebar'] = [_slab_strip('L1', 12.0, 200.0, -69.0, row='L1'),
                             _slab_strip('L2', 10.0, s2, -70.0, row='L1')]
    result = engine.run(p)
    crack = next(r['crack'] for r in result['sls']['rows'] if r.get('crack'))
    assert math.isclose(crack['bar_spacing'], expected, rel_tol=1e-12)
    assert crack['bar_spacing_basis'] == ('staggered_equal' if s2 == 200.0 else 'min_unequal')
    assert 'bar_spacing_lower' not in crack


def _slab_qp(rebar, m_ed=-30e6):
    p = json.loads((FIXTURES / 'payload-slab-1000x200-combos.json').read_text(encoding='utf-8'))
    p['section']['rebar'] = rebar
    p['section'].pop('shear', None)
    p['loads']['combinations'] = [{'id': 'C1', 'name': 'QP', 'type': 'quasi_permanent',
                                   'N_Ed': 0.0, 'M_Ed': m_ed, 'theta': 0.0, 'V_Ed': 0.0}]
    p['sls'].update({'w_max': 0.3, 'w_max_source': 'class', 'w_max_reason': None,
                     'exposure_class': 'XC3'})
    result = engine.run(p)
    return next(r['crack'] for r in result['sls']['rows'] if r.get('crack'))


def test_sls_three_strips_take_the_larger_sr_max_when_the_bounds_straddle():
    """Tre striper Ø10 c250/c300/c400 i én rad: største gap ligger mellom perfekt
    forskjøvet 1/(1/250 + 1/300 + 1/400) = 101,7 og minste c/c 250 — og terskelen
    5(c + Ø/2) = 150 ligger mellom. Da tas den STØRSTE s_r,max av de to grenene."""
    crack = _slab_qp([_slab_strip('L1', 10.0, 250.0, -70.0, row='L1'),
                      _slab_strip('L2', 10.0, 300.0, -70.0, row='L1'),
                      _slab_strip('L3', 10.0, 400.0, -70.0, row='L1')])
    assert crack['bar_spacing_basis'] == 'bounds'
    assert math.isclose(crack['bar_spacing'], 250.0, rel_tol=1e-12)
    assert math.isclose(crack['bar_spacing_lower'], 1 / (1 / 250 + 1 / 300 + 1 / 400),
                        rel_tol=1e-12)
    assert crack['bar_spacing_lower'] <= crack['spacing_threshold'] < crack['bar_spacing']
    assert crack['sr_max_branch_from_bounds'] is True
    assert crack['sr_max'] == max(crack['sr_max_close'], crack['sr_max_far'])


def test_sls_three_strips_with_both_bounds_on_one_side_use_that_branch():
    """Ø8 c100/c120/c140: øvre grense 100 < terskelen 5(25 + 4) = 145 ⇒ begge grenser
    under terskelen, nær-grenen, uten å ta den største."""
    crack = _slab_qp([_slab_strip('L1', 8.0, 100.0, -71.0, row='L1'),
                      _slab_strip('L2', 8.0, 120.0, -71.0, row='L1'),
                      _slab_strip('L3', 8.0, 140.0, -71.0, row='L1')])
    assert crack['bar_spacing_basis'] == 'bounds'
    assert crack['bar_spacing'] <= crack['spacing_threshold']
    assert crack['sr_max_branch_from_bounds'] is False
    assert crack['sr_max_branch'] == 'close'
    assert crack['sr_max'] == crack['sr_max_close']
