-- Skill level tags, kitchen tools, recipe import source, and notifications.
-- Safe to apply to an existing database.
BEGIN;

-- Skill level tags
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS skill_level VARCHAR(12)
    CHECK (skill_level IN ('beginner', 'intermediate', 'advanced'));

-- Where an imported recipe came from
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS source_url TEXT;

-- Guess a level for recipes that don't have one yet, from total time and ingredient count.
UPDATE recipes r SET skill_level = CASE
    WHEN COALESCE(r.prep_time, 0) + COALESCE(r.cook_time, 0) > 90 OR counts.n > 14 THEN 'advanced'
    WHEN COALESCE(r.prep_time, 0) + COALESCE(r.cook_time, 0) <= 30 AND counts.n <= 8 THEN 'beginner'
    ELSE 'intermediate'
  END
FROM (
  SELECT r2.recipe_id, COUNT(ri.ingredient_id)::int AS n
  FROM recipes r2 LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r2.recipe_id
  GROUP BY r2.recipe_id
) counts
WHERE counts.recipe_id = r.recipe_id AND r.skill_level IS NULL;

-- Kitchen tools
CREATE TABLE IF NOT EXISTS kitchen_tools (
    tool_id SERIAL PRIMARY KEY,
    slug VARCHAR(40) UNIQUE NOT NULL,
    name VARCHAR(60) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0
);

INSERT INTO kitchen_tools (slug, name, sort_order) VALUES
    ('oven', 'Oven', 1),
    ('microwave', 'Microwave', 2),
    ('blender', 'Blender', 3),
    ('food-processor', 'Food processor', 4),
    ('stand-mixer', 'Stand or hand mixer', 5),
    ('slow-cooker', 'Slow cooker', 6),
    ('pressure-cooker', 'Pressure cooker / Instant Pot', 7),
    ('air-fryer', 'Air fryer', 8),
    ('grill', 'Grill', 9),
    ('deep-fryer', 'Deep fryer', 10)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS recipe_tools (
    recipe_id INT NOT NULL REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    tool_id INT NOT NULL REFERENCES kitchen_tools(tool_id) ON DELETE CASCADE,
    PRIMARY KEY (recipe_id, tool_id)
);
CREATE INDEX IF NOT EXISTS idx_recipe_tools_tool_id ON recipe_tools (tool_id);

CREATE TABLE IF NOT EXISTS user_tools (
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    tool_id INT NOT NULL REFERENCES kitchen_tools(tool_id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, tool_id)
);

-- Tag existing recipes with the tools their directions mention.
INSERT INTO recipe_tools (recipe_id, tool_id)
SELECT r.recipe_id, t.tool_id
FROM recipes r
JOIN kitchen_tools t ON (
    (t.slug = 'oven' AND r.directions ~* '(\mbake|\mbaking|\moven|\mroast|\mbroil|preheat)')
 OR (t.slug = 'microwave' AND r.directions ~* '\mmicrowave')
 OR (t.slug = 'blender' AND r.directions ~* '\mblender|blend until (smooth|pureed|puréed)')
 OR (t.slug = 'food-processor' AND r.directions ~* 'food processor')
 OR (t.slug = 'stand-mixer' AND r.directions ~* '(stand|electric|hand) mixer')
 OR (t.slug = 'slow-cooker' AND r.directions ~* 'slow cooker|crock ?pot')
 OR (t.slug = 'pressure-cooker' AND r.directions ~* 'pressure cooker|instant pot')
 OR (t.slug = 'air-fryer' AND r.directions ~* 'air fryer')
 OR (t.slug = 'grill' AND r.directions ~* '\mgrill(ing|ed)?\M' AND r.directions !~* 'grill pan')
 OR (t.slug = 'deep-fryer' AND r.directions ~* 'deep fryer|deep-fry|deep fry')
)
ON CONFLICT DO NOTHING;

-- Notifications
CREATE TABLE IF NOT EXISTS notifications (
    notification_id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    actor_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    kind VARCHAR(30) NOT NULL CHECK (kind IN (
        'follow', 'follow_request', 'follow_accepted', 'comment', 'save'
    )),
    recipe_id INT REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMPTZ,
    CHECK (user_id <> actor_id)
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON notifications (user_id, created_at DESC, notification_id DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON notifications (user_id) WHERE read_at IS NULL;

COMMIT;
