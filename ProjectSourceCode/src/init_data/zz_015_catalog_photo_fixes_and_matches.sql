BEGIN;

-- Clear catalog photo URLs that no longer serve an image (403/404) so those recipes
-- use verified local dish photography instead of a broken image. Preserve any custom replacement.
UPDATE recipes r
SET image_url = NULL, image_source_url = NULL
FROM (VALUES
  (310, 'https://www.lemonsforlulu.com/wp-content/uploads/2013/11/Butterscotch-Marshmallow-Bites-3.jpg'),
  (1113, 'https://navs-online.org/wp-content/uploads/2016/03/Edamame-Burger-min.jpg')
) AS broken(recipe_id, broken_url)
WHERE r.recipe_id = broken.recipe_id
  AND r.recipe_type = 'official'
  AND r.image_url = broken.broken_url;

-- Add newly verified exact-dish publisher photographs while preserving any photo already assigned.
UPDATE recipes r
SET image_url = photos.image_url, image_source_url = photos.source_url
FROM (VALUES
  (558, 'www.tasteofhome.com/recipes/apple-cranberry-stuffing/',
   'https://www.tasteofhome.com/recipes/cranberry-apple-stuffing/',
   'https://www.tasteofhome.com/wp-content/uploads/2018/01/Cranberry-Apple-Stuffing_EXPS_FT20_108940_F_0812_1.jpg'),
  (618, 'www.tasteofhome.com/recipes/traditional-chicken-a-la-king/',
   'https://www.tasteofhome.com/recipes/comforting-chicken-a-la-king/',
   'https://www.tasteofhome.com/wp-content/uploads/2025/01/Comforting-Chicken-a-la-King_EXPS_TOHD24_36654_SuzanNajjar_8.jpg'),
  (746, 'www.tasteofhome.com/recipes/country-pumpkin-muffins/',
   'https://www.tasteofhome.com/recipes/country-pumpkin-muffins/',
   'https://www.tasteofhome.com/wp-content/uploads/2018/01/Country-Pumpkin-Muffins_EXPS_FT23_3867_EC_0824_8.jpg'),
  (762, 'www.tasteofhome.com/recipes/four-ingredient-tumbleweeds/',
   'https://www.tasteofhome.com/recipes/four-ingredient-tumbleweeds/',
   'https://www.tasteofhome.com/wp-content/uploads/2024/09/Tumbleweed-Dessert_EXPS_TOHD24_29810_DianaRattray_6.jpg'),
  (790, 'www.food.com/recipe/salmon-cake-sliders-garlic-aioli-523647',
   'https://www.food.com/recipe/salmon-cake-sliders-garlic-aioli-523647',
   'https://img.sndimg.com/food/image/upload/q_92,fl_progressive,w_1200,c_scale/v1/img/submissions/recipe/0/iqgDhURQiCb9qigNzhw4_IMG_0186.JPG'),
  (791, 'cookpad.com/us/recipes/151045-lemon-basil-chicken-saute',
   'https://cookpad.com/eng/recipes/151045',
   'https://img-global.cpcdn.com/recipes/6074320712368128/1200x630cq80/photo.jpg'),
  (975, 'www.food.com/recipe/lailanis-quot-pressure-cooker-quot-stuffed-pepper-casserole-529875',
   'https://www.food.com/recipe/lailanis-quot-pressure-cooker-quot-stuffed-pepper-casserole-529875',
   'https://img.sndimg.com/food/image/upload/q_92,fl_progressive,w_1200,c_scale/v1/img/submissions/recipe/997542/ZEqaHooiSwabzh4707pn_20170110_185353.jpg')
) AS photos(recipe_id, seed_source, source_url, image_url)
WHERE r.recipe_id = photos.recipe_id
  AND r.recipe_type = 'official'
  AND r.image_url IS NULL
  AND r.description = 'Source: ' || photos.seed_source;

COMMIT;
