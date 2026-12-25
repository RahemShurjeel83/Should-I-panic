"""Save the 684 trips as a small file, so that others can repeat the tests without 825 MB of raw data.

Dates are left out: trip_no only says which trip of a car came first, second, and so on.
Run after build_trips.py: python src/share_trips.py. Writes trips/trips.csv
"""
from evaluate import ROOT, load_trips

if __name__ == "__main__":
    # All decimals are kept, so the results are exactly the same.
    load_trips().to_csv(ROOT / "trips" / "trips.csv", index=False, lineterminator="\n")
