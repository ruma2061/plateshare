CREATE TABLE IF NOT EXISTS shopping_cart_items (
    item_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients,
    merge_name TEXT,
    unit TEXT NOT NULL,
    quantity NUMERIC NOT NULL CHECK (quantity > 0),
    note TEXT,
    already_have BOOLEAN NOT NULL DEFAULT FALSE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, merge_name, unit)
);

-- Keep the shopping list usable if the cook later edits or removes a planned meal.
CREATE TABLE IF NOT EXISTS shopping_cart_sources (
    source_id SERIAL PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES shopping_cart_items ON DELETE CASCADE,
    recipe_id INTEGER REFERENCES recipes ON DELETE SET NULL,
    title TEXT NOT NULL,
    servings INTEGER NOT NULL,
    meal_id INTEGER REFERENCES planned_meals ON DELETE SET NULL,
    meal_date DATE,
    slot TEXT
);
CREATE INDEX IF NOT EXISTS shopping_cart_sources_item ON shopping_cart_sources (item_id, source_id);
