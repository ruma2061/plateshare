const express = require('express');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { parsePositiveInt32, asyncRoute, renderError } = require('../lib/http');
const { safeAvatarUrl } = require('../lib/urls');
const { readSearchTerm, literalSearchPattern } = require('../search');
const { parseProfileDetails } = require('../onboarding/profile');
const { PHOTO_ERROR } = require('../photos');
const { loadProfileContent } = require('./content');
const { approvePendingFollowers } = require('./follows');
const { notify, withdraw } = require('../notifications/notify');
const { loadCookStats, badgesFor } = require('../recipes/streaks');
const { loadCookLevels } = require('../recipes/cook-level');
const { receiveProfilePhoto, encodeProfilePhoto, profilePhotoFields } = require('./photo');

const COOKS_PER_PAGE = 20;

function createCookDirectoryHandler(db) {
  async function renderCookDirectory(req, res) {
    res.locals.cooksActive = true;
    if (req.query.q !== undefined && typeof req.query.q !== 'string') {
      return renderError(req, res, {
        status: 400,
        title: 'Invalid search',
        message: 'Enter one search term.',
      });
    }

    const query = readSearchTerm(req.query.q);
    const handleOnly = query.startsWith('@') && query.length > 1;
    const search = handleOnly ? query.slice(1) : query;
    const pattern = literalSearchPattern(search);
    const requestedPage = typeof req.query.page === 'string' && /^[1-9]\d{0,6}$/.test(req.query.page)
      ? Number(req.query.page) : 1;
    const link = pageNumber => `/discover/cooks?${new URLSearchParams({ q: query, page: String(pageNumber) })}`;

    try {
      const whereClause = `user_id <> $1
        AND (username ILIKE $2 ESCAPE '\\' OR (NOT $3 AND display_name ILIKE $2 ESCAPE '\\'))`;
      const { total: totalCount } = await db.one(
        `SELECT COUNT(*)::int AS total FROM users WHERE ${whereClause}`,
        [req.session.user.user_id, pattern, handleOnly]
      );
      const pageCount = Math.max(1, Math.ceil(totalCount / COOKS_PER_PAGE));
      const page = Math.min(requestedPage, pageCount);
      const rawProfiles = totalCount > 0 ? await db.any(
        `SELECT u.username, u.display_name, u.is_private, u.avatar_url,
                EXISTS (
                  SELECT 1 FROM follows f
                  WHERE f.follower_id = $1 AND f.following_id = u.user_id
                ) AS is_following
         FROM users u
         WHERE ${whereClause}
         ORDER BY (LOWER(u.username) = LOWER($4)) DESC,
                  CASE WHEN $4 = '' THEN u.user_id END DESC,
                  u.username
         LIMIT $5 OFFSET $6`,
        [req.session.user.user_id, pattern, handleOnly, search,
          COOKS_PER_PAGE, (page - 1) * COOKS_PER_PAGE]
      ) : [];
      const profiles = rawProfiles.map(profile => ({
        username: profile.username,
        display_name: profile.display_name,
        is_private: profile.is_private,
        is_following: Boolean(profile.is_following),
        avatar_url: (!profile.is_private || profile.is_following) ? safeAvatarUrl(profile.avatar_url) : null,
      }));

      return res.render('pages/find-cooks', {
        title: 'Find Cooks',
        profiles,
        query,
        page,
        pageCount,
        totalCount,
        firstUrl: page > 1 ? link(1) : null,
        previousUrl: page > 1 ? link(page - 1) : null,
        nextUrl: page < pageCount ? link(page + 1) : null,
      });
    } catch (error) {
      console.error('Error searching users:', error.code || error.message);
      return res.status(500).render('pages/find-cooks', {
        title: 'Find Cooks',
        profiles: [],
        query,
        message: 'Unable to search users.',
        error: true,
      });
    }
  }

  return (req, res, next) => auth(req, res, () => renderCookDirectory(req, res).catch(error => {
    if (typeof next === 'function') return next(error);
    console.error('Error searching users:', error.code || error.message);
    return res.status(500).render('pages/find-cooks', {
      title: 'Find Cooks',
      profiles: [],
      query: '',
      message: 'Unable to search users.',
      error: true,
    });
  }));
}

function requireTargetUser(req, res, next) {
  const targetUserId = parsePositiveInt32(req.params.userId);
  if (!targetUserId) {
    return renderError(req, res, {
      status: 400,
      title: 'Invalid User',
      message: 'Invalid user ID.',
    });
  }
  if (targetUserId === Number(req.session.user.user_id)) {
    return renderError(req, res, {
      status: 400,
      title: 'Invalid Action',
      message: 'Cannot target your own account.',
    });
  }
  req.targetUserId = targetUserId;
  return next();
}

async function respondToFollowRequest(db, req, res, { accept }) {
  const recipientId = Number(req.session.user.user_id);
  const requesterId = req.targetUserId;

  const handled = await db.tx(async (t) => {
    await t.one(
      'SELECT user_id FROM users WHERE user_id = $1 FOR NO KEY UPDATE',
      [recipientId]
    );

    const deletedRequest = await t.oneOrNone(
      `DELETE FROM follow_requests
       WHERE requester_id = $1 AND recipient_id = $2
       RETURNING requester_id`,
      [requesterId, recipientId]
    );
    if (!deletedRequest) return false;

    if (accept) {
      await t.none(
        `INSERT INTO follows (follower_id, following_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [requesterId, recipientId]
      );
    }
    return true;
  });

  if (!handled) {
    return renderError(req, res, {
      status: 404,
      title: 'Request not found',
      message: 'Follow request not found.',
    });
  }

  await withdraw(db, { userId: recipientId, actorId: requesterId, kind: 'follow_request' });
  if (accept) await notify(db, { userId: requesterId, actorId: recipientId, kind: 'follow_accepted' });
  return res.redirect(303, '/follow/requests');
}

function createProfileRouter(db) {
  const router = express.Router();
  const cookDirectory = createCookDirectoryHandler(db);

  router.use(['/settings/profile', '/profile', '/follow'], (req, res, next) => {
    res.locals.profileActive = true;
    next();
  });

  router.get('/discover/cooks', cookDirectory);

  router.get('/profile', auth, asyncRoute(async (req, res) => {
    const user = await db.one(
      'SELECT onboarding_completed FROM users WHERE user_id = $1',
      [req.session.user.user_id]
    );
    if (!user.onboarding_completed) return res.redirect('/onboarding');
    return res.redirect(`/profile/${encodeURIComponent(req.session.user.username)}`);
  }));

  router.get('/settings/profile', auth, asyncRoute(async (req, res) => {
    const profileUser = await db.one(
      `SELECT username, display_name, bio, avatar_url, is_private
       FROM users
       WHERE user_id = $1`,
      [req.session.user.user_id]
    );
    const photoFields = profilePhotoFields(profileUser);

    return res.render('pages/edit-profile', {
      title: 'Edit Profile',
      profileUser: {
        ...profileUser,
        avatar_url: safeAvatarUrl(profileUser.avatar_url),
      },
      ...photoFields,
      updated: req.query.updated === '1',
    });
  }));

  router.post('/profile/details', auth, receiveProfilePhoto, verifyCsrf, asyncRoute(async (req, res) => {
    const current = await db.one(
      'SELECT username, display_name, bio, avatar_url, is_private FROM users WHERE user_id = $1',
      [req.session.user.user_id]
    );
    const removePhoto = req.body?.remove_photo === '1';
    const uploadAttempted = Boolean(
      req.file || req.avatar_photoAttempted || req.photoUploadError === PHOTO_ERROR
    );
    let profile;

    try {
      if (req.photoUploadError) throw new Error(req.photoUploadError);
      if (req.file && removePhoto) {
        throw new Error('Choose either a new photo to upload or Remove photo when saved, not both.');
      }
      profile = parseProfileDetails({
        ...req.body,
        avatar_url: req.file || removePhoto ? '' : req.body?.avatar_url,
      });
      if (req.file) {
        profile.avatarUrl = await encodeProfilePhoto(req.file);
      } else if (removePhoto) {
        profile.avatarUrl = null;
      } else if (!profile.avatarUrl && safeAvatarUrl(current.avatar_url)?.startsWith('data:image/jpeg;base64,')) {
        profile.avatarUrl = current.avatar_url;
      }
    } catch (error) {
      const photoFields = profilePhotoFields(current);
      const message = uploadAttempted
        ? `${error.message} If you selected a photo, choose it again before saving.`
        : error.message;
      return res.status(400).render('pages/edit-profile', {
        title: 'Edit Profile',
        profileUser: {
          ...current,
          avatar_url: safeAvatarUrl(current.avatar_url),
          display_name: typeof req.body?.display_name === 'string' ? req.body.display_name : current.display_name,
          bio: typeof req.body?.bio === 'string' ? req.body.bio : current.bio,
        },
        avatarInputUrl: typeof req.body?.avatar_url === 'string' ? req.body.avatar_url : photoFields.avatarInputUrl,
        hasProfilePhoto: photoFields.hasProfilePhoto,
        removePhoto,
        profileError: message,
      });
    }

    await db.none(
      `UPDATE users SET display_name = $1, bio = $2, avatar_url = $3
       WHERE user_id = $4`,
      [profile.displayName, profile.bio, profile.avatarUrl, req.session.user.user_id]
    );
    return res.redirect(303, '/settings/profile?updated=1');
  }));

  router.post('/profile/privacy', auth, verifyCsrf, asyncRoute(async (req, res) => {
    const isPrivate = req.body?.is_private;
    if (isPrivate !== 'true' && isPrivate !== 'false') {
      return renderError(req, res, {
        status: 400,
        title: 'Invalid privacy setting',
        message: 'Choose public or private.',
      });
    }

    const userId = req.session.user.user_id;
    const makePrivate = isPrivate === 'true';

    await db.tx(async (t) => {
      await t.one(
        'SELECT user_id FROM users WHERE user_id = $1 FOR NO KEY UPDATE',
        [userId]
      );
      await t.none(
        `UPDATE users
         SET is_private = $1
         WHERE user_id = $2`,
        [makePrivate, userId]
      );
      if (!makePrivate) await approvePendingFollowers(t, userId);
    });

    return res.redirect(303, '/profile');
  }));

  router.get('/profile/:username', auth, asyncRoute(async (req, res) => {
    const username = req.params.username;
    const currentUserId = req.session.user.user_id;

    const row = await db.oneOrNone(
      `SELECT
         u.user_id,
         u.username,
         u.display_name,
         u.bio,
         u.avatar_url,
         u.is_private,
         TO_CHAR(u.created_at, 'Mon YYYY') AS member_since,
         (SELECT COUNT(*)::int FROM follows WHERE following_id = u.user_id) AS followers_count,
         (SELECT COUNT(*)::int FROM follows WHERE follower_id = u.user_id) AS following_count,
         (u.user_id = $2) AS is_own_profile,
         EXISTS (
           SELECT 1 FROM follows
           WHERE follower_id = $2 AND following_id = u.user_id
         ) AS is_following,
         EXISTS (
           SELECT 1 FROM follow_requests
           WHERE requester_id = $2 AND recipient_id = u.user_id
         ) AS request_pending,
         CASE WHEN u.user_id = $2 THEN (
           SELECT COUNT(*)::int FROM follow_requests WHERE recipient_id = $2
         ) ELSE 0 END AS pending_request_count
       FROM users u
       WHERE u.username = $1`,
      [username, currentUserId]
    );

    if (!row) {
      return renderError(req, res, {
        status: 404,
        title: 'Profile not found',
        message: 'User not found.',
      });
    }

    const isOwnProfile = Boolean(row.is_own_profile);
    const isFollowing = !isOwnProfile && Boolean(row.is_following);
    const requestPending = !isOwnProfile && Boolean(row.request_pending);
    const canViewContent = isOwnProfile || !row.is_private || isFollowing;
    const followRequestBadge = isOwnProfile && row.pending_request_count > 0
      ? (row.pending_request_count > 99 ? '99+' : String(row.pending_request_count))
      : null;

    // Redact private identity metadata and counts from unauthorized viewers.
    const profileUser = canViewContent ? {
      user_id: row.user_id,
      username: row.username,
      display_name: row.display_name,
      bio: row.bio,
      avatar_url: safeAvatarUrl(row.avatar_url),
      is_private: row.is_private,
      member_since: row.member_since,
    } : {
      user_id: row.user_id,
      username: row.username,
      is_private: row.is_private,
    };

    const content = canViewContent ? await loadProfileContent(db, {
      profileUser,
      viewerId: currentUserId,
      query: req.query,
    }) : {};
    // Cooking streak and badges. Locked badges only show on your own profile.
    const cookStats = canViewContent ? await loadCookStats(db, row.user_id) : null;
    const badges = cookStats ? badgesFor(cookStats).filter(badge => badge.earned || isOwnProfile) : [];
    // Recipes made by skill level. Private accounts only show this to themselves and approved followers.
    const cookLevels = canViewContent ? await loadCookLevels(db, row.user_id, currentUserId) : null;

    return res.render('pages/profile', {
      ...content,
      title: `${profileUser.username}'s Profile`,
      profileInitial: profileUser.username.slice(0, 1).toUpperCase(),
      profileUser,
      isOwnProfile,
      isFollowing,
      requestPending,
      canViewContent,
      followersCount: canViewContent ? row.followers_count : null,
      followingCount: canViewContent ? row.following_count : null,
      followRequestBadge,
      cookStats,
      cookLevels,
      badges,
      earnedBadgeCount: badges.filter(badge => badge.earned).length,
    });
  }));

  const renderFollowList = (kind) => asyncRoute(async (req, res) => {
    const viewerId = req.session.user.user_id;
    const profileUser = await db.oneOrNone(
      `SELECT u.user_id, u.username, u.is_private,
         (u.user_id = $2 OR NOT u.is_private OR EXISTS (
           SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.following_id = u.user_id
         )) AS can_view
       FROM users u
       WHERE u.username = $1`,
      [req.params.username, viewerId]
    );

    if (!profileUser) {
      return renderError(req, res, {
        status: 404,
        title: 'Profile not found',
        message: 'User not found.',
      });
    }

    if (!profileUser.can_view) {
      return renderError(req, res, {
        status: 403,
        title: 'Private Account',
        message: 'This account is private.',
      });
    }

    const isFollowers = kind === 'followers';
    const rawUsers = await db.any(
      isFollowers
        ? `SELECT u.user_id, u.username, u.display_name, u.avatar_url, u.is_private,
                  (u.user_id = $2 OR NOT u.is_private OR EXISTS (
                    SELECT 1 FROM follows vf WHERE vf.follower_id = $2 AND vf.following_id = u.user_id
                  )) AS can_view_meta
           FROM follows f
           JOIN users u ON f.follower_id = u.user_id
           WHERE f.following_id = $1
           ORDER BY u.username`
        : `SELECT u.user_id, u.username, u.display_name, u.avatar_url, u.is_private,
                  (u.user_id = $2 OR NOT u.is_private OR EXISTS (
                    SELECT 1 FROM follows vf WHERE vf.follower_id = $2 AND vf.following_id = u.user_id
                  )) AS can_view_meta
           FROM follows f
           JOIN users u ON f.following_id = u.user_id
           WHERE f.follower_id = $1
           ORDER BY u.username`,
      [profileUser.user_id, viewerId]
    );
    const users = rawUsers.map(u => ({
      user_id: u.user_id,
      username: u.username,
      display_name: u.can_view_meta ? u.display_name : null,
      avatar_url: u.can_view_meta ? safeAvatarUrl(u.avatar_url) : null,
    }));

    return res.render('pages/follow-list', {
      profileUser: {
        user_id: profileUser.user_id,
        username: profileUser.username,
        is_private: profileUser.is_private,
      },
      users,
      title: isFollowers ? `${profileUser.username}'s Followers` : `${profileUser.username} is Following`,
      listTitle: isFollowers ? 'Followers' : 'Following',
      emptyMessage: isFollowers ? 'No followers yet.' : 'Not following anyone yet.',
      canRemoveFollowers: isFollowers && Number(viewerId) === Number(profileUser.user_id),
    });
  });

  router.get('/profile/:username/followers', auth, renderFollowList('followers'));
  router.get('/profile/:username/following', auth, renderFollowList('following'));

  router.get('/follow/requests', auth, asyncRoute(async (req, res) => {
    const rawRequests = await db.any(
      `SELECT u.user_id, u.username, u.display_name, u.avatar_url, u.is_private,
              (NOT u.is_private OR EXISTS (
                SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.following_id = u.user_id
              )) AS can_view_meta
       FROM follow_requests fr
       JOIN users u ON u.user_id = fr.requester_id
       WHERE fr.recipient_id = $1
       ORDER BY fr.created_at DESC`,
      [req.session.user.user_id]
    );
    const requests = rawRequests.map(r => ({
      user_id: r.user_id,
      username: r.username,
      display_name: r.can_view_meta ? r.display_name : null,
      avatar_url: r.can_view_meta ? safeAvatarUrl(r.avatar_url) : null,
    }));

    return res.render('pages/follow-requests', {
      title: 'Follow Requests',
      requests,
    });
  }));

  router.post('/follow/:userId', auth, verifyCsrf, requireTargetUser, asyncRoute(async (req, res) => {
    const followerId = Number(req.session.user.user_id);
    const followingId = req.targetUserId;
    let outcome = null;

    const result = await db.tx(async (t) => {
      const targetUser = await t.oneOrNone(
        `SELECT user_id, username, is_private
         FROM users
         WHERE user_id = $1
         FOR NO KEY UPDATE`,
        [followingId]
      );
      if (!targetUser) return null;

      const existingFollow = await t.oneOrNone(
        `SELECT 1 FROM follows
         WHERE follower_id = $1 AND following_id = $2`,
        [followerId, followingId]
      );

      if (existingFollow) {
        await t.none(
          `DELETE FROM follow_requests
           WHERE requester_id = $1 AND recipient_id = $2`,
          [followerId, followingId]
        );
        return targetUser;
      }

      if (targetUser.is_private) {
        await t.none(
          `INSERT INTO follow_requests (requester_id, recipient_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [followerId, followingId]
        );
        outcome = 'follow_request';
      } else {
        // Clear any stale pending request if the account is currently public.
        await t.none(
          `DELETE FROM follow_requests
           WHERE requester_id = $1 AND recipient_id = $2`,
          [followerId, followingId]
        );
        await t.none(
          `INSERT INTO follows (follower_id, following_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [followerId, followingId]
        );
        outcome = 'follow';
      }

      return targetUser;
    });

    if (result && outcome) await notify(db, { userId: followingId, actorId: followerId, kind: outcome });

    if (!result) {
      return renderError(req, res, {
        status: 404,
        title: 'User not found',
        message: 'User not found.',
      });
    }

    return res.redirect(
      303,
      req.body?.returnTo === '/onboarding/friends'
        ? '/onboarding/friends'
        : `/profile/${encodeURIComponent(result.username)}`
    );
  }));

  router.post('/follow/accept/:userId', auth, verifyCsrf, requireTargetUser,
    asyncRoute((req, res) => respondToFollowRequest(db, req, res, { accept: true })));

  router.post('/follow/decline/:userId', auth, verifyCsrf, requireTargetUser,
    asyncRoute((req, res) => respondToFollowRequest(db, req, res, { accept: false })));

  router.post('/follow/cancel/:userId', auth, verifyCsrf, requireTargetUser, asyncRoute(async (req, res) => {
    const requesterId = Number(req.session.user.user_id);
    const recipientId = req.targetUserId;

    const result = await db.tx(async (t) => {
      const targetUser = await t.oneOrNone(
        'SELECT username FROM users WHERE user_id = $1 FOR NO KEY UPDATE',
        [recipientId]
      );
      if (!targetUser) return { status: 'missing_user' };

      const deletedRequest = await t.oneOrNone(
        `DELETE FROM follow_requests
         WHERE requester_id = $1 AND recipient_id = $2
         RETURNING recipient_id`,
        [requesterId, recipientId]
      );
      if (!deletedRequest) return { status: 'missing_request' };

      return { status: 'cancelled', targetUser };
    });
    if (result.status === 'cancelled') {
      await withdraw(db, { userId: recipientId, actorId: requesterId, kind: 'follow_request' });
    }

    if (result.status === 'missing_user') {
      return renderError(req, res, {
        status: 404,
        title: 'User not found',
        message: 'User not found.',
      });
    }
    if (result.status === 'missing_request') {
      return renderError(req, res, {
        status: 404,
        title: 'Request not found',
        message: 'Follow request not found.',
      });
    }

    return res.redirect(303, `/profile/${encodeURIComponent(result.targetUser.username)}`);
  }));

  router.post('/unfollow/:userId', auth, verifyCsrf, requireTargetUser, asyncRoute(async (req, res) => {
    const followerId = Number(req.session.user.user_id);
    const followingId = req.targetUserId;

    const targetUser = await db.tx(async (t) => {
      const user = await t.oneOrNone(
        'SELECT username FROM users WHERE user_id = $1 FOR NO KEY UPDATE',
        [followingId]
      );
      if (!user) return null;

      await t.none(
        `DELETE FROM follows
         WHERE follower_id = $1 AND following_id = $2`,
        [followerId, followingId]
      );
      return user;
    });

    if (!targetUser) {
      return renderError(req, res, {
        status: 404,
        title: 'User not found',
        message: 'User not found.',
      });
    }

    return res.redirect(303, `/profile/${encodeURIComponent(targetUser.username)}`);
  }));

  router.post('/followers/remove/:userId', auth, verifyCsrf, requireTargetUser, asyncRoute(async (req, res) => {
    const currentUserId = Number(req.session.user.user_id);
    const followerId = req.targetUserId;

    const exists = await db.tx(async (t) => {
      const targetUser = await t.oneOrNone(
        'SELECT user_id FROM users WHERE user_id = $1',
        [followerId]
      );
      if (!targetUser) return false;

      await t.none(
        `DELETE FROM follows
         WHERE follower_id = $1
           AND following_id = $2`,
        [followerId, currentUserId]
      );
      return true;
    });

    if (!exists) {
      return renderError(req, res, {
        status: 404,
        title: 'User not found',
        message: 'User not found.',
      });
    }

    return res.redirect(
      303,
      `/profile/${encodeURIComponent(req.session.user.username)}/followers`
    );
  }));

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error('Profile request failed:', error.code || error.message);
    return renderError(req, res, {
      status: 500,
      title: 'Profile Error',
      message: 'Unable to load or update profile right now. Please try again.',
    });
  });

  return router;
}

module.exports = { createProfileRouter, createCookDirectoryHandler };
