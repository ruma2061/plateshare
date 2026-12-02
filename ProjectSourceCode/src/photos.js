const multer = require('multer');
const sharp = require('sharp');
const { isValidCsrfToken } = require('./middleware/csrf');
const { renderError } = require('./lib/http');

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PHOTO_ERROR = 'Choose a valid JPG, PNG, or WebP photo up to 5 MB.';
const FIELD_LIMIT_ERROR = 'One or more form fields exceed the allowed size or count.';

const toCamelCase = value => value.replace(/_([a-z])/g, (_, char) => char.toUpperCase());

async function encodeRasterPhoto(file, { width, height, fit }) {
  try {
    const image = sharp(file.buffer, { limitInputPixels: 16_000_000, failOn: 'warning' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error(PHOTO_ERROR);
    // Re-encoding removes metadata and keeps the stored file in a single raster format.
    return await image.rotate().resize(width, height, { fit, withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new Error(PHOTO_ERROR);
  }
}

function createImageUpload({ fieldName, maxFields = 20, maxFieldSize = 4096, errorProp } = {}) {
  const attemptedProp = `${fieldName}Attempted`;
  const camelAttemptedProp = `${toCamelCase(fieldName)}Attempted`;
  const camelErrorProp = `${toCamelCase(fieldName)}UploadError`;

  const setError = (req, message) => {
    if (errorProp) {
      req[errorProp] = message;
    } else {
      req.photoUploadError = message;
      req[camelErrorProp] = message;
    }
  };

  const getError = req => (errorProp ? req[errorProp] : (req[camelErrorProp] || req.photoUploadError));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_PHOTO_BYTES,
      files: 1,
      fields: maxFields,
      parts: maxFields + 2,
      fieldSize: maxFieldSize,
    },
    fileFilter(req, file, callback) {
      req[attemptedProp] = true;
      req[camelAttemptedProp] = true;
      const supported = PHOTO_TYPES.has(file.mimetype);
      if (!supported) setError(req, PHOTO_ERROR);
      callback(null, supported);
    },
  }).single(fieldName);

  return function receiveImageUpload(req, res, next) {
    const headerToken = req.get('x-csrf-token');
    if (headerToken !== undefined && !isValidCsrfToken(headerToken, req.session?.recipeCsrfToken)) {
      return renderError(req, res, {
        status: 403,
        title: 'Session Expired',
        message: 'This form expired. Reload the page and try again.',
      });
    }

    return upload(req, res, error => {
      if (error) {
        const isFieldOverflow = error.code === 'LIMIT_FIELD_COUNT'
          || error.code === 'LIMIT_FIELD_KEY'
          || error.code === 'LIMIT_FIELD_VALUE';
        const isFileError = error.code === 'LIMIT_FILE_SIZE'
          || error.code === 'LIMIT_FILE_COUNT'
          || error.code === 'LIMIT_UNEXPECTED_FILE';

        if (isFileError) {
          req[attemptedProp] = true;
          req[camelAttemptedProp] = true;
          setError(req, PHOTO_ERROR);
        } else if (isFieldOverflow) {
          if (!getError(req)) setError(req, FIELD_LIMIT_ERROR);
        } else if (error.code === 'LIMIT_PART_COUNT' && !req[attemptedProp]) {
          if (!getError(req)) setError(req, FIELD_LIMIT_ERROR);
        } else if (!getError(req)) {
          setError(req, PHOTO_ERROR);
        }
      }
      return next();
    });
  };
}

module.exports = { encodeRasterPhoto, MAX_PHOTO_BYTES, PHOTO_TYPES, PHOTO_ERROR, createImageUpload };
