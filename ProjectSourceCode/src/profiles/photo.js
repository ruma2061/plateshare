const multer = require('multer');
const { encodeRasterPhoto, MAX_PHOTO_BYTES, PHOTO_TYPES, PHOTO_ERROR } = require('../photos');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 5, parts: 8, fieldSize: 4096 },
  fileFilter(req, file, callback) {
    callback(PHOTO_TYPES.has(file.mimetype) ? null : new Error(PHOTO_ERROR), true);
  },
}).single('avatar_photo');

function receiveProfilePhoto(req, res, next) {
  upload(req, res, error => {
    if (error) req.photoUploadError = PHOTO_ERROR;
    next();
  });
}

async function encodeProfilePhoto(file) {
  const photo = await encodeRasterPhoto(file, { width: 512, height: 512, fit: 'cover' });
  return `data:image/jpeg;base64,${photo.toString('base64')}`;
}

function profilePhotoFields(profileUser) {
  return { avatarInputUrl: /^https:/i.test(profileUser.avatar_url ?? '') ? profileUser.avatar_url : '' };
}

module.exports = { receiveProfilePhoto, encodeProfilePhoto, profilePhotoFields };
