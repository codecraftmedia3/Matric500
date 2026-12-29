'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUsername, updateUsernameInTransaction } = require('./username-service');

test('normalizes a valid username', () => {
  assert.equal(normalizeUsername('  New_Handle7  '), 'new_handle7');
});

test('rejects invalid and reserved usernames', () => {
  for (const value of ['ab', 'this_username_is_definitely_too_long_for_the_limit', 'two words', 'bad-name', 'name.']) {
    assert.throws(() => normalizeUsername(value), { code: 'bad_username', status: 400 });
  }
  assert.throws(() => normalizeUsername(' ADMIN '), { code: 'reserved_username', status: 400 });
  assert.equal(normalizeUsername('ADMIN', { allowReserved: true }), 'admin');
  assert.throws(() => normalizeUsername(null), { code: 'bad_username', status: 400 });
});

test('same username is a no-op even when legacy cooldown metadata exists', async () => {
  let writeCount = 0;
  const client = {
    async query(sql) {
      if (/^SELECT username/i.test(sql.trim())) {
        return { rows: [{
          username: 'same_name',
          username_change_count: 2,
          username_changed_at: new Date('2026-12-20T00:00:00.000Z'),
          next_username_change_at: new Date('2027-01-19T00:00:00.000Z'),
          username_change_locked: true,
        }] };
      }
      writeCount += 1;
      return { rows: [] };
    },
  };
  const result = await updateUsernameInTransaction(client, 'user-1', ' SAME_NAME ');
  assert.equal(result.username, 'same_name');
  assert.equal(result.changed, false);
  assert.equal(writeCount, 0);
});

test('allows a username change even when legacy metadata says the account is in cooldown', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/^SELECT username/i.test(sql.trim())) {
        assert.match(sql, /FOR UPDATE/);
        assert.doesNotMatch(sql, /30 days|username_change_locked/i);
        return { rows: [{
          username: 'old_name', username_change_count: 1,
          username_changed_at: new Date('2026-12-20T00:00:00.000Z'),
          username_change_locked: true,
        }] };
      }
      return { rows: [{ username: 'new_name' }] };
    },
  };
  const result = await updateUsernameInTransaction(client, 'user-1', 'new_name');
  assert.deepEqual(result, { username: 'new_name', changed: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].params, ['user-1', 'new_name']);
  assert.match(calls[1].sql, /SET username=\$2,\s*updated_at=now\(\)/);
  assert.doesNotMatch(calls[1].sql, /username_change_count|username_changed_at|30 days/i);
});

test('updates the username without writing cooldown metadata', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/^SELECT username/i.test(sql.trim())) {
        return { rows: [{ username: 'old_name', username_change_count: 0, username_change_locked: false }] };
      }
      return { rows: [{ username: 'new_name' }] };
    },
  };
  const result = await updateUsernameInTransaction(client, 'user-1', ' New_Name ');
  assert.equal(result.username, 'new_name');
  assert.equal(result.changed, true);
  assert.deepEqual(calls[1].params, ['user-1', 'new_name']);
  assert.doesNotMatch(calls[1].sql, /username_change_count|username_changed_at|30 days/i);
});

test('requires an existing authenticated user row', async () => {
  const client = {
    async query() {
      return { rows: [] };
    },
  };
  await assert.rejects(
    updateUsernameInTransaction(client, 'missing-user', 'new_name'),
    { code: 'auth_required', status: 401 }
  );
});

test('does not allow changing a username to a reserved name', async () => {
  const client = {
    async query() {
      return { rows: [{ username: 'old_name' }] };
    },
  };
  await assert.rejects(
    updateUsernameInTransaction(client, 'user-1', 'admin'),
    { code: 'reserved_username', status: 400 }
  );
});

test('maps the case-insensitive unique index conflict to username_taken', async () => {
  const client = {
    async query(sql) {
      if (/^SELECT username/i.test(sql.trim())) {
        return { rows: [{ username: 'old_name' }] };
      }
      throw Object.assign(new Error('duplicate'), { code: '23505', constraint: 'users_username_lower_idx' });
    },
  };
  await assert.rejects(
    updateUsernameInTransaction(client, 'user-1', 'taken_name'),
    { code: 'username_taken', status: 409 }
  );
});

test('automatic username generation avoids reserved handles', async () => {
  const { reserveUsername } = require('./username');
  const client = {
    async query(sql, params) {
      assert.match(sql, /SELECT 1 FROM users WHERE lower\(username\)=lower\(\$1\)/);
      assert.notEqual(params[0], 'admin');
      return { rows: [] };
    },
  };
  const reservedNameResult = await reserveUsername(client, 'Admin', 'admin@example.test', 'google-admin-id');
  assert.match(reservedNameResult, /^admin_[a-f0-9]{20}$/);
});
