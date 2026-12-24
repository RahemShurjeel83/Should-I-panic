"""Check the trip rules. How much do the results depend on them?

Run after build_trips.py: python src/check_rules.py
"""
import json

import numpy as np
import pandas as pd

from build_trips import DATA, SQL, load_raw

HOLE_SECONDS = 87  # the typical length of a logger gap


def compare_with_authors(drives):
    """Total km per car: ours next to the dataset authors' own trip histograms."""
    rows = []
    for car, d in drives.groupby("vehicle_id"):
        h = json.loads((DATA / f"track_{car}_1299.json").read_text(encoding="utf-8"))["data"]
        # Each bar is 1 km wide, so use its middle.
        theirs = sum((x + 0.5) * n for x, n in zip(h["x_values"], h["y_values"]))
        rows.append((car, round(d.km.sum()), round(theirs)))
    return pd.DataFrame(rows, columns=["car", "our km", "authors km"])


def stricter_rules(kept):
    share = kept.gap_km / kept.km
    return {
        "our rules": len(kept),
        "no filled-in distance above 1%": int((share < 0.01).sum()),
        "no signal gap over 60 s": int((kept.longest_moving_gap <= 60).sum()),
        "no signal gap over 5 s": int((kept.longest_moving_gap <= 5).sum()),
    }


def hole_test(con):
    """Cut a hole into complete trips and fill it as trips.sql does. How wrong is the distance?"""
    data = con.execute("""
        SELECT k.vehicle_id || '-' || k.drive_no AS trip, epoch(s.time) AS t, s.kmh
        FROM speed s ASOF JOIN (SELECT * FROM drives
             WHERE result = 'kept' AND longest_moving_gap <= 5) k
          ON s.vehicle_id = k.vehicle_id AND s.time >= k.start_time
        WHERE s.time <= k.end_time ORDER BY ALL""").df()
    rng = np.random.default_rng(0)
    errors = []
    for _, trip in data.groupby("trip"):
        t, v = trip.t.to_numpy(), trip.kmh.to_numpy()
        km = np.append(0, np.cumsum((v[1:] + v[:-1]) / 2 * np.diff(t) / 3600))
        for start in rng.uniform(t[0], t[-1] - HOLE_SECONDS, 5):
            i, j = np.searchsorted(t, [start, start + HOLE_SECONDS])
            filled = (v[i] + v[j]) / 2 * (t[j] - t[i]) / 3600
            errors.append(100 * abs(filled - (km[j] - km[i])) / km[-1])
    return len(errors), np.median(errors), np.quantile(errors, 0.95)


if __name__ == "__main__":
    con = load_raw()

    print("Kept trips if the stop that ends a drive is longer or shorter:")
    for minutes in [3, 10, 15, 5]:  # 5 is our rule; it runs last so the tables below use it
        con.execute(SQL.replace("stop_seconds    = 300", f"stop_seconds    = {minutes * 60}"))
        n = con.execute("SELECT count(*) FROM drives WHERE result = 'kept'").fetchall()[0][0]
        print(f"  {minutes:2d} min: {n}")

    drives = con.table("drives").df()
    kept = drives[drives.result == "kept"]
    print("\nDistance check:\n", compare_with_authors(drives).to_string(index=False))
    print("\nStricter rules on signal gaps:")
    for name, n in stricter_rules(kept).items():
        print(f"  {name}: {n}")
    n, median, p95 = hole_test(con)
    print(f"\nHole test ({n} holes): distance off by {median:.2f}% (median), {p95:.1f}% (95th percentile)")
    print("\nCold trips (<5 °C):\n", kept[kept.temp_c < 5].groupby("vehicle_id").size().to_string())
    print("\nLong trips (>100 km):\n", kept[kept.km > 100].groupby("vehicle_id").size().to_string())
    print("\nRanges:\n", kept[["km", "temp_c", "start_soc", "avg_kmh", "used"]]
          .describe(percentiles=[.05, .5, .95]).round(1).to_string())
