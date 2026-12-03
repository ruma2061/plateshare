// Create a notification for someone. Never notifies you about your own actions, and keeps one
// notification per person + action + recipe, so saving and unsaving repeatedly doesn't spam.
// A failed notification is logged and never breaks the action that caused it.
async function notify(db, { userId, actorId, kind, recipeId = null }) {
  if (!userId || !actorId || Number(userId) === Number(actorId)) return;
  try {
    await db.tx(async t => {
      await t.none(`DELETE FROM notifications
        WHERE user_id = $1 AND actor_id = $2 AND kind = $3
          AND recipe_id IS NOT DISTINCT FROM $4`,
      [userId, actorId, kind, recipeId]);
      await t.none(`INSERT INTO notifications (user_id, actor_id, kind, recipe_id)
        VALUES ($1, $2, $3, $4)`, [userId, actorId, kind, recipeId]);
    });
  } catch (error) {
    console.error('Unable to create notification:', error.code || error.message);
  }
}

// Remove a notification that no longer makes sense, such as a cancelled follow request.
async function withdraw(db, { userId, actorId, kind }) {
  try {
    await db.none('DELETE FROM notifications WHERE user_id = $1 AND actor_id = $2 AND kind = $3',
      [userId, actorId, kind]);
  } catch (error) {
    console.error('Unable to remove notification:', error.code || error.message);
  }
}

async function unreadCount(db, userId) {
  try {
    const row = await db.oneOrNone(
      'SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]);
    return row?.count || 0;
  } catch {
    return 0;
  }
}

module.exports = { notify, withdraw, unreadCount };
