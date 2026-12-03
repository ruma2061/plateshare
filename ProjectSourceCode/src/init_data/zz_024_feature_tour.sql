-- A short feature tour shown once, the first time someone lands on Discover after setup.
-- Separate from the setup steps (profile, friends, taste), which are unchanged.
-- Safe to apply to an existing database.
BEGIN;

-- Accounts that already exist see the tour once (FALSE), then the default flips to TRUE.
ALTER TABLE users ADD COLUMN IF NOT EXISTS tour_seen BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ALTER COLUMN tour_seen SET DEFAULT TRUE;

-- People signing up through the app start with setup not done, so they get the tour too.
-- Accounts made any other way (seed data, scripts, tests) skip it.
CREATE OR REPLACE FUNCTION new_user_tour() RETURNS trigger AS $$
BEGIN
    IF NOT NEW.onboarding_completed THEN NEW.tour_seen := FALSE; END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_new_user_tour ON users;
CREATE TRIGGER users_new_user_tour BEFORE INSERT ON users
    FOR EACH ROW EXECUTE FUNCTION new_user_tour();

COMMIT;
