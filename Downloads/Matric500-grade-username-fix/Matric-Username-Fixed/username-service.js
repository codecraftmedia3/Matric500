'use strict';

const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'support', 'help', 'matric500',
  'api', 'root', 'system', 'security', 'moderator', 'staff',
  'official', 'null', 'undefined',
]);

function usernameError(code, status, extra = {}) {
  return Object.assign(new Error(code), { code, status, ...extra });
}

function normalizeUsername(rawUsername, { allowReserved = false } = {}) {
  if (typeof rawUsername !== 'string') {
    throw usernameError('bad_username', 400);
  }
  const username = rawUsername.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw usernameError('bad_username', 400);
  }
  if (!allowReserved && RESERVED_USERNAMES.has(username)) {
    throw usernameError('reserved_username', 400);
  }
  return username;
}

/**
 * Changes the authenticated account's username inside an existing transaction.
 * The caller must pass the transaction client and derive userId from req.user.
 */
async function updateUsernameInTransaction(client, userId, rawUsername) {
  // Permit the existing handle to be submitted unchanged for legacy accounts
  // whose automatically generated handle happens to be reserved. New changes
  // to a reserved handle are still rejected after the no-op comparison.
  const username = normalizeUsername(rawUsername, { allowReserved: true });
  const { rows } = await client.query(
    `SELECT username
       FROM users
      WHERE user_id=$1
      FOR UPDATE`,
    [userId]
  );

  const current = rows[0];
  if (!current) throw usernameError('auth_required', 401);

  // Treat case-only or whitespace-only submissions as a no-op.
  if (String(current.username || '').toLowerCase() === username) {
    return {
      username: current.username,
      changed: false,
    };
  }

  if (RESERVED_USERNAMES.has(username)) {
    throw usernameError('reserved_username', 400);
  }

  try {
    const updated = await client.query(
      `UPDATE users
          SET username=$2,
              updated_at=now()
        WHERE user_id=$1
        RETURNING username`,
      [userId, username]
    );
    const row = updated.rows[0];
    if (!row) throw usernameError('auth_required', 401);
    return {
      username: row.username,
      changed: true,
    };
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'users_username_lower_idx') {
      throw usernameError('username_taken', 409);
    }
    throw err;
  }
}

module.exports = {
  USERNAME_PATTERN,
  RESERVED_USERNAMES,
  normalizeUsername,
  updateUsernameInTransaction,
};
