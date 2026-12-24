"""Python and JavaScript must give the same answers.

The real docs/model.js runs in Node if it is installed, otherwise in a headless Edge or Chrome.
"""
import itertools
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

import decide as d
import model as m

DOCS = Path(__file__).resolve().parent.parent / "docs"
APP = json.loads((DOCS / "data" / "model.json").read_text(encoding="utf-8"))
TRIPS = json.loads((DOCS / "data" / "trips.json").read_text(encoding="utf-8"))
FLEET = json.loads((DOCS / "data" / "fleet.json").read_text(encoding="utf-8"))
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
        assert r["used"] == r["start"] - r["arrival"] or r["emptyAtKm"]
        assert r["chargeFirst"] == (r["low"] < 10)
        assert (r["advice"] == "Go") != r["chargeFirst"]
        assert sum(r["parts"].values()) == r["used"]
        assert min(r["parts"].values()) >= 0


def test_every_slider_position_gets_a_prediction():
    """The ends of all sliders, combined in every way, must give sensible whole numbers."""
    ends = dict(re.findall(r"^  (\w+): \{ label: .*?(min: -?\d+, max: \d+)", (DOCS / "app.js").read_text(encoding="utf-8"), re.M))
    low, high = ({k: int(re.findall(r"-?\d+", ends[k])[i]) for k in MODEL["limits"]} for i in [0, 1])
    for key, (lowest, highest) in MODEL["limits"].items():
        assert low[key] <= lowest and high[key] >= highest  # the sliders reach all of the data
    corners = [dict(zip(low, values)) for values in itertools.product(*zip(low.values(), high.values()))]
    rows = run_js("""cases.map((t) => { const r = result(model, t, 10);
        return { ...r, parts: roundParts(split(model, t), r.used) }; })""", model=MODEL, cases=corners)
    for r in rows:
        assert 0 <= r["low"] <= r["arrival"] <= r["high"] <= 100
        assert r["used"] > 0 and min(r["parts"].values()) >= 0
        assert sum(r["parts"].values()) == r["used"]


def test_advice_makes_sense():
    """Never "Go" with a battery that may run empty, never "Charge first" when a full one is too little."""
    cases = [dict(zip(MODEL["limits"], values)) for values in
             itertools.product([5, 40, 120, 200, 300, 400], [-20, 0, 20, 45], [5, 30, 60, 80, 100], [10, 60, 110, 150])]
    for reserve in [0, 10, 40]:
        rows = run_js(f"cases.map((t) => [result(model, t, {reserve}), result(model, {{ ...t, start_soc: 100 }}, {reserve})])",
                      model=MODEL, cases=cases)
        for trip, (now, full) in zip(cases, rows, strict=True):
            safe = now["low"] > 0 and now["low"] >= reserve
            full_is_safe = full["low"] > 0 and full["low"] >= reserve
            assert now["advice"] == ("Go" if safe else "Charge first" if full_is_safe else "Charge on the way")
            assert trip["start_soc"] < 100 or now["advice"] != "Charge first"


def test_trust_message_levels():
    cases = [{"km": 25, "temp_c": 5, "start_soc": 70, "avg_kmh": 50},    # common
             {"km": 260, "temp_c": -7, "start_soc": 95, "avg_kmh": 85},  # inside each limit, but unusual together
             {"km": 400, "temp_c": -15, "start_soc": 80, "avg_kmh": 90}]
    common, unusual, far = run_js("cases.map((t) => trust(model, trips, t))",
                                  model=MODEL, trips=TRIPS["trips"], cases=cases)
    assert common["outside"] == [] and common["count"] >= 5
    assert unusual == {"outside": [], "count": 0}
    assert far["outside"] == ["km", "temp_c"]


def test_dots_show_the_hidden_car_predictions():
    """The dots in the proof chart give the same errors as results.json."""
    trips = pd.DataFrame(TRIPS["trips"])
    errors = APP["results"]["errors"]
    for column, name in [("model", "linear"), ("rule", "same usage per km")]:
        per_car = (trips[column] - trips.used).abs().groupby(trips.car).mean()
        for car, number in APP["cars"].items():
            assert per_car[number] == pytest.approx(errors[name]["per_car"][car], abs=0.05)


def test_same_fleet_plans():
    asked = [(minutes, kw) for minutes in [10, 60, 137, 240] for kw in [11, 50, 100]]
    js = run_js("""asked.flatMap(([minutes, kw]) => ["model", "rule"].map((method) =>
        bestPlan(fleet.counts[method], minutes, minutesPerPoint(fleet.kwh, kw))))""", fleet=FLEET, asked=asked)
    python = [d.best_plan(FLEET["counts"][method], minutes, kw)
              for minutes, kw in asked for method in ["model", "rule"]]
    for a, b in zip(js, python, strict=True):
        assert (a["margin"], a["short"]) == (b["margin"], b["short"])
        assert a["minutes"] == pytest.approx(b["minutes"], abs=1e-6)
        assert a["perCar"] == pytest.approx(list(b["per_car"].values()), abs=1e-6)


def test_exported_files_are_up_to_date():
    """The website shows the same results as results/results.json, for all kept trips."""
    results = json.loads((DOCS.parent / "results" / "results.json").read_text(encoding="utf-8"))
    assert APP["results"] == results
    assert len(TRIPS["trips"]) == results["trips"]


def test_website_trips_contain_no_dates():
    allowed = {"car", "km", "temp_c", "start_soc", "avg_kmh", "used", "model", "rule"}
    for trip in TRIPS["trips"]:
        assert set(trip) <= allowed
