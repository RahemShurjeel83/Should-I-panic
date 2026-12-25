# Should I panic?

**Can we predict the battery left on arrival, for an electric car we have never seen?**

**[Try it live](https://rahemshurjeel83.github.io/Should-I-panic/)**

![The website in dark mode: a white electric car drives through snow. It starts with 80% battery and arrives with 32%](screenshots/desktop.png)

**Result.** On cars it had never seen, a simple linear model predicted the arrival level with an average error of 1.3 battery points, against 1.6 for the best rule of thumb. The error was lower on 6 of 7 cars and about 19% lower on average, which is **not statistically conclusive with seven cars**. On trips over 100 km the error grows to about 6 points, and the likely range, meant to hold 80% of trips, held 74.6%, just missing my goal of at least 75%.

> Seven cars, one battery type, Germany. **Not valid for every electric car.** The results show patterns in the data, not proof of cause. The cars are numbered on the website because the data is far too small to compare models or brands.

## Method

1. **Trips.** DuckDB SQL turns 825 MB of raw signals into drives. Distance is speed added up over time. Eight rules remove unusable drives: 2991 drives become 684 clean trips over 10 km (see [Cleaning](#cleaning)).
2. **Model.** Battery % used per 100 km = base + cold + speed² + starting charge, fitted with linear regression.
3. **Test.** One whole car is hidden, the model learns from the other six and predicts the hidden one. This repeats for all seven.
4. **Likely range.** Its width comes from errors on cars the model had not seen, and grows with distance. "Charge first" appears when the low end is below the reserve or at 0%. When even a full battery would be too little, it says "Charge on the way".
5. **Website.** The model is exported to JSON and runs in plain JavaScript. Tests check that Python and JavaScript agree. The driving scene shows the sliders as a picture: temperature changes the landscape, speed the motion, distance the width of the road. It is an illustration, not data.

## Cleaning

A trip runs from the first to the last moment of movement (above 1 km/h). More than 5 minutes without movement ends it. Each drive is counted under the first rule it breaks.

| Rule | Why | Drives |
|---|---|--:|
| All drives found | | 2991 |
| Impossible date | One drive is dated 2087 | −1 |
| Under 10 km | Battery is read in steps of 0.4 points: too coarse | −1999 |
| Older speed signal | One car first recorded a coarser signal that could get stuck | −50 |
| Gap over 2 minutes while driving | Distance unknown | −88 |
| Over 10% of the distance filled in | Distance too uncertain | −140 |
| No battery reading within 30 s of start or end | Battery used unknown | −8 |
| Charged during the trip | Battery used unknown | 0 |
| No outside temperature | A model input; it is not guessed | −21 |
| **Trips left** | | **684** |

[src/check_rules.py](src/check_rules.py) tests these rules, for example with shorter and longer stops.

## How much of the cold is heating?

Cold trips use more battery. The cars also recorded their **extra power**: heating, air conditioning and other systems, everything except the motor. [src/heating.py](src/heating.py) takes that energy out of each trip and looks at what is left of the cold effect.

| Outside temperature | Extra power | Trips |
|---|--:|--:|
| Below 0 °C | 2.7 kW | 66 |
| 0 to 5 °C | 2.1 kW | 138 |
| 5 to 10 °C | 1.4 kW | 150 |
| 10 to 15 °C | 0.8 kW | 133 |
| 15 to 20 °C | 0.7 kW | 105 |
| 20 to 25 °C | 0.9 kW | 51 |
| Above 25 °C | 1.3 kW | 38 |

- **About 41% of the cold effect is extra power.** It falls from 0.55 to 0.33 points per 100 km for every degree below 20 °C. Redrawing the seven cars gives 34% to 74%, and single cars with 40 or more trips differ from 31% to 95%.
- **Can the signal be trusted?** If its unit is right, one point of extra power should cost about one point of battery. It costs 0.9 over all cars, and 0.9 to 1.2 in single cars.
- **It probably explains a weakness.** Heating runs by the hour, but the model counts cold by the km. On cold trips up to 15 km the cars used 3.7 points per 100 km more than predicted. Counting cold by the hour as well brings that to 0.9. The average error only falls from 1.30 to 1.25. This is an extra analysis made after the test, so the main model does not use it.

The signal does not say which system used the power; in cold weather heating is the likely one. I have not found out what causes the rest of the cold effect. 681 of the 684 trips have it for at least 80% of the time.

## From prediction to decision

**A safety margin matters far more than the choice of model.** That is the answer to a business question on the page: how much should a fleet charge before each trip? Charge too little and a car runs short. Charge too much and someone waits longer than needed. The plan is the predicted use plus a safety margin, and [src/decide.py](src/decide.py) finds the margin that loses the least time. The margin is chosen on six cars and tested on the hidden seventh.

Example: a car that runs short loses 60 minutes, and the charger has 50 kW. Both are assumptions the visitor can change.

| Plan | Minutes lost per trip |
|---|--:|
| Model, no margin | 29.7 |
| Simple rule (same usage per km) + margin chosen on the other six cars | 6.0 |
| **Model + margin chosen on the other six cars** | **5.4** |

Each hidden car was tested with its own margin, chosen without it. For a new car I would use 52%, the model's best margin over all seven cars, but the 5.4 minutes do not belong to that single number.

The margin cuts the lost time from 29.7 to 5.4 minutes. Choosing the model over the simple rule saves only 9% here.

**This does not show that the model beats the simple rule in general.** Over 15 combinations of the two assumptions it runs from 4% worse to 12% better, and in 5 of the 15 the simple rule wins (bold). Minutes lost per trip, simple rule → model, both with margins chosen on the other six cars:

| A car that runs short loses | 11 kW charger | 50 kW charger | 100 kW charger |
|---|--:|--:|--:|
| 15 minutes | 9.5 → 9.2 (3%) | 3.7 → 3.6 (3%) | 2.3 → 2.4 (**−2%**) |
| 30 minutes | 13.3 → 11.7 (12%) | 4.7 → 4.7 (**−2%**) | 3.0 → 2.7 (9%) |
| 60 minutes | 16.0 → 15.6 (3%) | 6.0 → 5.4 (9%) | 3.2 → 3.1 (3%) |
| 120 minutes | 20.2 → 20.9 (**−3%**) | 6.4 → 6.2 (3%) | 3.3 → 3.5 (**−4%**) |
| 240 minutes | 26.3 → 24.1 (8%) | 6.7 → 6.9 (**−4%**) | 3.6 → 3.5 (2%) |

All columns are in [results/fleet.csv](results/fleet.csv).

Two things to know. The model does not use the starting level here, because that is what the fleet is deciding. And this only matters for a car that charges right before it leaves: if it can charge overnight, nobody waits, and the best plan is a full battery. It counts waiting time only and assumes a steady charging speed.

## Errors

Average error in battery points on the hidden car. Every car counts the same.

| | All trips | Below 5 °C | Over 100 km |
|---|--:|--:|--:|
| **Linear model (used)** | **1.30** | **1.39** | **6.17** |
| Random forest | 1.38 | 1.30 | 6.98 |
| Same usage per km | 1.61 | 1.78 | 7.81 |
| The car's last 5 trips | 1.70 | 1.84 | 7.60 |

**When the planned speed is wrong.** Drivers don't know their average speed beforehand.

| Speed given to the linear model | Error |
|---|--:|
| Correct | 1.30 |
| 10% too low / too high | 1.26 / 1.39 |
| 20% too low / too high | 1.27 / 1.53 |
| No speed (separate model) | 1.40 |

Too low being slightly *better* than correct is not a success: it shows that the model gives speed too much weight for some cars, mostly CUP2 and ID2.

**Per car (linear model)**

| Hidden car | Trips | Error | Over 100 km (trips) | Truth inside range |
|---|--:|--:|--:|--:|
| CUP1 | 86 | 0.89 | 4.8 (3) | 85% |
| CUP2 | 16 | 1.25 | 3.9 (3) | 94% |
| CUP3 | 8 | 2.06 | 10.3 (1) | 75% |
| CUP4 | 46 | 0.74 | none | 89% |
| CUP5 | 40 | 0.50 | none | 95% |
| ID1 | 176 | 2.27 | 6.9 (29) | 74% |
| ID2 | 312 | 1.39 | 5.0 (33) | 66% |

Errors differ partly because some cars made longer trips. They say nothing about which car is better.

**Success rules**

| Rule | Outcome |
|---|---|
| Linear model beats the better baseline by 10%, in at least 5 of 7 cars | Passed: 19%, 6 of 7 cars |
| Random forest replaces it only if it is better by the same margin | It is not better |
| Likely range holds 75–90% of true values | **Failed narrowly: 74.6%** |

The range grows in step with distance and holds 78% of trips over 100 km. This form was chosen after seeing the test results: growing with the square root of distance, it held only 38% of them. In 8.6% of all trips the car used more battery than the range allowed; the target was 10%.

The miss comes mostly from ID2, the car with the most trips: the range holds 66% of its 312 trips and 82% of all others. So the range is too narrow for some new cars. I did not adjust it again, because tuning it until it passes would make the check meaningless.

**Unusual trips.** For each trip I counted similar trips by the other cars (within 5 °C and 15 km/h, and up to 1.5 times as long or as short).

| Similar trips by other cars | Trips | Error per 100 km |
|---|--:|--:|
| None | 14 | 3.4 |
| 1 to 4 | 102 | 4.4 |
| 5 or more | 568 | 4.2 |

The model did no worse on unusual trips, but 14 trips by 3 cars are thin evidence. So the website predicts every setting, and says when a trip is unusual or outside the data. Outside the data (for example below −8 °C) the prediction is untested.

## Limits

- Seven cars with the same 58 kWh battery, driven in Germany from 2021 to 2023.
- Two cars made 71% of the trips and nearly all of the warm ones, so heat and car cannot be fully separated.
- The 19% improvement is suggestive, not conclusive: redrawing the seven cars gives 3% to 32%, and a gap this big would appear by luck in about 8% of cases ([src/check_limits.py](src/check_limits.py)). Only data from more cars can settle it.
- 68% of the trips are 25 km or shorter, which makes the average error look good. On cold trips up to 15 km the model is too optimistic, by 3.9 points per 100 km.
- The model learned that slower is cheaper. In slow traffic that is wrong: on the 38 trips below 25 km/h, the cars used 5.7 points per 100 km more than predicted. The website says so.
- Only 69 trips are longer than 100 km, the ones where the question matters most.
- Only 34 of 684 trips ended below 15% battery, so the "Charge first" advice is hardly tested where it counts.
- Battery % is the car's internal value. The dashboard can differ by several points.
- Hills, wind, rain, passengers and tyres are not in the data. Heating is, as part of the extra power, but nobody knows it before a trip, so the prediction does not use it.
- About 87 seconds of signal are often missing. Short gaps are filled in, which adds a small distance error (0.75% in the median test).

## Run it

Look at the website (no data download needed):

```
python -m http.server 8000 --directory docs
```

Then open http://localhost:8000.

Repeat the tests (Python 3.13, no raw data needed). The 684 trips are in [trips/trips.csv](trips/trips.csv), without dates:

```
python -m venv .venv
.venv\Scripts\activate            # Mac or Linux: source .venv/bin/activate
pip install -r requirements.txt

python src/evaluate.py            # all tests on hidden cars -> results/results.json
python src/export_app.py          # model and trips for the website -> docs/data/
python src/check_limits.py        # limits of the main result
python src/decide.py              # safety margins for a fleet -> results/fleet.csv, docs/data/fleet.json
python src/heating.py             # how much of the cold is heating -> docs/data/heating.json
python -m pytest                  # needs Node, Edge or Chrome for the JavaScript test
```

Rebuild the trips from the raw signals first (about 825 MB):

```
python src/download_data.py       # raw data into data/, ignored by git
python src/build_trips.py         # trips and the table of removed drives
python src/check_rules.py         # checks behind the trip rules
python src/share_trips.py         # the small file -> trips/trips.csv
```

| Where | What |
|---|---|
| [sql/trips.sql](sql/trips.sql) | Raw signals to trips |
| [src/model.py](src/model.py) | The models and the likely range |
| [src/evaluate.py](src/evaluate.py) | Hiding one car at a time |
| [src/decide.py](src/decide.py) | The best safety margin for a fleet |
| [src/heating.py](src/heating.py) | How much of the cold effect is heating |
| [trips/trips.csv](trips/trips.csv) | The 684 trips, with [licence and column list](trips/LICENSE.md) |
| [docs/](docs/) | The website |

## Data credit and licences

Code: [MIT](LICENSE). This does not cover the data, the files in `trips/` and `docs/data/`, or the fonts, which keep their own licences below.

Data: [Electric Vehicle Usage Data Set](https://github.com/TUMFTM/electric-vehicle-uds-dataset), Institute of Automotive Technology, Technical University of Munich, licence [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

> Schreiber, M., Köning, L. L., Balke, G., Abo Gamra, K., Kayl, J., Dietermann, B., Urban, R., Grosu, C., Lienkamp, M.: *Lab-to-field gap in battery aging studies: Mismatch of operating conditions between laboratory environments and real-world automotive applications.* eTransportation 27 (2026), 100518. https://doi.org/10.1016/j.etran.2025.100518

The trips in `trips/` and `docs/data/` are derived from this data (signals turned into trips, dates removed) and stay under the same licence: **non-commercial use only**. The authors have not reviewed or endorsed this project.

Fonts: [D-DIN](docs/fonts/D-DIN-LICENSE.txt) and [Source Sans 3](docs/fonts/SourceSans3-LICENSE.md), both SIL Open Font License 1.1. This student project is not connected to any car maker.
