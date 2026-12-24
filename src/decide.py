"""From prediction to decision: how much should a fleet charge before each trip?

Charging too little: the car runs short. Charging too much: somebody waits longer than needed.
This is about charging right before a trip. A car that charges overnight should simply be full.
The plan is: charge = predicted use + a safety margin. Which margin costs the least time?

This file only counts, for every margin, how often cars run short and how many points are
charged but not needed for this trip. What a minute is worth is set by the visitor (docs/model.js, bestPlan).

Run after build_trips.py: python src/decide.py
"""
import json

import numpy as np
import pandas as pd

import model as m
from evaluate import ROOT, load_trips

MARGINS = np.arange(0, 101)  # safety margin: % added to the predicted use
KWH = 58                     # usable battery size of all seven cars


def without_start(trips):
    """The starting level is what we are deciding here, so the model must not use it.
    With the same value everywhere, the regression learns nothing from it."""
    return trips.assign(start_soc=0)


METHODS = {"model": lambda train, test: m.predict(m.fit_linear(without_start(train)), without_start(test)),
           "rule": lambda train, test: m.average_rate(train) * test.km / 100}


def predict_other_cars(trips, method):
    """Predict every trip without using its own car."""
    predicted = trips.used * np.nan
    for car in trips.vehicle_id.unique():
        hidden = trips.vehicle_id == car
        predicted[hidden] = METHODS[method](trips[~hidden], trips[hidden])
    return predicted


def count(used, predicted):
    """For every margin: trips that run short, and battery points charged but not needed."""
    charged = np.minimum(100, np.outer(1 + MARGINS / 100, predicted))
    extra = charged - used.to_numpy()
    return {"short": (extra < 0).sum(axis=1), "extra": np.maximum(0, extra).sum(axis=1)}


def tables(trips):
    """Per method and car: counts to choose the margin on (the other six cars, predicted
    without the hidden car) and counts to test it on (the hidden car itself)."""
    result = {}
    for method in METHODS:
        predicted = predict_other_cars(trips, method)
        result[method] = {}
        for car in sorted(trips.vehicle_id.unique()):
            hidden = trips.vehicle_id == car
            six = trips[~hidden]
            result[method][car] = {"choose": count(six.used, predict_other_cars(six, method)),
                                   "test": count(trips.used[hidden], predicted[hidden])}
    return result


def best_plan(cars, minutes_short, charger_kw):
    """Minutes lost per trip when the margin is chosen on six cars and used on the seventh."""
    minutes_per_point = KWH / 100 / charger_kw * 60
    cost = lambda c: np.array(c["short"]) * minutes_short + np.array(c["extra"]) * minutes_per_point
    picked = {car: int(np.argmin(cost(c["choose"]))) for car, c in cars.items()}
    curve = sum(cost(c["test"]) for c in cars.values())
    return {
        "margin": int(np.argmin(curve)),  # what we would use for a new car
        "no_margin": curve[0],
        "minutes": sum(cost(c["test"])[picked[car]] for car, c in cars.items()),
        "short": int(sum(c["test"]["short"][picked[car]] for car, c in cars.items())),
        "per_car": {car: float(cost(c["test"])[picked[car]]) for car, c in cars.items()},
    }


def export(trips):
    """The counts the website needs. JSON turns the numpy numbers into plain ones."""
    plain = lambda c: {"short": c["short"].tolist(), "extra": c["extra"].round(1).tolist()}
    return {"kwh": KWH, "full_extra": round(float((100 - trips.used).sum()), 1),
            "counts": {method: {car: {k: plain(c) for k, c in both.items()} for car, both in cars.items()}
                       for method, cars in tables(trips).items()}}


def main():
    trips = load_trips()
    fleet = export(trips)
    (ROOT / "docs" / "data" / "fleet.json").write_text(json.dumps(fleet), encoding="utf-8", newline="\n")
    rows = []
    for minutes_short in [15, 30, 60, 120, 240]:
        for kw in [11, 50, 100]:
            plans = {name: best_plan(cars, minutes_short, kw) for name, cars in fleet["counts"].items()}
            ours, rule = plans["model"], plans["rule"]
            rows.append({
                "minutes_short": minutes_short, "charger_kw": kw,
                "model_margin": ours["margin"], "rule_margin": rule["margin"],
                "model_short": ours["short"], "rule_short": rule["short"],
                "no_margin": ours["no_margin"] / len(trips),
                "rule": rule["minutes"] / len(trips), "model": ours["minutes"] / len(trips),
                "saved_%": 100 * (1 - ours["minutes"] / rule["minutes"]),
                "cars_better": sum(ours["per_car"][c] < rule["per_car"][c] for c in ours["per_car"])})
    table = pd.DataFrame(rows).round(2)
    table.to_csv(ROOT / "results" / "fleet.csv", index=False, lineterminator="\n")
    print("minutes lost per trip, on hidden cars\n", table.to_string(index=False))


if __name__ == "__main__":
    main()
