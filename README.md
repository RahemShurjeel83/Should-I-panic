# Should I panic?

**Can we predict the battery left on arrival, for an electric car we have never seen?**

**[Try it live](https://rahemshurjeel83.github.io/Should-I-panic/)**

![The website in dark mode: a white electric car drives through snow. It starts with 80% battery and arrives with 32%](screenshots/desktop.png)

**Result.** On cars it had never seen, a simple linear model predicted the arrival level with an average error of 1.3 battery points, against 1.6 for the best rule of thumb. The error was lower on 6 of 7 cars and about 19% lower on average, which is **not statistically conclusive with seven cars**. On trips over 100 km the error grows to about 6 points, and the likely range, meant to hold 80% of trips, held 74.6%, just missing my goal of at least 75%.

> Seven cars, one battery type, Germany. **Not valid for every electric car.** The results show patterns in the data, not proof of cause. The cars are numbered on the website because the data is far too small to compare models or brands.

## Method

1. **Trips.** DuckDB SQL turns 825 MB of raw signals into drives. Eight rules remove unusable ones: 2991 drives become 684 trips over 10 km.
2. **Model.** Battery % used per 100 km = base + cold + speed² + starting charge, fitted with linear regression.
3. **Test.** One whole car is hidden, the model learns from the other six and predicts the hidden one. This repeats for all seven.
4. **Likely range.** Its width comes from errors on cars the model had not seen. It grows with distance.
5. **Website.** The model runs in plain JavaScript. Tests check that Python and JavaScript agree.

## Does it work on a new car?

Average error in battery points on the hidden car. Every car counts the same.

| | All trips | Below 5 °C | Over 100 km |
|---|--:|--:|--:|
| **Linear model (used)** | **1.30** | **1.39** | **6.17** |
| Random forest | 1.38 | 1.30 | 6.98 |
| Same usage per km | 1.61 | 1.78 | 7.81 |
| The car's last 5 trips | 1.70 | 1.84 | 7.60 |

**What else I looked at** (more in [DETAILS.md](DETAILS.md)):

- **Heating.** About 41% of the extra battery use in the cold is power for heating and other systems. With seven cars it could be 34% to 74%.
- **Charging a fleet.** A safety margin matters far more than the choice of model. Over 15 combinations of assumptions the model is between 4% worse and 12% better than a simple rule, and the rule wins 5 times.

## Limits

- **Few cars.** The 19% improvement could be anything from 3% to 32%, and a gap this big would appear by luck in about 8% of cases. Two cars made 71% of the trips.
- **The likely range is a bit too narrow.** It holds 74.6% of trips, and only 66% for the car with the most trips.
- **I changed the range once after seeing results,** because the first form held only 38% of trips over 100 km.
- **Long trips are hard.** Only 69 trips are over 100 km, and the error there is about 6 points.
- **Too optimistic in two cases:** short trips in the cold, and slow traffic below 25 km/h.
- **"Charge first" is hardly tested where it counts:** only 34 trips ended below 15%.
- **Not in the data:** hills, wind, rain, passengers and tyres.

[DETAILS.md](DETAILS.md#limits) has the full list.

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

To rebuild the trips from the raw signals as well (825 MB), see [DETAILS.md](DETAILS.md#rebuild-the-trips).

| Where | What |
|---|---|
| [sql/trips.sql](sql/trips.sql) | Raw signals to trips |
| [src/model.py](src/model.py) | The models and the likely range |
| [src/evaluate.py](src/evaluate.py) | Hiding one car at a time |
| [src/decide.py](src/decide.py) | The best safety margin for a fleet |
| [src/heating.py](src/heating.py) | How much of the cold effect is heating |
| [trips/trips.csv](trips/trips.csv) | The 684 trips, with [licence and column list](trips/LICENSE.md) |
| [docs/](docs/) | The website |
| [DETAILS.md](DETAILS.md) | All results, checks and limits |

## Data credit and licences

Code: [MIT](LICENSE). This does not cover the data, the files in `trips/` and `docs/data/`, or the fonts, which keep their own licences below.

Data: [Electric Vehicle Usage Data Set](https://github.com/TUMFTM/electric-vehicle-uds-dataset), Institute of Automotive Technology, Technical University of Munich, licence [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

> Schreiber, M., Köning, L. L., Balke, G., Abo Gamra, K., Kayl, J., Dietermann, B., Urban, R., Grosu, C., Lienkamp, M.: *Lab-to-field gap in battery aging studies: Mismatch of operating conditions between laboratory environments and real-world automotive applications.* eTransportation 27 (2026), 100518. https://doi.org/10.1016/j.etran.2025.100518

The trips in `trips/` and `docs/data/` are derived from this data (signals turned into trips, dates removed) and stay under the same licence: **non-commercial use only**. The authors have not reviewed or endorsed this project.

Fonts: [D-DIN](docs/fonts/D-DIN-LICENSE.txt) and [Source Sans 3](docs/fonts/SourceSans3-LICENSE.md), both SIL Open Font License 1.1. This student project is not connected to any car maker.
