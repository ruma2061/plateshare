const { buildVisibilityClause } = require('./visibility');

const selectRecipeColumns = `r.*, u.username AS author, u.display_name AS cook_name,
  my_rating.rating AS user_rating, my_rating.score AS user_score, my_rating.sentiment AS user_sentiment,
  (saved.recipe_id IS NOT NULL) AS is_saved`;

function recipeSelectSql({
  viewerParam = '$1',
  extraColumns = '',
  extraJoins = '',
} = {}) {
  const columns = extraColumns ? `${selectRecipeColumns}, ${extraColumns}` : selectRecipeColumns;
  const joins = extraJoins ? `\n  ${extraJoins}` : '';
  return `SELECT ${columns}
  FROM recipes r
  LEFT JOIN users u ON u.user_id = r.user_id
  LEFT JOIN ratings my_rating ON my_rating.recipe_id = r.recipe_id AND my_rating.user_id = ${viewerParam}
  LEFT JOIN saved_recipes saved ON saved.recipe_id = r.recipe_id AND saved.user_id = ${viewerParam}${joins}`;
}

const selectRecipe = recipeSelectSql();

function parsePageNumber(rawPage, maxDigits = 7) {
  const pattern = new RegExp(`^\\d{1,${maxDigits}}$`);
  return typeof rawPage === 'string' && pattern.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
}

async function paginateRecipeQuery(db, {
  rawPage,
  pageSize = 12,
  countSql,
  rowsSql,
  params = [],
  countParams = params,
  rowsParams = params,
}) {
  const requestedPage = parsePageNumber(rawPage);
  const { total } = await db.one(countSql, countParams);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const offset = (page - 1) * pageSize;
  const rows = total === 0 ? [] : await db.any(rowsSql, [...rowsParams, pageSize, offset]);
  return { total, page, pageCount, rows };
}

function buildLibraryStatsQuery({ viewerParam = '$1' } = {}) {
  const visibility = buildVisibilityClause({ viewerParam });
  return `SELECT
    (SELECT COUNT(*)::int
     FROM saved_recipes s
     JOIN recipes r ON r.recipe_id = s.recipe_id
     LEFT JOIN users u ON u.user_id = r.user_id
     WHERE s.user_id = ${viewerParam} AND ${visibility}) AS saved,
    COUNT(ra.rating_id)::int AS rated,
    COUNT(DISTINCT NULLIF(BTRIM(r.cuisine), ''))::int AS cuisines
    FROM ratings ra
    JOIN recipes r ON r.recipe_id = ra.recipe_id
    LEFT JOIN users u ON u.user_id = r.user_id
    WHERE ra.user_id = ${viewerParam} AND ${visibility}`;
}

module.exports = {
  selectRecipeColumns,
  recipeSelectSql,
  selectRecipe,
  parsePageNumber,
  paginateRecipeQuery,
  buildLibraryStatsQuery,
};
