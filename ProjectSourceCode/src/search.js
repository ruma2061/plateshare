// Escape SQL LIKE metacharacters before adding the surrounding wildcards.
function literalSearchPattern(value) {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

module.exports = { literalSearchPattern };
