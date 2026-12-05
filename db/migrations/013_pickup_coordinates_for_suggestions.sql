-- Store approximate pickup coordinates for demand clustering and driver guidance.
ALTER TABLE rides
  ADD COLUMN pickup_lat double precision,
  ADD COLUMN pickup_lng double precision;

ALTER TABLE rides
  ADD CONSTRAINT rides_pickup_coordinates_pair_check
  CHECK (
    (pickup_lat IS NULL AND pickup_lng IS NULL)
    OR
    (pickup_lat IS NOT NULL AND pickup_lng IS NOT NULL AND pickup_lat BETWEEN -90 AND 90 AND pickup_lng BETWEEN -180 AND 180)
  ) NOT VALID;

CREATE INDEX rides_open_pickup_coordinates_idx
  ON rides (status, pickup_lat, pickup_lng)
  WHERE status = 'searching';
