"""The models. Each one predicts battery % used per 100 km; times the distance gives battery % used.

A trip table has the columns: vehicle_id, trip_no (the car's 1st, 2nd, ... trip), km, temp_c, start_soc, avg_kmh, used.
"""
import numpy as np
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression

COMFORT_C = 20        # below this temperature, "cold" starts to count
RANGE = (0.10, 0.90)  # the likely range holds the middle 80% of past errors
RECENT_TRIPS = 5


def features(trips, use_speed=True):
    """The model inputs. Speed is squared because air drag grows with speed squared."""
    columns = [np.maximum(0, COMFORT_C - trips.temp_c), trips.start_soc]
    if use_speed:
        columns.append((trips.avg_kmh / 100) ** 2)
    return np.column_stack(columns)


def rate(trips):
    """Battery % used per 100 km: what the models learn."""
    return trips.used / trips.km * 100


def fit_linear(train, use_speed=True):
    # Longer trips count more: their usage per km is measured more precisely.
    return LinearRegression().fit(features(train, use_speed), rate(train), sample_weight=train.km)


def fit_forest(train, use_speed=True):
    # Settings chosen in advance, not tuned. At least 10 trips per leaf keeps it from memorising.
    forest = RandomForestRegressor(n_estimators=300, min_samples_leaf=10, random_state=0, n_jobs=4)
    return forest.fit(features(train, use_speed), rate(train), sample_weight=train.km)


def predict(model, trips, use_speed=True):
    """Battery % used on each trip."""
    return model.predict(features(trips, use_speed)) * trips.km.to_numpy() / 100


def average_rate(train):
    """Baseline A: one usage per 100 km for everybody."""
    return train.used.sum() / train.km.sum() * 100


def predict_recent(train, trips):
    """Baseline B: the car's own previous trips. Only the past is used, never the trip itself."""
    trips = trips.sort_values("trip_no")
    before = trips[["used", "km"]].shift(1).rolling(RECENT_TRIPS, min_periods=1).sum()
    recent = (before.used / before.km * 100).fillna(average_rate(train))
    return (recent * trips.km / 100).reindex(trips.index)


def hide_one_car(trips, fit, use_speed=True):
    """Predict every trip with a model that never saw that car."""
    predicted = trips.used * np.nan
    for car in trips.vehicle_id.unique():
        hidden = trips.vehicle_id == car
        predicted[hidden] = predict(fit(trips[~hidden], use_speed), trips[hidden], use_speed)
    return predicted


def range_width(trips, use_speed=True, power=1.0):
    """How far the truth falls from the prediction, on cars the model has not seen.

    Errors grow in step with distance, so we divide them by km before taking the quantiles.
    power=0.5 divides by the square root of km instead; evaluate.py compares the two.
    Returns (low, high): battery used = prediction + low..high x km.
    """
    error = (trips.used - hide_one_car(trips, fit_linear, use_speed)) / trips.km ** power
    return tuple(float(q) for q in np.quantile(error, RANGE))
