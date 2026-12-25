"""Test every model by hiding one car at a time. Writes results/results.json.

Run: python src/evaluate.py. It works without the raw data, see load_trips.
"""
import json
from itertools import product
from pathlib import Path

import numpy as np
import pandas as pd

import model as m

ROOT = Path(__file__).resolve().parent.parent
COLD_C = 5
LONG_KM = 100
SLOW_KMH = 25


COLUMNS = ["vehicle_id", "trip_no", "km", "avg_kmh", "temp_c", "start_soc", "used", "extra_kw", "extra_known"]


def load_trips():
    """The 684 trips: from data/drives.csv if build_trips.py has made it, otherwise from the
    small file trips/trips.csv, which holds the same trips without dates."""
    if not (ROOT / "data" / "drives.csv").exists():
        return pd.read_csv(ROOT / "trips" / "trips.csv")
    drives = pd.read_csv(ROOT / "data" / "drives.csv", parse_dates=["start_time"])
    trips = drives[drives.result == "kept"].reset_index(drop=True)
    # The models need the order of a car's trips, not the dates.
    trips["trip_no"] = trips.groupby("vehicle_id").start_time.rank(method="first").astype(int)
    return trips[COLUMNS]


def predict_hidden(trips):
    """One column per model version; every row is predicted without its own car."""
    out = pd.DataFrame(index=trips.index)
    for car in trips.vehicle_id.unique():
        hidden = trips.vehicle_id == car
        train, test = trips[~hidden], trips[hidden]

        out.loc[hidden, "same usage per km"] = m.average_rate(train) * test.km / 100
        out.loc[hidden, "recent usage"] = m.predict_recent(train, test)
        linear, forest = m.fit_linear(train), m.fit_forest(train)
        out.loc[hidden, "linear"] = m.predict(linear, test)
        out.loc[hidden, "forest"] = m.predict(forest, test)
        out.loc[hidden, "linear, no speed"] = m.predict(m.fit_linear(train, False), test, False)
        out.loc[hidden, "forest, no speed"] = m.predict(m.fit_forest(train, False), test, False)
        for wrong in [-20, -10, 10, 20]:
            plan = test.assign(avg_kmh=test.avg_kmh * (1 + wrong / 100))
            out.loc[hidden, f"linear, speed {wrong:+d}%"] = m.predict(linear, plan)
            out.loc[hidden, f"forest, speed {wrong:+d}%"] = m.predict(forest, plan)

        # The range is set by errors inside the six training cars only.
        for name, power in [("", 1.0), (" square root", 0.5)]:
            low, high = m.range_width(train, power=power)
            out.loc[hidden, "low" + name] = out.loc[hidden, "linear"] + low * test.km ** power
            out.loc[hidden, "high" + name] = out.loc[hidden, "linear"] + high * test.km ** power
    return out


def score(trips, predicted, rows=slice(None)):
    """Average size of the error in battery points: per car, mean of the cars, and all trips."""
    error = (predicted - trips.used).abs()[rows]
    per_car = error.groupby(trips.vehicle_id[rows]).mean()
    return {"car_average": per_car.mean(), "all_trips": error.mean(), "per_car": per_car.to_dict()}


def check_range(trips, low, high):
    """How often is the truth inside the range, and how often is even more battery used?"""
    inside = (trips.used >= low) & (trips.used <= high)
    lengths = pd.cut(trips.km, [0, 25, 100, 400], labels=["10-25 km", "25-100 km", "over 100 km"])
    return {
        "all": inside.mean(),
        "per_car": inside.groupby(trips.vehicle_id).mean().to_dict(),
        "by_length": inside.groupby(lengths, observed=True).mean().to_dict(),
        "cold": inside[trips.temp_c < COLD_C].mean(),
        "used_more_than_range": (trips.used > high).mean(),
    }


def check_advice(trips, out, reserve=10):
    """With a 10% reserve: how often would "Go" have been right?"""
    go = trips.start_soc - out.high >= reserve
    fine = trips.start_soc - trips.used >= reserve
    return {"go": int(go.sum()), "go_but_ended_below_reserve": int((go & ~fine).sum()),
            "charge_first": int((~go).sum()), "charge_first_but_was_fine": int((~go & fine).sum())}


def count_similar(others, trip):
    """Trips by other cars with a similar temperature, speed and distance."""
    return int(((others.temp_c - trip.temp_c).abs().le(5) & (others.avg_kmh - trip.avg_kmh).abs().le(15)
                & others.km.between(trip.km / 1.5, trip.km * 1.5)).sum())


def check_unusual_trips(trips, out):
    """Is the model worse on trips that no other car made in a similar way?
    Errors are per 100 km, because unusual trips are often longer."""
    similar = pd.Series([count_similar(trips[trips.vehicle_id != t.vehicle_id], t)
                         for t in trips.itertuples()], index=trips.index)
    error = (out.linear - trips.used).abs() / trips.km * 100
    result = {}
    for name, rows in {"none": similar == 0, "1 to 4": similar.between(1, 4), "5 or more": similar >= 5}.items():
        inside = (trips.used >= out.low) & (trips.used <= out.high)
        result[name] = {"trips": int(rows.sum()), "cars": int(trips.vehicle_id[rows].nunique()),
                        "error_per_100km": error[rows].mean(), "in_range": inside[rows].mean()}
    return result


def how_sure(trips, out):
    """How sure is "better than the simple rule" with only seven cars?"""
    error = pd.DataFrame({n: (out[n] - trips.used).abs() for n in ["linear", "same usage per km"]})
    per_car = error.groupby(trips.vehicle_id).mean().to_numpy()
    # Draw seven cars again and again, with repeats, and see how the improvement moves.
    draws = np.random.default_rng(0).integers(0, 7, (20000, 7))
    model, rule = per_car[draws].mean(axis=1).T
    low, high = np.quantile(1 - model / rule, [0.025, 0.975])
    # If both were equally good, each car's difference could just as well have the other sign.
    gain = per_car[:, 1] - per_car[:, 0]
    flips = np.abs([np.mean(gain * signs) for signs in product([1, -1], repeat=7)])
    return {"low": low, "high": high, "by_luck": np.mean(flips >= abs(gain.mean()) - 1e-12)}


def check_slow_trips(trips, out):
    """The model learned that slower is cheaper. Is that true in slow traffic?"""
    slow = trips.avg_kmh < SLOW_KMH
    extra = (trips.used - out.linear) / trips.km * 100
    return {"below_kmh": SLOW_KMH, "trips": int(slow.sum()), "extra_per_100km": extra[slow].mean()}


def main():
    trips = load_trips()
    out = predict_hidden(trips)
    names = [c for c in out if not c.startswith(("low", "high"))]
    cold, long = trips.temp_c < COLD_C, trips.km > LONG_KM
    ranges = {"final": check_range(trips, out.low, out.high),
              "square root": check_range(trips, out["low square root"], out["high square root"])}
    for wrong in ["-20%", "-10%", "+10%", "+20%"]:
        shift = out[f"linear, speed {wrong}"] - out.linear
        ranges[f"speed {wrong}"] = check_range(trips, out.low + shift, out.high + shift)
    results = {
        "trips": len(trips), "n_cold": int(cold.sum()), "n_long": int(long.sum()),
        "trips_per_car": trips.groupby("vehicle_id").size().to_dict(),
        "errors": {n: score(trips, out[n]) for n in names},
        "errors_cold": {n: score(trips, out[n], cold) for n in names},
        "errors_long": {n: score(trips, out[n], long) for n in names},
        "average_miss": {n: (out[n] - trips.used).mean() for n in names},  # + = predicts too much
        "ranges": ranges,
        "advice": check_advice(trips, out),
        "similar_trips": check_unusual_trips(trips, out),
        "improvement": how_sure(trips, out),
        "slow": check_slow_trips(trips, out),
    }
    # Six decimals: the forest adds its trees in a varying order, which changes the 15th digit.
    results = json.loads(json.dumps(results), parse_float=lambda x: round(float(x), 6))
    (ROOT / "results").mkdir(exist_ok=True)
    (ROOT / "results" / "results.json").write_text(json.dumps(results, indent=1), encoding="utf-8", newline="\n")
    return trips, out, results


if __name__ == "__main__":
    trips, out, r = main()
    for part in ["errors", "errors_cold", "errors_long"]:
        table = pd.DataFrame({n: {"car avg": s["car_average"], "all": s["all_trips"], **s["per_car"]}
                              for n, s in r[part].items()}).T
        print(f"\n{part} (battery points)\n", table.round(2).to_string())
    print("\nranges and advice:", json.dumps({"ranges": r["ranges"], "advice": r["advice"]}, indent=1))
