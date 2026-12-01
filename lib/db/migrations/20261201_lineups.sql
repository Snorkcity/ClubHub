-- Additive only. Apply to development during lineup review; production requires approval.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('nahreo-lineup-schema'));
CREATE TABLE IF NOT EXISTS lineups (
  id serial PRIMARY KEY,
  team_id integer NOT NULL REFERENCES teams(id),
  coach_id integer NOT NULL REFERENCES users(id),
  version integer NOT NULL DEFAULT 1,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lineups_team_coach_unique ON lineups(team_id, coach_id);
CREATE TABLE IF NOT EXISTS lineup_snapshots (
  id text PRIMARY KEY,
  team_id integer NOT NULL REFERENCES teams(id),
  coach_id integer NOT NULL REFERENCES users(id),
  chat_id integer NOT NULL REFERENCES chats(id),
  team_name text NOT NULL,
  state jsonb NOT NULL,
  players jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
