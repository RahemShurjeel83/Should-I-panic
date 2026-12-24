"""The charging decision: counts checked by hand, and no peeking at the hidden car."""
import json

import numpy as np
import pandas as pd
import pytest

import decide as d
from evaluate import ROOT
from test_model import trips  # noqa: F401  the made-up trips


def test_counts_by_hand():
    # Two trips, both predicted at 20 points. One really used 25, the other 10.
    c = d.count(pd.Series([25.0, 10.0]), np.array([20.0, 20.0]))
    assert c["short"][0] == 1 and c["extra"][0] == pytest.approx(10)    # charge 20: one is 5 short
    assert c["short"][25] == 0 and c["extra"][25] == pytest.approx(15)  # charge 25: just enough
    # A car cannot be charged above 100%.
    assert d.count(pd.Series([50.0]), np.array([80.0]))["extra"][100] == pytest.approx(50)


def test_cheapest_margin_by_hand():
    c = d.count(pd.Series([25.0, 10.0]), np.array([20.0, 20.0]))
    cars = {"A": {"choose": c, "test": c}}
    # Running short costs a lot: take the 25% margin. It costs almost nothing: take none.
    assert d.best_plan(cars, minutes_short=60, charger_kw=50)["margin"] == 25
    assert d.best_plan(cars, minutes_short=0.1, charger_kw=50)["margin"] == 0


def test_margin_is_chosen_without_the_hidden_car(trips):  # noqa: F811
    changed = trips.copy()
    changed.loc[changed.vehicle_id == "A", "used"] *= 1.5
    before, after = d.tables(trips), d.tables(changed)
    for method in d.METHODS:
        for key in ["short", "extra"]:
            assert np.allclose(before[method]["A"]["choose"][key], after[method]["A"]["choose"][key])
            # The result on car A itself must change. This proves the test can fail.
            assert not np.allclose(before[method]["A"]["test"][key], after[method]["A"]["test"][key])


def test_starting_level_is_not_used(trips):  # noqa: F811
    """It is what the fleet decides, so changing it must not change the plan."""
    other = trips.assign(start_soc=trips.start_soc.to_numpy()[::-1])
    assert np.allclose(d.predict_other_cars(trips, "model"), d.predict_other_cars(other, "model"))


def test_table_and_website_agree():
    fleet = json.loads((ROOT / "docs" / "data" / "fleet.json").read_text(encoding="utf-8"))
    n = json.loads((ROOT / "results" / "results.json").read_text(encoding="utf-8"))["trips"]
    for row in pd.read_csv(ROOT / "results" / "fleet.csv").itertuples():
        for name in ["model", "rule"]:
            plan = d.best_plan(fleet["counts"][name], row.minutes_short, row.charger_kw)
            assert plan["margin"] == getattr(row, name + "_margin")
            assert plan["minutes"] / n == pytest.approx(getattr(row, name), abs=0.006)
