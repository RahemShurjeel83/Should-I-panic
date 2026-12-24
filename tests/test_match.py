"""Python and JavaScript must give the same answers.

The real docs/model.js runs in Node if it is installed, otherwise in a headless Edge or Chrome.
"""
import json
import re
import shutil
import subprocess
import tempfile
from html import unescape
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LinearRegression

import model as m

DOCS = Path(__file__).resolve().parent.parent / "docs"
APP = json.loads((DOCS / "data" / "model.json").read_text(encoding="utf-8"))
TRIPS = json.loads((DOCS / "data" / "trips.json").read_text(encoding="utf-8"))
MODEL = APP["model"]
BROWSERS = ["msedge", "google-chrome", "chromium", "chrome", "chromium-browser",
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]


def run_js(expression, **data):
    """Run model.js, then return the value of a JavaScript expression."""
    code = (DOCS / "model.js").read_text(encoding="utf-8")
    code += "".join(f"\nconst {name} = {json.dumps(value)};" for name, value in data.items())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        if node := shutil.which("node"):
            file = Path(folder) / "test.js"
            file.write_text(f"{code}\nconsole.log(JSON.stringify({expression}));", encoding="utf-8")
            return json.loads(subprocess.run([node, str(file)], capture_output=True, text=True,
                                             encoding="utf-8", check=True, timeout=60).stdout)
        browser = next((b for name in BROWSERS if (b := shutil.which(name))), None)
        assert browser, "This test needs Node, Edge or Chrome"
        page = Path(folder) / "test.html"
        page.write_text(f"<meta charset=utf-8><pre id=out></pre><script>{code}\n"
                        f"document.getElementById('out').textContent = JSON.stringify({expression});"
                        "</script>", encoding="utf-8")
        html = subprocess.run([browser, "--headless", "--disable-gpu", "--dump-dom",
                               f"--user-data-dir={folder}/profile", page.as_uri()],
                              capture_output=True, text=True, encoding="utf-8", timeout=60).stdout
        return json.loads(unescape(re.search(r'<pre id="out">(.*?)</pre>', html, re.S)[1]))


@pytest.fixture(scope="module")
def cases():
    """500 random trips across and beyond the data."""
    rng = np.random.default_rng(0)
    return pd.DataFrame({"km": rng.uniform(10, 340, 500), "temp_c": rng.uniform(-10, 40, 500),
                         "start_soc": rng.uniform(10, 99, 500), "avg_kmh": rng.uniform(14, 130, 500)})


def python_model():
    """The exported numbers, put back into the same scikit-learn model."""
    linear = LinearRegression()
    linear.intercept_ = MODEL["base"]
    linear.coef_ = np.array([MODEL["cold"], MODEL["start"], MODEL["speed"]])
    return linear


def test_same_predictions(cases):
    js = pd.DataFrame(run_js("cases.map((t) => predictUsed(model, t))",
                             model=MODEL, cases=cases.to_dict("records")))
    used = m.predict(python_model(), cases)
    assert np.allclose(js.used, used, rtol=0, atol=1e-9)
    assert np.allclose(js.low, used + MODEL["range_low"] * cases.km, rtol=0, atol=1e-9)
    assert np.allclose(js.high, used + MODEL["range_high"] * cases.km, rtol=0, atol=1e-9)


def test_numbers_on_the_page_agree_with_each_other(cases):
    whole = cases.round().astype(int).to_dict("records")
    rows = run_js("""cases.map((t) => { const r = result(model, t, 10);
        return { ...r, start: t.start_soc, parts: roundParts(split(model, t), r.used) }; })""",
                  model=MODEL, cases=whole)
    for r in rows:
        assert 0 <= r["low"] <= r["arrival"] <= r["high"]
        assert r["used"] == r["start"] - r["arrival"]
        assert r["chargeFirst"] == (r["low"] < 10)
        if r["emptyAtKm"] is None:
            assert sum(r["parts"].values()) == r["used"]
            assert min(r["parts"].values()) >= 0


def test_no_answer_outside_the_data():
    far = [{"km": 400, "temp_c": 10, "start_soc": 80, "avg_kmh": 90},
           {"km": 50, "temp_c": -15, "start_soc": 80, "avg_kmh": 60},
           {"km": 260, "temp_c": -7, "start_soc": 95, "avg_kmh": 85}]
    normal = {"km": 25, "temp_c": 5, "start_soc": 70, "avg_kmh": 50}
    answers = run_js("cases.map((t) => checkCoverage(model, trips, t).problem)",
                     model=MODEL, trips=TRIPS["trips"], cases=far + [normal])
    assert answers == ["limit", "limit", "combination", None]


def test_closest_trip_always_has_an_answer(cases):
    """The button shown with "No answer" must never lead to another "No answer"."""
    whole = cases.round().astype(int).to_dict("records")
    problems = run_js("cases.map((t) => checkCoverage(model, trips, closestTrip(trips, t)).problem)",
                      model=MODEL, trips=TRIPS["trips"], cases=whole)
    # Only the starting charge, which is kept as asked, can still be outside the data here.
    lowest, highest = map(round, MODEL["limits"]["start_soc"])
    for trip, problem in zip(whole, problems):
        assert problem is None or not lowest <= trip["start_soc"] <= highest


def test_exported_files_are_up_to_date():
    """The website shows the same results as results/results.json, for all kept trips."""
    results = json.loads((DOCS.parent / "results" / "results.json").read_text(encoding="utf-8"))
    assert APP["results"] == results
    assert len(TRIPS["trips"]) == results["trips"]


def test_game_and_dots_contain_no_dates():
    allowed = {"car", "km", "temp_c", "start_soc", "avg_kmh", "used", "model_used", "low", "high"}
    for trip in TRIPS["trips"] + TRIPS["game"]:
        assert set(trip) <= allowed
