-- Ingredient swaps (built-in + suggested by cooks) and "I cooked this" logs for streaks and badges.
-- Safe to apply to an existing database.
BEGIN;

-- A swap belongs to an ingredient term like 'buttermilk', not one ingredient row, because the
-- same ingredient shows up under lots of names ("buttermilk", "low-fat buttermilk", ...).
CREATE TABLE IF NOT EXISTS ingredient_swaps (
    swap_id SERIAL PRIMARY KEY,
    term VARCHAR(60) NOT NULL CHECK (term ~ '^[a-z0-9][a-z0-9 &''-]*$'),
    swap VARCHAR(100) NOT NULL CHECK (swap ~ '[^[:space:]]'),
    note VARCHAR(200),
    -- NULL means it's one of PlateShare's built-in swaps.
    submitted_by INT REFERENCES users(user_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ingredient_swaps_term_swap ON ingredient_swaps (term, LOWER(swap));
CREATE INDEX IF NOT EXISTS idx_ingredient_swaps_submitted_by ON ingredient_swaps (submitted_by, created_at);

CREATE TABLE IF NOT EXISTS ingredient_swap_votes (
    swap_id INT NOT NULL REFERENCES ingredient_swaps(swap_id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    PRIMARY KEY (swap_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_ingredient_swap_votes_user_id ON ingredient_swap_votes (user_id);

INSERT INTO ingredient_swaps (term, swap, note) VALUES
    ('buttermilk', '1 cup milk + 1 tbsp lemon juice', 'Stir and let it sit 5 minutes before using.'),
    ('buttermilk', 'Plain yogurt thinned with milk', 'About 3/4 cup yogurt + 1/4 cup milk per cup.'),
    ('egg', '1 tbsp ground flaxseed + 3 tbsp water', 'Per egg. Let it gel for 5 minutes. Best in baking.'),
    ('egg', '1/4 cup unsweetened applesauce', 'Per egg. Works well in muffins and cakes.'),
    ('egg', '1/4 cup mashed ripe banana', 'Per egg. Adds a little banana flavor.'),
    ('butter', 'Vegetable or olive oil', 'Use about 3/4 the amount. Fine for cooking, not for flaky pastry.'),
    ('butter', 'Coconut oil', 'Same amount. Works well in baking.'),
    ('milk', 'Oat, soy, or almond milk', 'Same amount. Pick unsweetened for savory dishes.'),
    ('milk', 'Half water, half evaporated milk', 'Same total amount.'),
    ('heavy cream', '3/4 cup milk + 1/4 cup melted butter', 'Per cup. Good for sauces, but it won''t whip.'),
    ('heavy cream', 'Full-fat coconut milk', 'Same amount. Dairy-free, with a light coconut flavor.'),
    ('whipping cream', '3/4 cup milk + 1/4 cup melted butter', 'Per cup. Good for sauces, but it won''t whip.'),
    ('whipping cream', 'Chilled full-fat coconut cream', 'Whips up like the real thing.'),
    ('sour cream', 'Plain Greek yogurt', 'Same amount.'),
    ('yogurt', 'Sour cream', 'Same amount.'),
    ('greek yogurt', 'Sour cream', 'Same amount.'),
    ('cream cheese', 'Mascarpone', 'Same amount. A little richer.'),
    ('cream cheese', 'Cottage cheese blended until smooth', 'Same amount.'),
    ('ricotta', 'Cottage cheese blended until smooth', 'Same amount.'),
    ('parmesan', 'Pecorino Romano', 'Same amount. A bit saltier.'),
    ('parmesan', 'Nutritional yeast', 'Use about half as much. Dairy-free.'),
    ('mozzarella', 'Provolone', 'Same amount.'),
    ('mayonnaise', 'Plain Greek yogurt', 'Same amount. Tangier and lighter.'),
    ('brown sugar', '1 cup white sugar + 1 tbsp molasses', 'Per cup.'),
    ('brown sugar', 'White sugar', 'Same amount. Bakes up a little less moist.'),
    ('sugar', 'Honey', 'Use 3/4 cup per cup of sugar, and cut other liquid by 1/4 cup.'),
    ('sugar', 'Maple syrup', 'Use 3/4 cup per cup of sugar, and cut other liquid by 3 tbsp.'),
    ('powdered sugar', '1 cup sugar + 1 tbsp cornstarch, blended fine', 'Blend in a blender until powdery.'),
    ('confectioners sugar', '1 cup sugar + 1 tbsp cornstarch, blended fine', 'Blend in a blender until powdery.'),
    ('icing sugar', '1 cup sugar + 1 tbsp cornstarch, blended fine', 'Blend in a blender until powdery.'),
    ('honey', 'Maple syrup', 'Same amount.'),
    ('honey', 'Agave syrup', 'Same amount.'),
    ('maple syrup', 'Honey', 'Same amount.'),
    ('molasses', 'Dark corn syrup or honey', 'Same amount.'),
    ('corn syrup', 'Honey or golden syrup', 'Same amount.'),
    ('self-rising flour', '1 cup all-purpose flour + 1 1/2 tsp baking powder + 1/4 tsp salt', 'Per cup.'),
    ('cake flour', '1 cup all-purpose flour, minus 2 tbsp, plus 2 tbsp cornstarch', 'Per cup. Sift it together.'),
    ('bread flour', 'All-purpose flour', 'Same amount. Slightly less chewy.'),
    ('all-purpose flour', 'Gluten-free 1:1 baking blend', 'Same amount.'),
    ('baking powder', '1/4 tsp baking soda + 1/2 tsp cream of tartar', 'Per 1 tsp baking powder.'),
    ('baking soda', '3 tsp baking powder', 'Per 1 tsp baking soda. Cut the salt a little.'),
    ('cornstarch', '2 tbsp all-purpose flour', 'Per 1 tbsp cornstarch, for thickening.'),
    ('cornstarch', 'Arrowroot powder', 'Same amount.'),
    ('cream of tartar', 'Lemon juice', 'Use twice as much.'),
    ('lemon juice', 'Lime juice', 'Same amount.'),
    ('lemon juice', 'White wine vinegar', 'Use half as much.'),
    ('lime juice', 'Lemon juice', 'Same amount.'),
    ('white wine', 'Chicken or vegetable broth + a splash of vinegar', 'Same amount.'),
    ('red wine', 'Beef broth + 1 tbsp red wine vinegar', 'Per cup.'),
    ('red wine vinegar', 'Apple cider vinegar', 'Same amount.'),
    ('white wine vinegar', 'Apple cider vinegar', 'Same amount.'),
    ('white wine vinegar', 'Rice vinegar', 'Same amount. A little milder.'),
    ('rice vinegar', 'Apple cider vinegar + a pinch of sugar', 'Same amount.'),
    ('balsamic vinegar', 'Red wine vinegar + a little honey', 'About 1 tbsp vinegar + 1/2 tsp honey.'),
    ('apple cider vinegar', 'White wine vinegar or lemon juice', 'Same amount.'),
    ('soy sauce', 'Tamari', 'Same amount. Gluten-free.'),
    ('soy sauce', 'Coconut aminos', 'Same amount. Lower in sodium and a little sweeter.'),
    ('fish sauce', 'Soy sauce + a squeeze of lime', 'Same amount.'),
    ('worcestershire sauce', 'Soy sauce + a pinch of sugar + a splash of vinegar', 'Same amount.'),
    ('garlic', 'Garlic powder', '1/8 tsp per clove.'),
    ('onion', 'Dried minced onion', '1 tbsp per 1/4 cup chopped onion.'),
    ('onion', 'Shallots', 'Same amount. Milder and sweeter.'),
    ('shallot', 'Red onion + a pinch of garlic', 'Same amount.'),
    ('parsley', 'Cilantro', 'Same amount. Different flavor, same freshness.'),
    ('cilantro', 'Parsley + a squeeze of lime', 'Same amount.'),
    ('basil', 'Dried basil', '1 tsp dried per 1 tbsp fresh.'),
    ('oregano', 'Dried oregano', '1 tsp dried per 1 tbsp fresh.'),
    ('thyme', 'Dried thyme', '1 tsp dried per 1 tbsp fresh.'),
    ('rosemary', 'Dried rosemary', '1 tsp dried per 1 tbsp fresh.'),
    ('ginger', 'Ground ginger', '1/4 tsp ground per 1 tbsp fresh.'),
    ('jalapeno', 'Serrano pepper', 'Use less. Serranos are hotter.'),
    ('kosher salt', 'Table salt', 'Use about half as much.'),
    ('chicken broth', 'Vegetable broth', 'Same amount.'),
    ('chicken broth', '1 bouillon cube + 1 cup water', 'Per cup.'),
    ('chicken stock', 'Vegetable broth', 'Same amount.'),
    ('beef broth', 'Mushroom broth', 'Same amount.'),
    ('vegetable broth', 'Chicken broth', 'Same amount. Not vegetarian.'),
    ('breadcrumbs', 'Crushed crackers', 'Same amount.'),
    ('breadcrumbs', 'Rolled oats pulsed in a blender', 'Same amount.'),
    ('bread crumbs', 'Crushed crackers', 'Same amount.'),
    ('panko', 'Regular breadcrumbs, toasted', 'Same amount.'),
    ('tomato paste', 'Tomato sauce, simmered down', '3 tbsp sauce per 1 tbsp paste.'),
    ('tomato sauce', 'Tomato paste + water', 'Equal parts.'),
    ('vanilla extract', 'Maple syrup', 'Same amount.'),
    ('semisweet chocolate', '1 oz unsweetened chocolate + 1 tbsp sugar', 'Per ounce.'),
    ('evaporated milk', 'Equal parts whole milk and heavy cream', 'Same amount.'),
    ('sweetened condensed milk', '1 cup evaporated milk + 1 1/4 cups sugar', 'Simmer until the sugar dissolves.'),
    ('coconut milk', 'Heavy cream', 'Same amount. Not dairy-free.'),
    ('vegetable oil', 'Canola oil', 'Same amount.'),
    ('vegetable oil', 'Melted butter', 'Same amount, in baking.'),
    ('olive oil', 'Avocado oil', 'Same amount.'),
    ('shortening', 'Butter', 'Same amount. Bakes up a little less tender.'),
    ('ground beef', 'Ground turkey', 'Same amount. Add a little oil, it''s leaner.'),
    ('ground beef', 'Cooked lentils', 'About 1 cup cooked lentils per 1/2 lb. Vegetarian.'),
    ('chicken breast', 'Chicken thighs', 'Same amount. Cook a few minutes longer.'),
    ('chicken breast', 'Extra-firm tofu', 'Same amount. Press it dry first. Vegetarian.'),
    ('bacon', 'Turkey bacon', 'Same amount.'),
    ('rice', 'Cauliflower rice', 'Same amount. Low-carb, cooks much faster.'),
    ('rice', 'Quinoa', 'Same amount.'),
    ('allspice', 'Cinnamon + a pinch of nutmeg and cloves', 'Same amount.'),
    ('pumpkin pie spice', '1/2 tsp cinnamon + 1/4 tsp ginger + 1/8 tsp nutmeg + 1/8 tsp cloves', 'Per 1 tsp.')
ON CONFLICT DO NOTHING;

-- "I cooked this" log. One row per person, recipe, and day.
CREATE TABLE IF NOT EXISTS cook_logs (
    cook_log_id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    recipe_id INT NOT NULL REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    cooked_on DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, recipe_id, cooked_on)
);
CREATE INDEX IF NOT EXISTS idx_cook_logs_user_day ON cook_logs (user_id, cooked_on DESC);
CREATE INDEX IF NOT EXISTS idx_cook_logs_recipe_id ON cook_logs (recipe_id);

COMMIT;
