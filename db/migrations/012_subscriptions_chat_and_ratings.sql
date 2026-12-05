-- GoRide subscriptions, optional ride preference, ratings and cross-device ride chat.
ALTER TABLE driver_applications
  ADD COLUMN subscription_plan text NOT NULL DEFAULT 'demo_free',
  ADD COLUMN subscription_expires_at timestamptz;

ALTER TABLE driver_applications
  ADD CONSTRAINT driver_applications_subscription_plan_check
  CHECK (
    (vehicle = 'Car' AND subscription_plan IN ('daily', 'monthly', 'yearly', 'demo_free'))
    OR
    (vehicle <> 'Car' AND subscription_plan IN ('daily', 'weekly', 'monthly', 'demo_free'))
  ) NOT VALID;

ALTER TABLE rides
  ADD COLUMN requested_female_driver boolean NOT NULL DEFAULT false,
  ADD COLUMN rating smallint,
  ADD COLUMN rating_comment text NOT NULL DEFAULT '',
  ADD COLUMN rated_at timestamptz;

ALTER TABLE rides
  ADD CONSTRAINT rides_rating_range_check
  CHECK (rating IS NULL OR rating BETWEEN 1 AND 5) NOT VALID;

CREATE TABLE ride_messages (
  id bigserial PRIMARY KEY,
  ride_id text NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('passenger', 'driver')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ride_messages_ride_created_idx
  ON ride_messages (ride_id, created_at ASC);
