-- Registrations FCM has permanently rejected. The Google key is read-only, so
-- the Firestore documents remain; the worker skips them instead.
CREATE TABLE IF NOT EXISTS dead_devices (
  path TEXT PRIMARY KEY,
  since INTEGER NOT NULL
);
