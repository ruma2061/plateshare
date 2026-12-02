BEGIN;

-- Add verified exact-dish publisher photographs while preserving any photo already assigned.
UPDATE recipes r
SET image_url = photos.image_url,
    image_source_url = photos.source_url
FROM (VALUES
  (252, 'www.lovefood.com/guide/recipes/12338/lucas-hollwegs-cold-rare-roast-beef-with-dill-and-mustard',
   'https://www.lovefood.com/recipes/60454/lucas-hollwegs-cold-rare-roast-beef-with-dill-and-mustard',
   'https://loveincorporated.blob.core.windows.net/contentimages/main/coldrarebeef77099.jpg'),
  (493, 'tastykitchen.com/recipes/appetizers-and-snacks/peppered-sour-cherry-and-goat-cheese-tarts/',
   'https://strawberriesforsupper.com/peppered-sour-cherry-goat-cheese-tarts/',
   'https://strawberriesforsupper.com/wp-content/uploads/2015/08/Peppered-Sour-Cherry-and-Goat-Cheese-Tarts-2.jpg'),
  (519, 'www.lovefood.com/guide/recipes/28955/heston-blumenthals-panseared-cod-with-leek-and-potato-sauce-recipe',
   'https://www.lovefood.com/recipes/58280/heston-blumenthals-panseared-cod-with-leek-and-potato-sauce-recipe',
   'https://loveincorporated.blob.core.windows.net/contentimages/main/heston+pan+seared+cod+with+leek+and+potato+sauce+resized.jpg'),
  (578, 'tastykitchen.com/recipes/appetizers-and-snacks/rosemary-olive-oil-crackers/',
   'https://dinnersdishesanddesserts.com/rosemary-olive-oil-crackers/',
   'https://dinnersdishesanddesserts.com/wp-content/uploads/2021/06/Rosemary-Crackers-7-square-scaled.jpg'),
  (956, 'recipes-plus.com/api/v2.0/recipes/35352',
   'https://www.womensweeklyfood.com.au/recipe/slow-cooker-recipes/creamy-lemon-thyme-chicken-13897/',
   'https://api.photon.aremedia.net.au/wp-content/uploads/sites/4/2015/03/19/286be6bafbb948b0a750cad3e055b58b/creamy-lemon-thyme-chicken.jpg?fit=2048%2C1536&format=auto'),
  (1243, 'recipes-plus.com/api/v2.0/recipes/26892',
   'https://www.nzwomansweeklyfood.co.nz/recipe/lunch/chinese-spaghetti-26877/',
   'https://api.photon.aremedia.net.au/wp-content/uploads/sites/11/food/2014/12/01/AustralianTableBR112375/chinese-spaghetti.jpg?fit=2048%2C1536&format=auto')
) AS photos(recipe_id, seed_source, source_url, image_url)
WHERE r.recipe_id = photos.recipe_id
  AND r.recipe_type = 'official'
  AND r.image_url IS NULL
  AND r.description = 'Source: ' || photos.seed_source;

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
