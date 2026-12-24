-- Turn raw signals into one row per drive.
-- Input:  a table or view called raw (vehicle_id, time, value_id, value).
-- Output: a table called drives, with the reason a drive was removed (or 'kept').
-- Signal ids: 4 = speed (km/h), 900 = battery %, 15 = outside temperature (°C),
--             56 = extra power (W): heating, air conditioning and other systems, not the motor.

-- SETTINGS
SET VARIABLE stop_seconds    = 300;   -- no movement for longer than this ends a drive
SET VARIABLE moving_kmh      = 1;     -- above this speed the car counts as moving
SET VARIABLE max_kmh         = 180;   -- faster readings are sensor errors
SET VARIABLE gap_seconds     = 5;     -- a longer silence is a "signal gap"
SET VARIABLE max_gap_seconds = 120;   -- a longer gap while driving cannot be filled in
SET VARIABLE max_gap_share   = 0.10;  -- at most this share of the distance may be filled in
SET VARIABLE soc_seconds     = 30;    -- battery reading must be this close to start and end
SET VARIABLE max_charge      = 1.0;   -- battery points gained while standing = charging
SET VARIABLE min_km          = 10;    -- shorter drives are too small for the battery signal
SET VARIABLE max_extra_w     = 20000; -- higher readings (always 25400) are sensor errors
SET VARIABLE hold_seconds    = 10;    -- a power reading counts until the next one, at most this long
SET VARIABLE first_day       = DATE '2020-01-01';
SET VARIABLE last_day        = DATE '2025-01-01';

-- 1. Speed readings, without sensor errors, and with the reading before each one.
CREATE OR REPLACE TEMP TABLE speed AS
SELECT vehicle_id, time, value AS kmh,
       lag(value) OVER car AS previous_kmh,
       epoch(time - lag(time) OVER car) AS seconds
FROM (SELECT vehicle_id, time::TIMESTAMP AS time, value FROM raw
      WHERE value_id = 4 AND value BETWEEN 0 AND getvariable('max_kmh'))
WINDOW car AS (PARTITION BY vehicle_id ORDER BY time);

-- 2. A drive runs from the first to the last moment of movement.
--    A new drive starts after more than 5 minutes without movement.
CREATE OR REPLACE TEMP TABLE bounds AS
WITH moving AS (
    SELECT vehicle_id, time,
           epoch(time - lag(time) OVER (PARTITION BY vehicle_id ORDER BY time)) AS still_seconds
    FROM speed WHERE kmh > getvariable('moving_kmh')
), numbered AS (
    SELECT vehicle_id, time,
           -- Running sum: goes up by 1 at every long stop, so it numbers the drives.
           sum(CASE WHEN still_seconds > getvariable('stop_seconds') THEN 1 ELSE 0 END)
               OVER (PARTITION BY vehicle_id ORDER BY time ROWS UNBOUNDED PRECEDING) AS drive_no
    FROM moving
)
SELECT vehicle_id, drive_no, min(time) AS start_time, max(time) AS end_time
FROM numbered GROUP BY ALL;

-- 3. Distance = average of two neighbouring speeds x the time between them, added up.
--    ASOF JOIN gives each reading the latest drive that started before it.
CREATE OR REPLACE TEMP TABLE distances AS
WITH steps AS (
    SELECT b.vehicle_id, b.drive_no, s.seconds,
           (s.kmh + s.previous_kmh) / 2 * s.seconds / 3600 AS km,
           greatest(s.kmh, s.previous_kmh) > getvariable('moving_kmh') AS moving,
           s.kmh = round(s.kmh) AS whole_number
    FROM speed s ASOF JOIN bounds b
      ON s.vehicle_id = b.vehicle_id AND s.time > b.start_time
    WHERE s.time <= b.end_time
)
SELECT vehicle_id, drive_no, sum(km) AS km,
       coalesce(sum(km) FILTER (seconds > getvariable('gap_seconds')), 0) AS gap_km,
       coalesce(max(seconds) FILTER (moving), 0) AS longest_moving_gap,
       bool_and(whole_number) AS whole_speed
FROM steps GROUP BY ALL;

-- 4. Battery % at the start and end: the first and last reading during the drive,
--    if they are close enough to the real start and end.
CREATE OR REPLACE TEMP TABLE soc AS
SELECT vehicle_id, time::TIMESTAMP AS time, value AS pct,
       value - lag(value) OVER (PARTITION BY vehicle_id ORDER BY time) AS gain
FROM raw WHERE value_id = 900 AND value > 0 AND value <= 100;

CREATE OR REPLACE TEMP TABLE battery AS
SELECT b.vehicle_id, b.drive_no,
       CASE WHEN epoch(min(s.time) - b.start_time) <= getvariable('soc_seconds')
            THEN arg_min(s.pct, s.time) END AS start_soc,
       CASE WHEN epoch(b.end_time - max(s.time)) <= getvariable('soc_seconds')
            THEN arg_max(s.pct, s.time) END AS end_soc
FROM soc s ASOF JOIN bounds b ON s.vehicle_id = b.vehicle_id AND s.time >= b.start_time
WHERE s.time <= b.end_time
GROUP BY b.vehicle_id, b.drive_no, b.start_time, b.end_time;

-- 5. Charging in the middle: battery points gained while the car stood still.
--    (Points gained while rolling are normal: braking puts energy back.)
CREATE OR REPLACE TEMP TABLE charging AS
WITH standing_gains AS (
    SELECT g.vehicle_id, g.time, g.gain
    FROM (SELECT * FROM soc WHERE gain > 0) g
    ASOF JOIN speed s ON s.vehicle_id = g.vehicle_id AND s.time <= g.time
    WHERE s.kmh <= getvariable('moving_kmh')
)
SELECT b.vehicle_id, b.drive_no, sum(g.gain) AS charged
FROM standing_gains g ASOF JOIN bounds b
  ON g.vehicle_id = b.vehicle_id AND g.time > b.start_time
WHERE g.time <= b.end_time
GROUP BY ALL;

-- 6. Outside temperature: the average during the drive.
CREATE OR REPLACE TEMP TABLE temperature AS
SELECT b.vehicle_id, b.drive_no, avg(r.value) AS temp_c
FROM (SELECT vehicle_id, time::TIMESTAMP AS time, value FROM raw
      WHERE value_id = 15 AND value BETWEEN -30 AND 50) r
ASOF JOIN bounds b ON r.vehicle_id = b.vehicle_id AND r.time >= b.start_time
WHERE r.time <= b.end_time
GROUP BY ALL;

-- 7. Extra power: the average during the drive, and for how many seconds we know it.
--    It never removes a drive. Only src/heating.py uses it.
CREATE OR REPLACE TEMP TABLE extra AS
WITH power AS (
    SELECT vehicle_id, time::TIMESTAMP AS time, value AS watt,
           least(getvariable('hold_seconds'), epoch(lead(time::TIMESTAMP) OVER (
               PARTITION BY vehicle_id ORDER BY time) - time::TIMESTAMP)) AS seconds
    FROM raw WHERE value_id = 56 AND value BETWEEN 0 AND getvariable('max_extra_w')
)
SELECT b.vehicle_id, b.drive_no, sum(p.watt * p.seconds) / sum(p.seconds) / 1000 AS extra_kw,
       sum(p.seconds) AS extra_seconds
FROM power p ASOF JOIN bounds b ON p.vehicle_id = b.vehicle_id AND p.time >= b.start_time
WHERE p.time <= b.end_time
GROUP BY ALL;

-- 8. Put it together and give every drive one result: the FIRST rule it breaks, or 'kept'.
CREATE OR REPLACE TABLE drives AS
SELECT b.vehicle_id, b.drive_no, b.start_time, b.end_time,
       d.km, d.gap_km, d.longest_moving_gap, d.whole_speed,
       epoch(b.end_time - b.start_time) / 60 AS minutes,
       d.km / nullif(epoch(b.end_time - b.start_time) / 3600, 0) AS avg_kmh,
       t.temp_c, s.start_soc, s.end_soc, s.start_soc - s.end_soc AS used,
       coalesce(c.charged, 0) AS charged,
       e.extra_kw, coalesce(e.extra_seconds, 0) / nullif(epoch(b.end_time - b.start_time), 0) AS extra_known,
       CASE
           WHEN b.start_time < getvariable('first_day')
             OR b.end_time >= getvariable('last_day')                      THEN '1 impossible date'
           WHEN coalesce(d.km, 0) < getvariable('min_km')                  THEN '2 under 10 km'
           WHEN d.whole_speed                                              THEN '3 old speed signal (whole numbers)'
           WHEN d.longest_moving_gap > getvariable('max_gap_seconds')      THEN '4 long gap while driving'
           WHEN d.gap_km > getvariable('max_gap_share') * d.km             THEN '5 too much distance filled in'
           WHEN s.start_soc IS NULL OR s.end_soc IS NULL                           THEN '6 no battery reading at start or end'
           WHEN coalesce(c.charged, 0) > getvariable('max_charge')         THEN '7 charged during the drive'
           WHEN t.temp_c IS NULL                                           THEN '8 no outside temperature'
           ELSE 'kept'
       END AS result
FROM bounds b
LEFT JOIN distances d   USING (vehicle_id, drive_no)
LEFT JOIN battery s     USING (vehicle_id, drive_no)
LEFT JOIN charging c    USING (vehicle_id, drive_no)
LEFT JOIN temperature t USING (vehicle_id, drive_no)
LEFT JOIN extra e       USING (vehicle_id, drive_no)
ORDER BY b.vehicle_id, b.start_time;
