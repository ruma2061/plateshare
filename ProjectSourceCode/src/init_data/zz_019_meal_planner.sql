CREATE TABLE IF NOT EXISTS planned_meals (
    meal_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    recipe_id INTEGER NOT NULL REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    meal_date DATE NOT NULL,
    slot TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
    servings INTEGER NOT NULL CHECK (servings > 0),
    UNIQUE (user_id, meal_date, slot)
);
