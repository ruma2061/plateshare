const { isSafeExternalHttpsUrl } = require('../lib/urls');

function parseProfileDetails(body) {
  const input = body || {};
  const displayName = typeof input.display_name === 'string' ? input.display_name.trim() : '';
  const bio = typeof input.bio === 'string' ? input.bio.trim() : '';
  const rawAvatarUrl = typeof input.avatar_url === 'string' ? input.avatar_url.trim() : '';

  if ([displayName, bio, rawAvatarUrl].some(value => value.includes('\0'))) {
    throw new Error('Profile fields cannot contain null characters.');
  }
  if (displayName.length < 2 || displayName.length > 60) {
    throw new Error('Display name must be 2-60 characters.');
  }
  if (bio.length > 280) {
    throw new Error('Bio must be 280 characters or less.');
  }
  if (rawAvatarUrl.length > 2000) {
    throw new Error('Photo URL is too long.');
  }

  let avatarUrl = null;
  if (rawAvatarUrl) {
    try {
      new URL(rawAvatarUrl);
    } catch {
      throw new Error('Enter a valid photo URL.');
    }
    avatarUrl = isSafeExternalHttpsUrl(rawAvatarUrl);
    if (!avatarUrl) {
      throw new Error('Photo URL must be a public HTTPS image URL.');
    }
  }
  return { displayName, bio: bio || null, avatarUrl };
}

module.exports = { parseProfileDetails };
