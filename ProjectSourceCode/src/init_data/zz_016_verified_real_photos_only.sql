BEGIN;

-- Add verified exact-dish publisher photograph for Heston Blumenthal's pan-seared cod.
UPDATE recipes r
SET image_url = 'https://loveincorporated.blob.core.windows.net/contentimages/main/heston+pan+seared+cod+with+leek+and+potato+sauce+resized.jpg',
    image_source_url = 'https://www.lovefood.com/recipes/58280/heston-blumenthals-panseared-cod-with-leek-and-potato-sauce-recipe'
WHERE r.recipe_id = 519
  AND r.recipe_type = 'official'
  AND r.image_url IS NULL
  AND r.description = 'Source: www.lovefood.com/guide/recipes/28955/heston-blumenthals-panseared-cod-with-leek-and-potato-sauce-recipe';

-- Curate the official catalog so every official dish displays its own real, unique,
-- verified photograph rather than reusing stock images. Preserve all user-authored
-- recipes and any official recipe a user has already saved, rated, or commented on.
DELETE FROM recipes r
WHERE r.recipe_type = 'official'
  AND r.image_url IS NULL
  AND NOT EXISTS (SELECT 1 FROM saved_recipes s WHERE s.recipe_id = r.recipe_id)
  AND NOT EXISTS (SELECT 1 FROM ratings rt WHERE rt.recipe_id = r.recipe_id)
  AND NOT EXISTS (SELECT 1 FROM recipe_comments c WHERE c.recipe_id = r.recipe_id);

COMMIT;
