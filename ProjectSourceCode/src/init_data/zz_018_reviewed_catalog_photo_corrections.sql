-- Correct only the original catalog assignments, preserving local replacements.
UPDATE recipes r
SET image_url = v.new_url, image_source_url = v.new_credit
FROM (VALUES (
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
WHERE r.recipe_id = v.recipe_id
  AND r.recipe_type = 'official'
  AND r.description = 'Source: ' || v.original_source
  AND r.image_url = v.old_url
  AND r.image_source_url = v.old_credit
  AND NOT EXISTS (SELECT 1 FROM recipe_photos p WHERE p.recipe_id = r.recipe_id);
