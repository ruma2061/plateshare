// POST /recipes/pantry/scan: "Scan my fridge".
// The photo is received into memory, re-encoded (max 1024 px JPEG, metadata stripped), sent to
// the AI scanner without any user data, and dropped. Nothing is written to disk or the database.

const { asyncRoute, wantsJson } = require('../lib/http');
const { createAuthRateLimiter } = require('../middleware/security');
const { encodeRasterPhoto, createImageUpload } = require('../photos');
const { detectIngredients: defaultDetectIngredients, AiUnavailableError } = require('../ai/fridgeScan');
const { matchIngredientNames, buildScanViewModel, scanError, SCAN_MESSAGES } = require('./ingredientMatch');

const SCAN_COOLDOWN_MS = 10 * 1000;
const SCAN_PHOTO_SIZE = 1024;

const receiveFridgePhoto = createImageUpload({
  fieldName: 'photo',
  maxFields: 5,
  maxFieldSize: 256,
  errorProp: 'fridgePhotoUploadError',
});

const encodeFridgePhoto = file => encodeRasterPhoto(file, {
  width: SCAN_PHOTO_SIZE, height: SCAN_PHOTO_SIZE, fit: 'inside',
});

const isAiUnavailable = error => error instanceof AiUnavailableError || error?.name === 'AiUnavailableError';

function registerPantryScanRoute(router, {
  db,
  verifyCsrf,
  pantrySuggestions,
  maxChecked,
  detectIngredients = defaultDetectIngredients,
  scanCooldownMs = SCAN_COOLDOWN_MS,
}) {
  const renderScan = (req, res, status, scan) => {
    if (wantsJson(req)) return res.status(status).json({ scan });
    return res.status(status).render('pages/pantry', {
      title: 'Cook with what you have', have: '', pantrySuggestions, scan,
    });
  };

  // One scan per user every ~10 s. Checked after CSRF so forged requests cannot burn it.
  const scanCooldown = createAuthRateLimiter({
    windowMs: scanCooldownMs,
    max: 1,
    enabled: scanCooldownMs > 0,
    keyGenerator: req => `fridge-scan:${req.session.user.user_id}`,
    onLimit: (req, res) => renderScan(req, res, 429, scanError(SCAN_MESSAGES.cooldown)),
  });

  router.post('/recipes/pantry/scan', receiveFridgePhoto, verifyCsrf, scanCooldown, asyncRoute(async (req, res) => {
    if (req.fridgePhotoUploadError) return renderScan(req, res, 400, scanError(SCAN_MESSAGES.badPhoto));
    if (!req.file?.buffer?.length) return renderScan(req, res, 400, scanError(SCAN_MESSAGES.noPhoto));

    let jpeg;
    try {
      jpeg = await encodeFridgePhoto(req.file);
    } catch {
      return renderScan(req, res, 400, scanError(SCAN_MESSAGES.badPhoto));
    } finally {
      req.file.buffer = null; // Release the original upload; only the re-encoded copy leaves this function.
    }

    let detection;
    try {
      detection = await detectIngredients(jpeg);
    } catch (error) {
      // Log only the failure category: never the photo, the key, or the model output.
      console.warn('Fridge scan unavailable:', isAiUnavailable(error) ? error.reason || 'unavailable' : error?.name || 'error');
      return renderScan(req, res, 503, scanError(SCAN_MESSAGES.aiUnavailable));
    }

    let scan;
    try {
      const detected = Array.isArray(detection?.ingredients) ? detection.ingredients : [];
      const matches = await matchIngredientNames(db, detected.map(item => item?.name));
      scan = buildScanViewModel(detection, matches, { maxChecked });
    } catch (error) {
      console.error('Fridge scan matching failed:', error?.code || error?.name || 'error');
      return renderScan(req, res, 503, scanError(SCAN_MESSAGES.aiUnavailable));
    }
    return renderScan(req, res, 200, scan);
  }));
}

module.exports = { registerPantryScanRoute, encodeFridgePhoto, SCAN_COOLDOWN_MS, SCAN_PHOTO_SIZE };
