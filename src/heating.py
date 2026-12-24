"""How much of the extra battery use in the cold goes to heating?

The cars record their "extra power": heating, air conditioning and other systems, everything
except the motor. We subtract that energy from each trip and look at what is left of the cold effect.

Added after the main results. The model on the website does not use this signal, because
nobody knows it before a trip.
Run after build_trips.py: python src/heating.py. Writes docs/data/heating.json
"""
import json

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

import model as m
from decide import KWH
from evaluate import COLD_C, ROOT, load_trips

KNOWN = 0.8     # the power must be recorded for at least this share of the trip
SHORT_KM = 15
MIN_TRIPS = 40  # cars with fewer trips are too few to look at alone
BANDS = {"Below 0 °C": (-50, 0), "0 to 5 °C": (0, 5), "5 to 10 °C": (5, 10), "10 to 15 °C": (10, 15),
         "15 to 20 °C": (15, 20), "20 to 25 °C": (20, 25), "Above 25 °C": (25, 60)}


def add_extra_points(trips):
    """Battery points that went to extra consumers: power x time, as a share of the battery."""
    trips = trips[trips.extra_known >= KNOWN]
    return trips.assign(extra=trips.extra_kw * trips.km / trips.avg_kmh / KWH * 100)


def cold_effect(trips):
    """Points per 100 km for every degree below 20 °C: with all battery use, and without the extra power."""
    without = trips.assign(used=trips.used - trips.extra)
    return m.fit_linear(trips).coef_[0], m.fit_linear(without).coef_[0]


def share(trips):
    """The part of the cold effect that disappears when the extra power is taken out."""
    everything, rest = cold_effect(trips)
    return 1 - rest / everything


def share_range(trips, draws=1000):
    """Draw seven cars again and again, with repeats: how much does the share move?"""
    cars = [car for _, car in trips.groupby("vehicle_id")]
    picks = np.random.default_rng(0).integers(0, len(cars), (draws, len(cars)))
    return np.quantile([share(pd.concat([cars[i] for i in pick])) for pick in picks], [0.025, 0.975])


def points_per_extra_point(trips):
    """A check of the signal: one point of extra power should cost about one point of battery."""
    inputs = np.column_stack([m.features(trips), trips.extra / trips.km * 100])
    return LinearRegression().fit(inputs, m.rate(trips), sample_weight=trips.km).coef_[-1]


def cold_per_hour(trips):
    """Degrees below 20 °C times the hours that 100 km take. Heating runs by the hour, not by the km."""
    return np.maximum(0, m.COMFORT_C - trips.temp_c) * 100 / trips.avg_kmh


def try_inputs(trips, inputs):
    """Hide one car at a time, as in evaluate.py. Returns the average error, and how far
    short cold trips are off in one direction (points per 100 km, plus = used more than predicted)."""
    predicted = trips.used * np.nan
    for car in trips.vehicle_id.unique():
        hidden = trips.vehicle_id == car
        fit = LinearRegression().fit(inputs(trips[~hidden]), m.rate(trips[~hidden]), sample_weight=trips.km[~hidden])
        predicted[hidden] = fit.predict(inputs(trips[hidden])) * trips.km[hidden] / 100
    miss = trips.used - predicted
    short_cold = (trips.km <= SHORT_KM) & (trips.temp_c < COLD_C)
    return {"error": miss.abs().groupby(trips.vehicle_id).mean().mean(),
            "short_cold": (miss / trips.km * 100)[short_cold].mean()}


def main():
    trips = add_extra_points(load_trips())
    everything, rest = cold_effect(trips)
    low, high = share_range(trips)
    big = {name: car for name, car in trips.groupby("vehicle_id") if len(car) >= MIN_TRIPS}
    result = {
        "trips": len(trips),
        "bands": [{"name": name, "kw": trips.extra_kw[rows].mean(), "trips": int(rows.sum())}
                  for name, (start, end) in BANDS.items() for rows in [(trips.temp_c >= start) & (trips.temp_c < end)]],
        "cold_all": everything, "cold_rest": rest,
        "share": 1 - rest / everything, "share_low": low, "share_high": high,
        "share_per_car": {name: share(car) for name, car in big.items()},
        "signal_check": points_per_extra_point(trips),
        "signal_check_per_car": {name: points_per_extra_point(car) for name, car in big.items()},
        "now": try_inputs(trips, m.features),
        "with_hours": try_inputs(trips, lambda t: np.column_stack([m.features(t), cold_per_hour(t)])),
    }
    result = json.loads(json.dumps(result), parse_float=lambda x: round(float(x), 6))
    (ROOT / "docs" / "data" / "heating.json").write_text(
        json.dumps(result, indent=1, ensure_ascii=False), encoding="utf-8", newline="\n")
    print(json.dumps(result, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
