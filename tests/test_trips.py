"""Trip building, tested on made-up signals where we know the right answer."""
import duckdb
import numpy as np
import pandas as pd
import pytest

from build_trips import build

START = pd.Timestamp("2022-06-01 08:00")


def drive(minutes=30, kmh=60.5, soc=(80.0, 70.0), start=START):
    """One simple drive: constant speed, battery falling in a straight line, 15 °C."""
    seconds = minutes * 60
    return pd.concat([
        signal(4, np.arange(0, seconds + 1), kmh, start),
        signal(900, np.arange(0, seconds + 1, 5), np.linspace(*soc, seconds // 5 + 1), start),
        signal(15, np.arange(0, seconds + 1, 10), 15.0, start),
    ])


def signal(value_id, seconds, value, start=START):
    return pd.DataFrame({"vehicle_id": "CAR", "time": start + pd.to_timedelta(seconds, unit="s"),
                         "value_id": value_id, "value": value})


def cut(raw, first, last, value_ids=(4, 15, 900)):
    """Remove the readings between two moments (seconds after START)."""
    s = (raw.time - START).dt.total_seconds()
    return raw[~(s.between(first, last, inclusive="neither") & raw.value_id.isin(value_ids))]


def run(raw):
    con = duckdb.connect()
    con.register("raw", raw)
    return build(con)


def test_distance_at_constant_speed():
    d = run(drive(minutes=30, kmh=60.5)).iloc[0]
    assert d.result == "kept"
    assert d.km == pytest.approx(30.25)
    assert d.avg_kmh == pytest.approx(60.5)
    assert d.used == pytest.approx(10.0)
    assert d.temp_c == pytest.approx(15.0)


def test_distance_while_speeding_up():
    raw = drive(minutes=30)
    raw.loc[raw.value_id == 4, "value"] = np.linspace(20.5, 100.5, 1801)  # average 60.5
    assert run(raw).iloc[0].km == pytest.approx(30.25)


def test_short_stop_keeps_one_trip_but_long_stop_makes_two():
    for stop_minutes, expected in [(4, 1), (6, 2)]:
        second = START + pd.Timedelta(minutes=30 + stop_minutes)
        standing = signal(4, np.arange(1801, 1800 + stop_minutes * 60), 0.0)
        raw = pd.concat([drive(), standing, drive(soc=(70.0, 60.0), start=second)])
        d = run(raw)
        assert len(d) == expected
        assert d.km.sum() == pytest.approx(60.5, abs=0.05)


def test_sensor_errors_in_speed_are_ignored():
    raw = drive()
    raw.loc[(raw.value_id == 4) & (raw.time == START + pd.Timedelta(seconds=600)), "value"] = 400.0
    assert run(raw).iloc[0].km == pytest.approx(30.25)


def test_short_gap_is_filled_in():
    d = run(cut(drive(), 600, 687)).iloc[0]
    assert d.result == "kept"
    assert d.km == pytest.approx(30.25)
    assert d.gap_km == pytest.approx(60.5 * 87 / 3600)


def test_extra_power_is_averaged_over_time():
    # 10 minutes at 3000 W, then 20 minutes at 600 W: 1.4 kW on average. 25400 is an error value.
    power = signal(56, np.arange(0, 1801), np.where(np.arange(0, 1801) < 600, 3000.0, 600.0))
    power.iloc[900, power.columns.get_loc("value")] = 25400.0
    d = run(pd.concat([drive(), power])).iloc[0]
    assert d.extra_kw == pytest.approx(1.4, abs=0.01)
    assert d.extra_known == pytest.approx(1, abs=0.01)
    # A trip without this signal is still kept.
    d = run(drive()).iloc[0]
    assert d.result == "kept" and d.extra_known == 0


@pytest.mark.parametrize("raw, reason", [
    (drive(start=pd.Timestamp("2087-03-07")), "1 impossible date"),
    (drive(minutes=9), "2 under 10 km"),
    (drive(kmh=60.0), "3 old speed signal (whole numbers)"),
    (cut(drive(), 600, 800), "4 long gap while driving"),
    (cut(cut(cut(drive(), 300, 400), 600, 700), 900, 1000), "5 too much distance filled in"),
    (cut(drive(), -1, 60, [900]), "6 no battery reading at start or end"),
    (cut(drive(), -1, 9999, [15]), "8 no outside temperature"),
])
def test_each_rule_removes_its_trip(raw, reason):
    assert run(raw).result.tolist() == [reason]


def test_charging_while_standing_removes_the_trip():
    raw = drive(soc=(80.0, 80.0))
    s = (raw.time - START).dt.total_seconds()
    raw.loc[(raw.value_id == 4) & s.between(600, 800), "value"] = 0.0
    raw.loc[(raw.value_id == 900) & (s > 700), "value"] = 90.0
    assert run(raw).result.tolist() == ["7 charged during the drive"]


def test_battery_gain_while_rolling_is_not_charging():
    raw = drive(soc=(80.0, 80.0))
    s = (raw.time - START).dt.total_seconds()
    raw.loc[(raw.value_id == 900) & (s > 700), "value"] = 82.0  # a long descent
    d = run(raw).iloc[0]
    assert d.result == "kept" and d.used == pytest.approx(-2.0)


def test_cars_are_never_mixed():
    a, b = drive(), drive(kmh=90.5)
    b["vehicle_id"] = "OTHER"
    d = run(pd.concat([a, b]))
    assert sorted(d.km.round(2)) == [30.25, 45.25]
