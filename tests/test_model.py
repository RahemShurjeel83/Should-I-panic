"""Leakage and likely range, tested on made-up trips."""
import numpy as np
import pandas as pd
import pytest

import evaluate
import model as m


@pytest.fixture
def trips():
    """Four cars, 60 trips each, made from a known formula plus noise."""
    rng = np.random.default_rng(1)
    n = 240
    t = pd.DataFrame({
        "vehicle_id": np.repeat(["A", "B", "C", "D"], n // 4),
        "trip_no": range(1, n + 1),
        "km": rng.uniform(10, 200, n), "temp_c": rng.uniform(-8, 35, n),
        "start_soc": rng.uniform(30, 95, n), "avg_kmh": rng.uniform(20, 120, n),
    })
    per_100 = 25 + 0.5 * np.maximum(0, 20 - t.temp_c) + 6 * (t.avg_kmh / 100) ** 2
    t["used"] = (per_100 + rng.normal(0, 3, n)) * t.km / 100
    return t


def test_linear_model_finds_the_known_formula(trips):
    linear = m.fit_linear(trips)
    assert linear.intercept_ == pytest.approx(25, abs=2.5)
    assert linear.coef_ == pytest.approx([0.5, 0, 6], abs=1.5)


def test_hidden_car_cannot_influence_its_own_prediction(trips):
    """Change the battery use of car A completely: predictions for A must stay the same."""
    changed = trips.copy()
    changed.loc[changed.vehicle_id == "A", "used"] *= 5
    a = trips.vehicle_id == "A"
    before, after = evaluate.predict_hidden(trips), evaluate.predict_hidden(changed)
    own_past = "recent usage"  # the only one allowed to use the car's own earlier trips
    columns = [c for c in before if c != own_past]
    pd.testing.assert_frame_equal(before.loc[a, columns], after.loc[a, columns])
    # Other cars do learn from A, so theirs must change. This proves the test can fail.
    assert not np.allclose(before.loc[~a, "linear"], after.loc[~a, "linear"])


def test_recent_usage_only_looks_back(trips):
    car = trips[trips.vehicle_id == "A"]
    changed = car.copy()
    changed.iloc[30:, changed.columns.get_loc("used")] *= 5  # change trip 30 and later
    before, after = m.predict_recent(trips, car), m.predict_recent(trips, changed)
    assert np.allclose(before.iloc[:31], after.iloc[:31])  # trip 30 itself is not affected
    assert not np.allclose(before.iloc[31:], after.iloc[31:])


def test_likely_range_holds_about_80_percent(trips):
    out = evaluate.predict_hidden(trips)
    inside = (trips.used >= out.low) & (trips.used <= out.high)
    assert 0.70 < inside.mean() < 0.90
    assert (out.low < out.linear).all() and (out.linear < out.high).all()


def test_likely_range_grows_with_distance(trips):
    out = evaluate.predict_hidden(trips)
    width = out.high - out.low
    for car in "ABCD":
        rows = trips.vehicle_id == car
        assert np.allclose(width[rows] / trips.km[rows], (width / trips.km)[rows].iloc[0])


def test_shared_trips_match_the_full_table():
    """trips/trips.csv holds the same trips as data/drives.csv, and no dates."""
    shared = pd.read_csv(evaluate.ROOT / "trips" / "trips.csv")
    assert list(shared) == evaluate.COLUMNS and len(shared) == 684
    for _, car in shared.groupby("vehicle_id"):
        assert sorted(car.trip_no) == list(range(1, len(car) + 1))
    if (evaluate.ROOT / "data" / "drives.csv").exists():
        pd.testing.assert_frame_equal(shared, evaluate.load_trips(), check_exact=True)
