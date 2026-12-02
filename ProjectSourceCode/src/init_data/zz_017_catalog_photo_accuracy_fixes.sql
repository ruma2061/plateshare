BEGIN;

-- Clear inaccurate, non-photo, AI-generated, sideways, or wrong-recipe catalog URLs uncovered during full visual audit:
--   #397: St-Germain liqueur illustration ad, not a real cocktail photograph.
--   #409: Rotated 90 degrees sideways with half the frame occupied by a white stovetop and dial knob.
--   #505: Plain buttered pappardelle close-up with no chicken, marsala gravy, mushrooms, or arugula.
--   #1147: Synthetic AI-generated 1024x1024 scraper image from recipebook.co.za rather than a real dish photo.
--   #1379: Wrong recipe thumbnail (jalapeno-mac-cheese-070220-md-winner.jpg with "Winner!" badge).
-- Preserve any custom replacement photo already assigned.
UPDATE recipes r
SET image_url = NULL,
    image_source_url = NULL
FROM (VALUES
  (397, 'https://www.foodrepublic.com/img/gallery/elderflower-gin-fizz-cocktail-recipe/intro-import.jpg'),
  (409, 'https://img-global.cpcdn.com/recipes/5136735925174272/1200x630cq80/photo.jpg'),
  (505, 'https://food.fnr.sndimg.com/content/dam/images/food/fullset/2007/2/8/0/tm1419_pasta.jpg.rend.hgtvcom.1280.1280.suffix/1371585593497.webp'),
  (1147, 'https://recipebook.co.za/img/all-american-barbecue-sandwiches.jpg'),
  (1379, 'https://del.h-cdn.co/assets/cm/15/10/54f8b683c9b1e_-_jalapeno-mac-cheese-070220-md-winner.jpg')
) AS bad(recipe_id, bad_url)
WHERE r.recipe_id = bad.recipe_id
  AND r.recipe_type = 'official'
  AND r.image_url = bad.bad_url;

-- Remove those official recipes when unphotographed and unused by any cook.
DELETE FROM recipes r
WHERE r.recipe_id IN (397, 409, 505, 1147, 1379)
  AND r.recipe_type = 'official'
  AND r.image_url IS NULL
  AND NOT EXISTS (SELECT 1 FROM saved_recipes s WHERE s.recipe_id = r.recipe_id)
  AND NOT EXISTS (SELECT 1 FROM ratings rt WHERE rt.recipe_id = r.recipe_id)
  AND NOT EXISTS (SELECT 1 FROM recipe_comments c WHERE c.recipe_id = r.recipe_id);

-- Upgrade cropped 16:9 Epicurious URLs to uncropped original dish photographs.
UPDATE recipes r
SET image_url = upgrades.new_url
FROM (VALUES
  (231,
   'https://assets.epicurious.com/photos/59b2c96d5dd1d674a8c825da/16:9/w_1280,c_limit/turkey-shaped-cupcake-recipe-090617.jpg',
   'https://assets.epicurious.com/photos/59b2c96d5dd1d674a8c825da/master/w_1600,c_limit/turkey-shaped-cupcake-recipe-090617.jpg'),
  (371,
   'https://assets.epicurious.com/photos/59a462b7e425862be92096f3/16:9/w_6479,h_3644,c_limit/Dinner-1-2-3-Thai-Meatballs-recipe-14082017.jpg',
   'https://assets.epicurious.com/photos/59a462b7e425862be92096f3/master/w_1600,c_limit/Dinner-1-2-3-Thai-Meatballs-recipe-14082017.jpg'),
  (387,
   'https://assets.epicurious.com/photos/560d996ff9a84192308a19b8/16:9/w_336,h_189,c_limit/237887.jpg',
   'https://assets.epicurious.com/photos/560d996ff9a84192308a19b8/master/pass/237887.jpg'),
  (650,
   'https://assets.epicurious.com/photos/580549c8e69a1515419d3ed6/16:9/w_1819,h_1023,c_limit/anchovy-pasta-with-garlic-breadcrumbs-BA-101416.jpg',
   'https://assets.epicurious.com/photos/580549c8e69a1515419d3ed6/master/w_1600,c_limit/anchovy-pasta-with-garlic-breadcrumbs-BA-101416.jpg'),
  (873,
   'https://assets.epicurious.com/photos/59496f9e7a84a95bcfcc4445/16:9/w_2000,h_1125,c_limit/soy-basted-thin-cut-pork-chops-with-jalapenos-BA-062017.jpg',
   'https://assets.epicurious.com/photos/59496f9e7a84a95bcfcc4445/master/w_1600,c_limit/soy-basted-thin-cut-pork-chops-with-jalapenos-BA-062017.jpg'),
  (1044,
   'https://assets.epicurious.com/photos/5612e60cf35fab51707e7e9a/16:9/w_336,h_189,c_limit/102136.jpg',
   'https://assets.epicurious.com/photos/5612e60cf35fab51707e7e9a/master/pass/102136.jpg'),
  (1087,
   'https://assets.epicurious.com/photos/5509b34e3f2f10b269088403/16:9/w_2080,h_1170,c_limit/51264510_salsa-de-chile-morita_1x1.jpg',
   'https://assets.epicurious.com/photos/5509b34e3f2f10b269088403/master/w_1600,c_limit/51264510_salsa-de-chile-morita_1x1.jpg'),
  (1212,
   'https://assets.epicurious.com/photos/59ba901153a93c2186315ffc/16:9/w_6720,h_3780,c_limit/How-to-Make-Chipotle-Rice-recipe-28082017.jpg',
   'https://assets.epicurious.com/photos/59ba901153a93c2186315ffc/master/w_1600,c_limit/How-to-Make-Chipotle-Rice-recipe-28082017.jpg')
) AS upgrades(recipe_id, old_url, new_url)
WHERE r.recipe_id = upgrades.recipe_id
  AND r.recipe_type = 'official'
  AND r.image_url = upgrades.old_url;

-- Point Chef John's Barbecue Chicken photo credit at the exact recipe page rather than a roundup.
UPDATE recipes r
SET image_source_url = 'https://www.allrecipes.com/recipe/236990/chef-johns-barbecue-chicken/'
WHERE r.recipe_id = 19
  AND r.recipe_type = 'official'
  AND r.image_source_url = 'https://www.allrecipes.com/chef-johns-best-fathers-day-recipes-8753859';

COMMIT;
