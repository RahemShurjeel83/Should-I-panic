# Licence of trips.csv

This file is **not** under the MIT licence of the code. It is derived from the [Electric Vehicle Usage Data Set](https://github.com/TUMFTM/electric-vehicle-uds-dataset) by the Institute of Automotive Technology, Technical University of Munich, and stays under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): credit the authors, non-commercial use only.

> Schreiber, M., Köning, L. L., Balke, G., Abo Gamra, K., Kayl, J., Dietermann, B., Urban, R., Grosu, C., Lienkamp, M.: *Lab-to-field gap in battery aging studies: Mismatch of operating conditions between laboratory environments and real-world automotive applications.* eTransportation 27 (2026), 100518. https://doi.org/10.1016/j.etran.2025.100518

Changed here: raw signals were turned into trips, unusable trips were removed, and dates were replaced by the order of each car's trips. The authors have not reviewed or endorsed this.

| Column | Meaning |
|---|---|
| vehicle_id | The car, named as in the original data |
| trip_no | 1 is this car's first trip in the file, 2 the next, and so on |
| km | Distance |
| avg_kmh | Average speed, stops included |
| temp_c | Average outside temperature |
| start_soc | Battery % at the start |
| used | Battery points used |
| extra_kw | Average power for heating, air conditioning and other systems |
| extra_known | Share of the trip for which that power was recorded |
