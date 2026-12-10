"""test_v6_st_rule.py — s_t (EC2 9.2.2(8)) og tellende bøylerader, motorsiden.

Samme fasit som `tests/v6-st-rule.test.mjs` leser for skjemaet
(`fixtures/v6-st-cases.json`): regelen i `engine._stirrup_st_actual` og i
`section.js:stirrupStActual` skal gi de samme tallene, ellers sier skjemaet «OK» der
motoren melder brudd (eller omvendt). I tillegg: gjennomgangens payload-vakter og
EC2 9.2.2(4)-kontrollen.
"""

from __future__ import annotations

import copy
import json
import math
import pathlib
import sys

import pytest

MODULE_DIR = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = MODULE_DIR / 'tests' / 'fixtures'
sys.path.insert(0, str(MODULE_DIR / 'python'))

import engine  # noqa: E402

CASES = json.loads((FIXTURES / 'v6-st-cases.json').read_text(encoding='utf-8'))['cases']


@pytest.fixture(autouse=True)
def _fresh_section():
    engine.reset_cache()
    yield
    engine.reset_cache()


@pytest.mark.parametrize('case', CASES, ids=[c['name'] for c in CASES])
def test_st_rule_matches_the_shared_fixture(case):
    rows = engine._stirrup_rows(case['rows'], case['sl_max'])
    st, reason = engine._stirrup_st_actual(rows)
    exp = case['expected']
    if exp['st_actual'] is None:
        assert st is None
    else:
        assert math.isclose(st, exp['st_actual'], rel_tol=0, abs_tol=1e-9)
    assert reason == exp['reason']
    assert [r['id'] for r in rows if r['counted']] == exp['counted']


def _ex1():
    return json.loads((FIXTURES / 'payload-v6-ex1-wide-beam-two-groups.json')
                      .read_text(encoding='utf-8'))


def _ex2():
    return json.loads((FIXTURES / 'payload-v6-ex2-beam-interleaved-and-link.json')
                      .read_text(encoding='utf-8'))


def _codes(result):
    return [w['code'] for w in result['warnings']]


def test_full_run_c150_inner_row_fails_st():
    """Gjennomgangens tilfelle A gjennom hele motoren: før s_t = 200 (bestått)."""
    p = _ex1()
    p['section']['shear']['stirrups'][1]['spacing'] = 150.0
    r = engine.run(p)
    sh = r['bending']['combinations'][0]['shear']
    assert sh['st_actual'] == 560.0
    assert r['checks']['stirrup_transverse_spacing_ok'] is False
    assert 'stirrup_transverse_spacing_exceeded' in _codes(r)


@pytest.mark.parametrize('mutate,code', [
    (lambda st: st[1].update({'spacing': 0.0}), 'stirrup_row_spacing_invalid'),
    (lambda st: st[1].update({'spacing': -100.0}), 'stirrup_row_spacing_invalid'),
    (lambda st: st[1].update({'dia': -10.0}), 'stirrup_row_invalid'),
    (lambda st: st[1].update({'legs': 0}), 'stirrup_row_invalid'),
    (lambda st: st[1].update({'fywk': 0.0}), 'stirrup_row_no_fywk'),
])
def test_an_unusable_row_is_not_counted_and_is_named(mutate, code):
    p = _ex1()
    mutate(p['section']['shear']['stirrups'])
    r = engine.run(p)
    sh = r['bending']['combinations'][0]['shear']
    rows = {row['id']: row for row in sh['rows']}
    assert rows['S2']['counted'] is False
    assert code in _codes(r)
    # Og ingen «holdt utenfor på grunn av avstanden» for en rad som er ubrukelig.
    assert 'stirrup_row_ignored_spacing' not in _codes(r)


def test_leg_y_length_mismatch_is_ignored_with_a_reason():
    p = _ex1()
    p['section']['shear']['stirrups'][0]['leg_y'] = [-460.0, 0.0, 460.0]
    r = engine.run(p)
    assert r['bending']['combinations'][0]['shear']['st_actual'] is None
    assert r['checks']['stirrup_transverse_spacing_ok'] is None
    assert 'stirrup_row_leg_y_mismatch' in _codes(r)
    incomplete = next(w for w in r['warnings'] if w['code'] == 'assessment_incomplete')
    assert 'outer stirrup row has no usable leg positions' in incomplete['detail']


def test_leg_y_mismatch_counts_the_smaller_number_of_legs_in_asw():
    # Sluttrunden: `legs` og `leg_y` uenige -> A_sw med min(legs, len(leg_y)) bein.
    # MÅLT før: S2 med legs = 4 og to posisjoner telte fire bein i A_sw/s.
    p = _ex1()
    st = p['section']['shear']['stirrups']
    ref = engine.run(copy.deepcopy(p))['bending']['combinations'][0]['shear']
    s2 = st[1]
    legs_before = s2['legs']
    s2['leg_y'] = s2['leg_y'][:1]
    sh = engine.run(p)['bending']['combinations'][0]['shear']
    rows = {row['id']: row for row in sh['rows']}
    ref_rows = {row['id']: row for row in ref['rows']}
    assert rows['S2']['asw_s'] == pytest.approx(ref_rows['S2']['asw_s'] / legs_before)
    # Flere posisjoner enn bein: legs gjelder.
    s2['leg_y'] = [-1.0, 0.0, 1.0, 2.0, 3.0]
    engine.reset_cache()
    sh = engine.run(p)['bending']['combinations'][0]['shear']
    rows = {row['id']: row for row in sh['rows']}
    assert rows['S2']['asw_s'] == pytest.approx(ref_rows['S2']['asw_s'])


def test_link_only_payload_has_no_outer_and_no_st():
    p = _ex1()
    p['section']['shear']['stirrups'] = [{
        'id': 'S1', 'dia': 10.0, 'spacing': 100.0, 'legs': 6, 'fywk': 500.0, 'alpha': 90.0,
        'kind': 'link', 'leg_y': [-460.0, -276.0, -92.0, 92.0, 276.0, 460.0]}]
    r = engine.run(p)
    assert r['checks']['stirrup_transverse_spacing_ok'] is None
    assert 'stirrup_no_outer_row' in _codes(r)
    # Bare bindere: ingen lukket bøyle bærer β3·V_Ed (9.2.2(4)).
    assert r['checks']['stirrup_link_share_ok'] is False
    assert 'stirrup_link_share_low' in _codes(r)


def test_excluded_row_no_longer_fails_spacing_or_all_ok():
    """Eks. 1 med S3 på c300 (> s_l,max): holdt utenfor, advarsel, men
    `stirrup_spacing_ok` og `all_ok` står (gjennomgangsrunden)."""
    p = _ex1()
    p['section']['shear']['stirrups'][2]['spacing'] = 300.0
    r = engine.run(p)
    assert 'stirrup_row_ignored_spacing' in _codes(r)
    assert r['checks']['stirrup_spacing_ok'] is True


def test_spacing_exceeded_text_does_not_blame_spacing_of_a_row_without_fywk():
    """Ytre c200 med f_ywk = 0 oppfyller s_l,max men kan ikke telles; indre c300 bærer
    alene. Teksten skal si at S1 oppfyller kravet, ikke at «ingen rad» gjør det."""
    p = _ex1()
    st = p['section']['shear']['stirrups']
    st[0]['fywk'] = 0.0
    st[1]['spacing'] = 300.0
    del st[2]
    r = engine.run(p)
    assert r['checks']['stirrup_spacing_ok'] is False
    w = next(w for w in r['warnings'] if w['code'] == 'stirrup_spacing_exceeded')
    assert 'S1 meet s_l,max but cannot be counted' in w['message']


def test_no_fywk_at_all_leaves_the_minimum_unanswered():
    p = _ex1()
    for st in p['section']['shear']['stirrups']:
        st.pop('fywk')
    r = engine.run(p)
    assert r['checks']['asw_min_ok'] is None


# ------------------------------------------------------------------ #
# EC2 9.2.2(4): β3 = 0,5 av den NØDVENDIGE skjærarmeringen i lukkede bøyler
# ------------------------------------------------------------------ #

def test_link_share_ok_on_example_2():
    """Ytre Ø10 c150 bærer langt over 0,5·V_Ed = 100 kN alene."""
    r = engine.run(_ex2())
    sh = r['bending']['combinations'][0]['shear']
    assert r['checks']['stirrup_link_share_ok'] is True
    closed = next(row for row in sh['rows'] if row['id'] == 'S1')['V_Rd_s']
    assert sh['V_Rd_s_closed'] == closed
    assert closed >= engine.BETA3_CLOSED_SHARE * sh['V_Ed']


def test_link_share_fails_when_links_carry_most():
    """Ytre Ø6 c150 + to bindere Ø12 c150: lukket V_Rd,s ≈ 0,377·z·f_ywd < 0,5·V_Ed."""
    p = _ex2()
    p['section']['shear']['stirrups'] = [
        {'id': 'S1', 'dia': 6.0, 'spacing': 150.0, 'legs': 2, 'fywk': 500.0, 'alpha': 90.0,
         'kind': 'outer', 'leg_y': [-162.0, 162.0]},
        {'id': 'S2', 'dia': 12.0, 'spacing': 150.0, 'legs': 1, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'link', 'leg_y': [-71.25]},
        {'id': 'S3', 'dia': 12.0, 'spacing': 150.0, 'legs': 1, 'fywk': 500.0,
         'alpha': 90.0, 'kind': 'link', 'leg_y': [71.25]},
    ]
    r = engine.run(p)
    sh = r['bending']['combinations'][0]['shear']
    assert sh['V_Ed'] > sh['V_Rd_c']
    assert sh['V_Rd_s_closed'] < 0.5 * sh['V_Ed']
    assert r['checks']['stirrup_link_share_ok'] is False
    assert r['checks']['all_ok'] is False
    w = next(w for w in r['warnings'] if w['code'] == 'stirrup_link_share_low')
    assert 'beta3' in w['message']


def test_link_share_not_required_below_vrdc():
    p = _ex2()
    p['section']['shear']['stirrups'][0]['dia'] = 6.0
    p['section']['shear']['stirrups'][1].update({'dia': 16.0, 'spacing': 150.0})
    p['loads']['combinations'][0]['V_Ed'] = 50e3
    r = engine.run(p)
    sh = r['bending']['combinations'][0]['shear']
    assert sh['V_Ed'] <= sh['V_Rd_c']
    assert r['checks']['stirrup_link_share_ok'] is True


def test_single_row_old_payload_has_no_link_share_key():
    p = json.loads((FIXTURES / 'payload-v6-ex4-reference-single-group.json')
                   .read_text(encoding='utf-8'))
    r = engine.run(p)
    assert 'stirrup_link_share_ok' not in r['checks']
    sh = r['bending']['combinations'][0]['shear']
    assert 'asw_s_equiv' not in sh and 'V_Rd_s_closed' not in sh


# ------------------------------------------------------------------ #
# asw_s_equiv: sammenliknbar med asw_s_min ved blandet f_ywk
# ------------------------------------------------------------------ #

def test_asw_s_equiv_is_the_force_sum_in_the_lowest_fywk():
    p = json.loads((FIXTURES / 'payload-v6-ex3-mixed-fywk.json').read_text(encoding='utf-8'))
    sh = engine.run(p)['bending']['combinations'][0]['shear']
    assert math.isclose(sh['asw_s_equiv'], sh['asw_s_fywk'] / 400.0, rel_tol=1e-12)
    # Samme ulikhet i begge former.
    assert (sh['asw_s_equiv'] >= sh['asw_s_min']) == (sh['asw_s_fywk'] >= sh['asw_s_fywk_min'])
    assert sh['asw_s_equiv'] > sh['asw_s']


def test_asw_s_equiv_equals_asw_s_with_one_fywk():
    sh = engine.run(_ex1())['bending']['combinations'][0]['shear']
    assert math.isclose(sh['asw_s_equiv'], sh['asw_s'], rel_tol=1e-12)
