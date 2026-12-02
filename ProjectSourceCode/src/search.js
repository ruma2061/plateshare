const LIKE_ESCAPE = "ESCAPE '\\'";

function readSearchTerm(value) {
  return typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, 100) : '';
}

// Escape SQL LIKE metacharacters before adding the surrounding wildcards; pair with LIKE_ESCAPE.
function literalSearchPattern(value) {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

module.exports = { LIKE_ESCAPE, readSearchTerm, literalSearchPattern };
