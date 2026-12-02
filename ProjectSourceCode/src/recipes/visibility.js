const PARAM_PATTERN = /^\$[1-9]\d*$/;
const ALIAS_PATTERN = /^[a-z_][a-z0-9_]*$/i;

function buildVisibilityClause({ viewerParam = '$1', recipeAlias = 'r', userAlias = 'u' } = {}) {
  if (!PARAM_PATTERN.test(viewerParam)) {
    throw new Error(`Invalid SQL parameter placeholder: ${viewerParam}`);
  }
  if (!ALIAS_PATTERN.test(recipeAlias) || !ALIAS_PATTERN.test(userAlias)) {
    throw new Error('Invalid SQL table alias in visibility clause.');
  }
  return `(${recipeAlias}.user_id IS NULL OR ${recipeAlias}.user_id = ${viewerParam} OR NOT ${userAlias}.is_private
  OR EXISTS (SELECT 1 FROM follows access_follow
    WHERE access_follow.follower_id = ${viewerParam} AND access_follow.following_id = ${recipeAlias}.user_id))`;
}

// Requires recipe alias r, author alias u, and viewer ID as parameter $1.
// Pending follow requests deliberately do not confer access.
const recipeVisibility = buildVisibilityClause();

module.exports = { buildVisibilityClause, recipeVisibility };
