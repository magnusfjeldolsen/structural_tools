"""test_v6_examples_end_to_end.py — v6-eksemplene hele veien: appens payload → motor →
håndregning (sak #102, spec §7–§8).

`test_bar_groups.py` binder motoren til håndregningen med payloader skrevet for hånd.
Her er payloadene det APPEN sender for eksempelfilene (`examples/*.json` lastet som
«Load JSON», bygd med `buildPayload`), lagret av `tests/gen-v6-example-payloads.mjs` i
`tests/fixtures/payload-v6-*.json`. `v6-examples.test.mjs` påstår at fila er nøyaktig
det JS gir i dag, så kjeden fil → store → payload → CPython-motor → håndregning er
lukket uten at pytest trenger node eller JS trenger Python.

Kravene: eksemplene er gyldige snitt (alle kontroller `True`, ingen advarsler), ULS
ligger på 60–90 % utnyttelse, SLS-kombinasjonen gir en rissvidde, og motoren stemmer
med håndregningen innen 0,5 %.
"""

from __future__ import annotations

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

HAND_TOL = 5e-3

EXAMPLES = {
    'ex1': 'ex1-wide-beam-two-groups',
    'ex2': 'ex2-beam-interleaved-and-link',
    'ex3': 'ex3-mixed-fywk',
    'ex4': 'ex4-reference-single-group',
}


def _load_hand():
    path = MODULE_DIR / 'docs' / 'bar-groups-hand-calc.py'
    spec = importlib.util.spec_from_file_location('csc_bar_groups_hand_e2e', path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


HAND = _load_hand()
HAND_RESULTS = HAND.results()
HAND_GEOMETRY = HAND.example_geometry()


def _payload(key):
    path = FIXTURES / f'payload-v6-{EXAMPLES[key]}.json'
    return json.loads(path.read_text(encoding='utf-8'))


@pytest.fixture(autouse=True)
def _fresh_section():
    engine.reset_cache()
    yield
    engine.reset_cache()


def near(a, b, rel=HAND_TOL):
    return math.isclose(a, b, rel_tol=rel, abs_tol=1e-9)


@pytest.mark.parametrize('key', sorted(EXAMPLES))
def test_app_payload_carries_the_hand_calc_geometry(key):
    """Samme jern og samme bein som håndregningen plasserer selv (v6 §1)."""
    p = _payload(key)
    geo = HAND_GEOMETRY[key]
    assert p['section']['b'] == geo['b'] and p['section']['h'] == geo['h']
    ours = sorted((round(b['y'], 9), round(b['z'], 9), b['dia'])
                  for layer in p['section']['rebar'] for b in layer['bars'])
    hand = sorted((round(y, 9), round(z, 9), dia) for (y, z, dia, _l) in geo['bars'])
    assert ours == hand
    sts = p['section']['shear']['stirrups']
    assert [s['id'] for s in sts] == [r['id'] for r in geo['rows']]
    for st, row in zip(sts, geo['rows']):
        assert st['dia'] == row['dia'] and st['spacing'] == row['s']
        assert st['legs'] == row['legs'] and st['fywk'] == row['fywk']
        if key != 'ex4':            # ex4 er gammel form: ingen `leg_y` i payloaden
            assert st['leg_y'] == pytest.approx(row['leg_y'])
    uls = [c for c in p['loads']['combinations'] if c['type'] == 'uls']
    assert uls[0]['M_Ed'] == geo['M_Ed'] and uls[0]['V_Ed'] == geo['V_Ed']


@pytest.mark.parametrize('key', sorted(EXAMPLES))
def test_app_payload_through_engine_matches_hand_calc(key):
    hand = HAND_RESULTS[key]
    result = engine.run(_payload(key))
    assert result['ok'] is True

    assert near(abs(result['bending']['M_Rd']), hand['M_Rd'])
    uls = next(c for c in result['bending']['combinations'] if c['shear']
               and c['shear'].get('evaluated'))
    sh = uls['shear']
    for k in ('Asl', 'd', 'z', 'V_Rd_c', 'V_Rd_s', 'V_Rd_max', 'V_Rd', 'asw_s',
              'asw_s_min', 'sl_max', 'st_max'):
        assert near(sh[k], hand[k]), (k, sh[k], hand[k])
    if key != 'ex4':
        assert near(sh['st_actual'], hand['st_actual'])
        rows = {r['id']: r for r in sh['rows']}
        for rid, hr in hand['rows'].items():
            assert near(rows[rid]['V_Rd_s'], hr['V_Rd_s'])
            assert rows[rid]['counted'] is True


@pytest.mark.parametrize('key', sorted(EXAMPLES))
def test_examples_are_valid_sections_with_meaningful_utilisation(key):
    """Spec §7: eksemplene skal være gyldige snitt som regnes — alle kontroller oppfylt,
    ingen advarsler — med ULS på 60–90 % og en kvasi-permanent SLS med rissvidde."""
    result = engine.run(_payload(key))
    assert all(v is True for v in result['checks'].values()), result['checks']
    assert [w['code'] for w in result['warnings']] == []

    hand = HAND_RESULTS[key]
    geo = HAND_GEOMETRY[key]
    assert 0.6 <= abs(geo['M_Ed']) / hand['M_Rd'] <= 0.9
    assert 0.6 <= geo['V_Ed'] / hand['V_Rd'] <= 0.9

    sls = result['sls']['rows']
    assert [r['type'] for r in sls] == ['quasi_permanent']
    crack = sls[0]['crack']
    assert sls[0]['cracked'] is True and crack['ok'] is True
    assert 0.0 < crack['w_k'] <= crack['w_max']
