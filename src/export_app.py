"""Fit the final model on all seven cars and write the files the website reads.

Run after evaluate.py: python src/export_app.py
"""
import json

import numpy as np

import model as m
from evaluate import ROOT, load_trips, predict_hidden

GAME_TRIPS = 40
GAME_MIN_KM = 25  # shorter trips use too little battery to make a fun guess
SEED = 0


def final_model(trips):
    linear = m.fit_linear(trips)
    cold, start, speed = linear.coef_
    low, high = m.range_width(trips)
    return {
        # Battery % used per 100 km =
        #   base + cold x degrees below comfort_c + start x starting % + speed x (km/h / 100)^2
        "base": linear.intercept_, "cold": cold, "start": start, "speed": speed,
        "comfort_c": m.COMFORT_C,
        # Likely range: this much less or more battery used, per km.
        "range_low": low, "range_high": high,
        # What the data covers. Beyond it the website says that the prediction is untested.
        "limits": {c: [trips[c].min(), trips[c].max()]
                   for c in ["km", "temp_c", "start_soc", "avg_kmh"]},
    }


def main():
    trips = load_trips()
    out = predict_hidden(trips)
    cars = {car: i + 1 for i, car in enumerate(sorted(trips.vehicle_id.unique()))}
    results = json.loads((ROOT / "results" / "results.json").read_text(encoding="utf-8"))
    app = {"model": final_model(trips), "results": results, "cars": cars}

    rows = [{"car": cars[t.vehicle_id], "km": round(t.km, 1), "temp_c": round(t.temp_c, 1),
             "start_soc": round(t.start_soc, 1), "avg_kmh": round(t.avg_kmh, 1),
             "used": round(t.used, 1),
             # Predicted without this car: by the model, and by the simple rule (same usage per km).
             "model": round(out.linear[t.Index], 1), "rule": round(out["same usage per km"][t.Index], 1)}
            for t in trips.itertuples()]
    # The game: random trips with a fixed seed.
    long_enough = trips.index[trips.km >= GAME_MIN_KM]
    chosen = np.random.default_rng(SEED).choice(long_enough, GAME_TRIPS, replace=False)
    game = [int(i) for i in chosen]

    folder = ROOT / "docs" / "data"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "model.json").write_text(json.dumps(app, indent=1), encoding="utf-8", newline="\n")
    (folder / "trips.json").write_text(json.dumps({"trips": rows, "game": game}), encoding="utf-8", newline="\n")
    print(json.dumps(app["model"], indent=1))


if __name__ == "__main__":
    main()
