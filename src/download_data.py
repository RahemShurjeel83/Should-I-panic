"""Download the raw data into data/.

Source: https://github.com/TUMFTM/electric-vehicle-uds-dataset (CC BY-NC 4.0).
We pin one commit so everybody gets exactly the same files.
Run: python src/download_data.py
"""
import urllib.request
from pathlib import Path

COMMIT = "6bac2936e280b2d7f45607e5cb624a18b41b3faa"
REPO = "TUMFTM/electric-vehicle-uds-dataset"
CARS = ["CUP1", "CUP2", "CUP3", "CUP4", "CUP5", "ID1", "ID2"]
DATA = Path(__file__).resolve().parent.parent / "data"


def download(url, target):
    if target.exists():
        print("already here:", target.name)
        return
    print("downloading:", target.name, flush=True)
    # Write to a .part file first, so a broken download is never mistaken for a full one.
    part = target.with_suffix(target.suffix + ".part")
    urllib.request.urlretrieve(url, part)
    part.rename(target)


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    for name in ["data/value_overview.csv", "LICENSE"]:
        download(f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/{name}", DATA / Path(name).name)
    for car in CARS:
        # The authors' own trip distances, used only to check ours.
        name = f"track_{car}_1299.json"
        download(f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/data/json/{name}", DATA / name)
        # Parquet files live in Git LFS; this address serves the real file, not the pointer.
        download(
            f"https://media.githubusercontent.com/media/{REPO}/{COMMIT}/data/uds_data/{car}.parquet",
            DATA / f"{car}.parquet",
        )
