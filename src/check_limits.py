"""Measure the limits of the main result. Prints numbers only.

Run after evaluate.py: python src/check_limits.py
"""
from itertools import product

import numpy as np

from evaluate import load_trips, predict_hidden
from model import fit_linear

trips = load_trips()
hidden = predict_hidden(trips)          # every trip predicted without its own car
car = trips.vehicle_id
model_miss = (hidden["linear"] - trips.used).abs()
rule_miss = (hidden["same usage per km"] - trips.used).abs()
model_by_car = model_miss.groupby(car).mean().to_numpy()
rule_by_car = rule_miss.groupby(car).mean().to_numpy()

print("1. How sure is the improvement with only seven cars?")
print(f"   improvement: {1 - model_by_car.mean() / rule_by_car.mean():.1%}")
# Draw seven cars again and again, with repeats, and see how the result moves.
draws = np.random.default_rng(0).integers(0, 7, (20000, 7))
better = 1 - model_by_car[draws].mean(axis=1) / rule_by_car[draws].mean(axis=1)
low, high = np.quantile(better, [0.025, 0.975])
print(f"   95% of redraws lie between {low:.0%} and {high:.0%}")
# If model and rule were equally good, each car's difference could have either sign.
gain = rule_by_car - model_by_car
flips = [abs((gain * signs).mean()) for signs in product([1, -1], repeat=7)]
print(f"   chance of a gap this big by luck: {np.mean(np.array(flips) >= abs(gain.mean()) - 1e-12):.1%}")

print("2. Is the average flattered by short trips?")
print(f"   middle trip: {trips.km.median():.0f} km and {trips.used.median():.1f} battery points")
print(f"   trips up to 25 km: {(trips.km <= 25).mean():.0%}, over 100 km: {(trips.km > 100).mean():.0%}")
print(f"   typical miss as a share of the battery used: model {(model_miss / trips.used).median():.0%}, "
      f"rule {(rule_miss / trips.used).median():.0%}")

print("3. Where is the model wrong in one direction? (points per 100 km, minus = too optimistic)")
bias = (hidden["linear"] - trips.used) / trips.km * 100
cold = trips.temp_c < 5
for name, rows in {"cold, up to 15 km": cold & (trips.km <= 15),
                   "cold, 15 to 25 km": cold & (trips.km > 15) & (trips.km <= 25),
                   "cold, over 25 km": cold & (trips.km > 25),
                   "warmer, up to 25 km": ~cold & (trips.km <= 25),
                   "warmer, over 25 km": ~cold & (trips.km > 25)}.items():
    print(f"   {name:20} {bias[rows].mean():+.1f}  ({rows.sum()} trips)")

print("4. Does cold matter inside a single car? (extra points per 100 km for each degree)")
for name, own in trips.groupby("vehicle_id"):
    if len(own) >= 40:
        print(f"   {name} {fit_linear(own).coef_[0]:.2f}  ({len(own)} trips)")
print(f"   all cars {fit_linear(trips).coef_[0]:.2f}")
