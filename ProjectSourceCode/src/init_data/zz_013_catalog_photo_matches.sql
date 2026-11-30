BEGIN;

-- Match the original catalog source before adding an exact-dish photograph.
-- Existing recipe photos take precedence when this migration is rerun.
UPDATE recipes r
SET image_url = photos.image_url, image_source_url = photos.source_url
FROM (VALUES
  (722, 'tastykitchen.com/recipes/main-courses/broccoli-cheddar-baked-potatoes/',
   'https://mytherapistcooks.com/broccoli-cheddar-baked-potatoes/',
   'https://mytherapistcooks.com/wp-content/uploads/2013/01/pretty-potato-ready-to-eat.jpg?w=529'),
  (1147, 'cookeatshare.com/recipes/all-american-barbecue-sandwiches-63218',
   'https://recipebook.co.za/recipe/all-american-barbecue-sandwiches',
   'https://recipebook.co.za/img/all-american-barbecue-sandwiches.jpg')
) AS photos(recipe_id, seed_source, source_url, image_url)
WHERE r.recipe_id = photos.recipe_id AND r.recipe_type = 'official' AND r.image_url IS NULL
  AND r.description = 'Source: ' || photos.seed_source;

COMMIT;
