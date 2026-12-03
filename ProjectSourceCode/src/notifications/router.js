const express = require('express');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { asyncRoute } = require('../lib/http');
const { safeAvatarUrl } = require('../lib/urls');
const { buildVisibilityClause } = require('../recipes/visibility');

const LIMIT = 50;
const visibility = buildVisibilityClause({ viewerParam: '$1', recipeAlias: 'r', userAlias: 'ru' });

const messages = {
  follow: () => 'started following you',
  follow_request: () => 'asked to follow you',
  follow_accepted: () => 'accepted your follow request',
  comment: () => 'commented on',
  save: () => 'saved',
};

function timeAgo(date, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - new Date(date).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const units = [['year', 31536000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, size] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}

function present(row) {
  const recipeVisible = Boolean(row.recipe_id && row.recipe_title);
  let link = `/profile/${encodeURIComponent(row.actor_username)}`;
  if (row.kind === 'follow_request') link = '/follow/requests';
  else if (row.kind === 'comment' && recipeVisible) link = `/recipes/${row.recipe_id}#comments`;
  else if (row.kind === 'save' && recipeVisible) link = `/recipes/${row.recipe_id}`;
  return {
    id: row.notification_id,
    actorName: row.actor_display_name || row.actor_username,
    actorUsername: row.actor_username,
    actorInitial: row.actor_username.slice(0, 1).toUpperCase(),
    actorAvatarUrl: safeAvatarUrl(row.actor_avatar_url),
    message: messages[row.kind](),
    target: row.kind === 'comment' || row.kind === 'save'
      ? (recipeVisible ? row.recipe_title : 'your recipe')
      : null,
    link,
    isNew: !row.read_at,
    when: timeAgo(row.created_at),
    createdIso: new Date(row.created_at).toISOString(),
  };
}

function createNotificationRouter(db) {
  const router = express.Router();
  router.use('/notifications', auth);

  router.get('/notifications', asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    // A recipe title shows only if the reader can still see that recipe.
    const rows = await db.any(`SELECT n.notification_id, n.kind, n.recipe_id, n.created_at, n.read_at,
        a.username AS actor_username, a.display_name AS actor_display_name, a.avatar_url AS actor_avatar_url,
        CASE WHEN r.recipe_id IS NOT NULL AND ${visibility} THEN r.title END AS recipe_title
      FROM notifications n
      JOIN users a ON a.user_id = n.actor_id
      LEFT JOIN recipes r ON r.recipe_id = n.recipe_id
      LEFT JOIN users ru ON ru.user_id = r.user_id
      WHERE n.user_id = $1
      ORDER BY n.created_at DESC, n.notification_id DESC
      LIMIT ${LIMIT}`, [userId]);
    // Opening the page counts as reading them. "New" highlights stay for this visit.
    await db.none('UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [userId]);
    res.locals.unreadNotifications = 0;
    res.render('pages/notifications', {
      title: 'Notifications',
      notifications: rows.map(present),
    });
  }));

  router.post('/notifications/clear', verifyCsrf, asyncRoute(async (req, res) => {
    await db.none('DELETE FROM notifications WHERE user_id = $1', [req.session.user.user_id]);
    res.redirect(303, '/notifications');
  }));

  return router;
}

module.exports = { createNotificationRouter, timeAgo };
