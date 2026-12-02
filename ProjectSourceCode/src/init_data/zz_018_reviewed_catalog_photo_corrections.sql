BEGIN;

-- Pineapple Ring A Lings: crumb-coated, skillet-fried rings from Foodista contributor kathyvegas.
-- Passion Fruit Sparklers: percent-encoded photograph linked from Emeril's exact drink page.
-- Creole Calamari: percent-encoded photograph of the fried calamari, sauce, and olive salad.
DO $review$
DECLARE
  fix RECORD;
  actual recipes%ROWTYPE;
  reason TEXT;
BEGIN
  FOR fix IN
    SELECT * FROM (VALUES (
      16,
      'www.cookbooks.com/Recipe-Details.aspx?id=251540',
      'https://spaceshipsandlaserbeams.com/wp-content/uploads/2024/08/Scalloped-Pineapple-Hero1.jpg',
      'https://spaceshipsandlaserbeams.com/scalloped-pineapple/',
      'https://cloud.foodista.com/content/images/9abc95aec5249de9453fd2366743559ea17a06bd_607x400.jpg',
      'https://www.foodista.com/recipe/55RR2VX3/crispy-pineapple-fritters'
    ), (
      171,
      'www.myrecipes.com/recipe/passion-fruit-sparklers',
      'https://static.emerils.com/styles/wmax-600-sq/public/passion fruit sparkler 21.jpg?itok=PaGyV9Zs',
      'https://www.emerils.com/source/emeril-live-em1f80e',
      'https://static.emerils.com/styles/wmax-600-sq/public/passion%20fruit%20sparkler%2021.jpg?itok=PaGyV9Zs',
      'https://www.emerils.com/126074/passion-fruit-sparkler'
    ), (
      733,
      'www.foodnetwork.com/recipes/emeril-lagasse/creole-calamari-with-smoked-tomato-sauce-and-olive-salad-recipe.html',
      'https://static.emerils.com/Kicked up Fried Calamari.jpg',
      'https://www.emerils.com/123519/kicked-fried-calamari-creole-olive-salad',
      'https://static.emerils.com/Kicked%20up%20Fried%20Calamari.jpg',
      'https://www.emerils.com/123519/kicked-fried-calamari-creole-olive-salad'
    )) AS v(recipe_id, original_source, old_url, old_credit, new_url, new_credit)
  LOOP
    SELECT * INTO actual FROM recipes r WHERE r.recipe_id = fix.recipe_id FOR UPDATE;
    reason := NULL;
    IF NOT FOUND THEN
      reason := 'missing recipe';
    ELSIF actual.recipe_type IS DISTINCT FROM 'official'
      OR actual.description IS DISTINCT FROM 'Source: ' || fix.original_source THEN
      reason := 'recipe type or original source conflict';
    ELSIF actual.image_url IS NOT DISTINCT FROM fix.new_url
      AND actual.image_source_url IS NOT DISTINCT FROM fix.new_credit THEN
      CONTINUE;
    ELSIF actual.image_url IS DISTINCT FROM fix.old_url
      OR actual.image_source_url IS DISTINCT FROM fix.old_credit
      OR EXISTS (SELECT FROM recipe_photos p WHERE p.recipe_id = fix.recipe_id) THEN
      reason := 'photo or credit differs from the reviewed assignment, or a local photo exists';
    ELSE
      UPDATE recipes SET image_url = fix.new_url, image_source_url = fix.new_credit
      WHERE recipe_id = fix.recipe_id;
    END IF;
    IF reason IS NOT NULL THEN
      RAISE WARNING 'PlateShare photo reconciliation: recipe % (%): %',
        fix.recipe_id, fix.original_source, reason;
    END IF;
  END LOOP;
END
$review$;

COMMIT;
