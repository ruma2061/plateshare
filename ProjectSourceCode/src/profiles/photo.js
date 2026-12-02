const { encodeRasterPhoto, createImageUpload } = require('../photos');
const { isSafeExternalHttpsUrl, safeAvatarUrl } = require('../lib/urls');

const receiveProfilePhoto = createImageUpload({
  fieldName: 'avatar_photo',
  maxFields: 20,
  maxFieldSize: 4096,
  errorProp: 'photoUploadError',
});

async function encodeProfilePhoto(file) {
  const photo = await encodeRasterPhoto(file, { width: 512, height: 512, fit: 'cover' });
  return `data:image/jpeg;base64,${photo.toString('base64')}`;
}

function profilePhotoFields(profileUser) {
  const safeUrl = safeAvatarUrl(profileUser?.avatar_url);
  return {
    avatarInputUrl: isSafeExternalHttpsUrl(safeUrl) ? safeUrl : '',
    hasProfilePhoto: Boolean(safeUrl),
  };
}

module.exports = { receiveProfilePhoto, encodeProfilePhoto, profilePhotoFields };
