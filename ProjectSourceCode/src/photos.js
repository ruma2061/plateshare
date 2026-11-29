const sharp = require('sharp');

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PHOTO_ERROR = 'Choose a valid JPG, PNG, or WebP photo up to 5 MB.';

async function encodeRasterPhoto(file, { width, height, fit }) {
  try {
    const image = sharp(file.buffer, { limitInputPixels: 40_000_000, failOn: 'warning' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error(PHOTO_ERROR);
    // Re-encoding removes metadata and keeps the stored file in a single raster format.
    return await image.rotate().resize(width, height, { fit, withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new Error(PHOTO_ERROR);
  }
}

module.exports = { encodeRasterPhoto, MAX_PHOTO_BYTES, PHOTO_TYPES, PHOTO_ERROR };
