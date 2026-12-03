const { parsePositiveInt32, renderError } = require('../lib/http');
const { paginateRecipeQuery } = require('./query');
const { notify } = require('../notifications/notify');

const COMMENT_PAGE_SIZE = 50;
const MAX_COMMENT_LENGTH = 2000;

function parseComment(value) {
  if (typeof value !== 'string') return null;
  const body = value.trim();
  // PostgreSQL text cannot contain NUL. Count Unicode code points like char_length.
  if (!body || body.includes('\0') || [...body].length > MAX_COMMENT_LENGTH) return null;
  return body;
}

async function loadComments(db, recipeId, query = {}, { viewerId = null, recipeOwnerId = null } = {}) {
  const { total, page, pageCount, rows } = await paginateRecipeQuery(db, {
    rawPage: query.commentsPage,
    pageSize: COMMENT_PAGE_SIZE,
    countSql: 'SELECT COUNT(*)::int AS total FROM recipe_comments WHERE recipe_id = $1',
    rowsSql: `SELECT c.comment_id, c.user_id, c.body, c.created_at, u.username
      FROM recipe_comments c JOIN users u ON u.user_id = c.user_id
      WHERE c.recipe_id = $1 ORDER BY c.created_at DESC, c.comment_id DESC
      LIMIT $2 OFFSET $3`,
    params: [recipeId],
  });
  const link = number => `/recipes/${recipeId}?commentsPage=${number}#comments`;
  return {
    comments: rows.map(row => ({
      ...row,
      authorUrl: `/profile/${encodeURIComponent(row.username)}`,
      createdIso: new Date(row.created_at).toISOString(),
      createdLabel: new Date(row.created_at).toUTCString(),
      canDelete: Boolean(viewerId && (row.user_id === viewerId || recipeOwnerId === viewerId)),
    })),
    commentCount: total,
    commentsPage: page,
    commentsPageCount: pageCount,
    newerCommentsUrl: page > 1 ? link(page - 1) : null,
    olderCommentsUrl: page < pageCount ? link(page + 1) : null,
  };
}

function registerCommentRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderDetail }) {
  // The parent recipe router requires login. loadRecipe enforces the same privacy
  // rules for comments as for the recipe itself, including approved follows.
  router.post('/recipes/:recipeId/comments', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const rawBody = req.body?.body;
    const body = parseComment(rawBody);
    if (body === null) {
      res.status(400);
      return renderDetail(req, res, {
        commentError: 'Enter a comment between 1 and 2,000 characters, without null characters.',
        commentBody: typeof rawBody === 'string' ? rawBody.slice(0, 8000).replace(/\0/g, '') : '',
      });
    }
    await db.none('INSERT INTO recipe_comments (recipe_id, user_id, body) VALUES ($1, $2, $3)',
      [req.recipeId, req.session.user.user_id, body]);
    await notify(db, { userId: req.recipe.user_id, actorId: req.session.user.user_id, kind: 'comment', recipeId: req.recipeId });
    return res.redirect(303, `/recipes/${req.recipeId}#comments`);
  }));

  router.post('/recipes/:recipeId/comments/:commentId/delete', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const commentId = parsePositiveInt32(req.params.commentId);
    if (!commentId) {
      return renderError(req, res, { status: 404, title: 'Comment not found', message: 'Comment not found.' });
    }
    const viewerId = req.session.user.user_id;
    const isRecipeOwner = req.recipe.user_id === viewerId;
    const existing = await db.oneOrNone(
      'SELECT comment_id, user_id FROM recipe_comments WHERE comment_id = $1 AND recipe_id = $2',
      [commentId, req.recipeId]
    );
    if (!existing) {
      return renderError(req, res, { status: 404, title: 'Comment not found', message: 'Comment not found.' });
    }
    if (existing.user_id !== viewerId && !isRecipeOwner) {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Only the comment author or recipe author can delete this comment.',
      });
    }
    await db.none('DELETE FROM recipe_comments WHERE comment_id = $1 AND recipe_id = $2', [commentId, req.recipeId]);
    return res.redirect(303, `/recipes/${req.recipeId}#comments`);
  }));
}

module.exports = { parseComment, loadComments, registerCommentRoutes };
