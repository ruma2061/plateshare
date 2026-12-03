BEGIN;

ALTER TABLE recipes ADD COLUMN IF NOT EXISTS voted_level VARCHAR(12)
    CHECK (voted_level IN ('beginner', 'intermediate', 'advanced'));

CREATE TABLE IF NOT EXISTS difficulty_votes (
    recipe_id INT NOT NULL REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (recipe_id, user_id)
);

CREATE OR REPLACE FUNCTION refresh_voted_level() RETURNS trigger AS $$
DECLARE
    target INT;
BEGIN
    IF TG_OP = 'DELETE' THEN target := OLD.recipe_id; ELSE target := NEW.recipe_id; END IF;
    UPDATE recipes SET voted_level = (
        SELECT CASE
            WHEN COUNT(*) < 3 THEN NULL
            WHEN AVG(level) < 1.5 THEN 'beginner'
            WHEN AVG(level) < 2.5 THEN 'intermediate'
            ELSE 'advanced' END
        FROM difficulty_votes WHERE recipe_id = target)
    WHERE recipe_id = target;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS difficulty_votes_refresh ON difficulty_votes;
CREATE TRIGGER difficulty_votes_refresh
    AFTER INSERT OR UPDATE OR DELETE ON difficulty_votes
    FOR EACH ROW EXECUTE FUNCTION refresh_voted_level();

COMMIT;
