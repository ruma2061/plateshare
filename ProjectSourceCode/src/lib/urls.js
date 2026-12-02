const DATA_JPEG_PATTERN = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

function isBlockedIpv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some(octet => octet > 255)) return true;
  const [a, b] = octets;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isBlockedIpv6(host) {
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!unwrapped.includes(':')) return false;
  const normalized = unwrapped.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('::ffff:')) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
  return false;
}

function isSafeExternalHttpsUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')
    || host.endsWith('.local') || host.endsWith('.internal')) {
    return null;
  }

  if (isBlockedIpv4(host) || isBlockedIpv6(host)) {
    return null;
  }

  return trimmed;
}

function safeAvatarUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (DATA_JPEG_PATTERN.test(trimmed)) return trimmed;
  return isSafeExternalHttpsUrl(trimmed);
}

module.exports = { isSafeExternalHttpsUrl, safeAvatarUrl };
