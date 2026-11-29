const multer = require('multer');
const { encodeRasterPhoto, MAX_PHOTO_BYTES, PHOTO_TYPES, PHOTO_ERROR } = require('../photos');
const { recipeVisibility } = require('./visibility');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 180, parts: 182, fieldSize: 45000 },
  fileFilter(req, file, callback) {
    req.recipePhotoAttempted = true;
    const supported = PHOTO_TYPES.has(file.mimetype);
    if (!supported) req.recipePhotoUploadError = PHOTO_ERROR;
    callback(null, supported);
  },
}).single('recipe_photo');

function receiveRecipePhoto(req, res, next) {
  upload(req, res, error => {
    if (error) req.recipePhotoUploadError = PHOTO_ERROR;
    next();
  });
}

const encodeRecipePhoto = file => encodeRasterPhoto(file, { width: 1600, height: 1600, fit: 'inside' });
const recipePhotoPath = recipeId => `/recipes/${recipeId}/photo`;

function externalRecipeImageUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Invalid or empty photo URL. */ }
  return null;
}

function localRecipeImageUrl(recipe) {
  if (!recipe) return null;
  if (Number.isInteger(recipe.recipe_id) && recipe.recipe_id > 0 &&
    recipe.image_url === recipePhotoPath(recipe.recipe_id)) return recipe.image_url;
  return null;
}

const recipeImageUrl = recipe => localRecipeImageUrl(recipe) || externalRecipeImageUrl(recipe?.image_url);

async function storeRecipePhoto(db, recipeId, photo) {
  await db.none(`INSERT INTO recipe_photos (recipe_id, photo_bytes) VALUES ($1, $2)
    ON CONFLICT (recipe_id) DO UPDATE SET photo_bytes = EXCLUDED.photo_bytes`, [recipeId, photo]);
  await db.none('UPDATE recipes SET image_url = $2 WHERE recipe_id = $1', [recipeId, recipePhotoPath(recipeId)]);
}

async function sendRecipePhoto(db, req, res) {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  const photo = await db.oneOrNone(`SELECT p.photo_bytes FROM recipe_photos p
    JOIN recipes r USING (recipe_id) LEFT JOIN users u ON u.user_id = r.user_id
    WHERE r.recipe_id = $2 AND r.image_url = $3 AND ${recipeVisibility}`,
  [req.session.user.user_id, req.recipeId, recipePhotoPath(req.recipeId)]);
  if (!photo) return res.status(404).end();
  return res.type('jpeg').send(Buffer.from(photo.photo_bytes));
}

module.exports = { receiveRecipePhoto, encodeRecipePhoto, externalRecipeImageUrl,
  localRecipeImageUrl, recipeImageUrl, storeRecipePhoto, sendRecipePhoto };
