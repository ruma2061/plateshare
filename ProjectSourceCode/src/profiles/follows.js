// The caller has locked the recipient row by updating its privacy in this transaction.
async function approvePendingFollowers(tx, recipientId) {
  await tx.none(`WITH pending AS (
      DELETE FROM follow_requests WHERE recipient_id = $1 RETURNING requester_id, recipient_id
    )
    INSERT INTO follows (follower_id, following_id)
    SELECT requester_id, recipient_id FROM pending
    ON CONFLICT DO NOTHING`, [recipientId]);
}

module.exports = { approvePendingFollowers };
