"""The heating study: a made-up case with a known answer, and an up-to-date website file."""
import json

import numpy as np
import pytest

import heating as h
from evaluate import ROOT, load_trips
from test_model import trips  # noqa: F401  the made-up trips


def test_finds_a_known_share(trips):  # noqa: F811
    """Cold costs 0.5 points per 100 km and degree. We let extra power be 0.2 of that: 40%."""
    cold = np.maximum(0, 20 - trips.temp_c)
    trips = trips.assign(extra=0.2 * cold * trips.km / 100)
    everything, rest = h.cold_effect(trips)
    assert everything - rest == pytest.approx(0.2)
    assert h.share(trips) == pytest.approx(0.4, abs=0.1)


def test_power_becomes_battery_points(trips):  # noqa: F811
    # 2.9 kW for one hour is 2.9 kWh: 5% of a 58 kWh battery.
    trip = trips.head(2).assign(extra_kw=2.9, km=60.0, avg_kmh=60.0, extra_known=[1.0, 0.5])
    result = h.add_extra_points(trip)
    assert result.extra.tolist() == pytest.approx([5.0])  # the second trip is left out: power half unknown


def test_website_file_is_up_to_date():
    if not (ROOT / "data" / "drives.csv").exists():
        pytest.skip("needs the raw data: run src/build_trips.py first")
    saved = json.loads((ROOT / "docs" / "data" / "heating.json").read_text(encoding="utf-8"))
    now = h.add_extra_points(load_trips())
    assert saved["trips"] == len(now) == sum(band["trips"] for band in saved["bands"])
    assert saved["share"] == pytest.approx(h.share(now), abs=1e-5)
