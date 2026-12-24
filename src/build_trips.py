"""Build the trip table from the raw data with DuckDB.

Run: python src/build_trips.py
Writes data/drives.csv (every drive, with the rule that removed it)
and prints how many drives each rule removes per car.
"""
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SQL = (ROOT / "sql" / "trips.sql").read_text(encoding="utf-8")


def build(con):
    """Run trips.sql on a connection that already has a table or view called raw."""
    con.execute(SQL)
    return con.table("drives").df()


RULES = ["1 impossible date", "2 under 10 km", "3 old speed signal (whole numbers)",
         "4 long gap while driving", "5 too much distance filled in",
         "6 no battery reading at start or end", "7 charged during the drive",
         "8 no outside temperature", "kept"]


def counts(drives):
    """Drives per rule (rows) and car (columns). A drive counts under the first rule it breaks."""
    table = drives.pivot_table(index="result", columns="vehicle_id", values="km",
                               aggfunc="size", fill_value=0)
    table = table.reindex(RULES, fill_value=0)  # also show rules that removed nothing
    table["all"] = table.sum(axis=1)
    return table


def load_raw():
    """Open DuckDB with the four signals we need from the seven car files."""
    con = duckdb.connect()
    con.execute(f"""CREATE TEMP TABLE raw AS SELECT * FROM read_parquet(
        ['{DATA.as_posix()}/CUP*.parquet', '{DATA.as_posix()}/ID*.parquet'])
        WHERE value_id IN (4, 15, 56, 900)""")
    return con


if __name__ == "__main__":
    con = load_raw()
    drives = build(con)
    con.execute(f"COPY drives TO '{DATA.as_posix()}/drives.csv' (HEADER)")
    print(counts(drives).to_string())
    print("\nAll drives:", len(drives), " km:", round(drives.km.sum()))
