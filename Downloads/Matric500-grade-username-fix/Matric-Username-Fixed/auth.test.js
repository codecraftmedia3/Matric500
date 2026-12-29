'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('./db');

let runQuery;
const originalQuery = db.query;
db.query = (...args) => runQuery(...args);
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';
process.env.ADMIN_EMAIL = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
const { router } = require('./auth');
db.query = originalQuery;

test('admin login creates a valid username and preserves it on repeat login', async () => {
  const email = process.env.ADMIN_EMAIL;
  const expectedUsername = `admin_${crypto.createHash('md5').update(email).digest('hex').slice(0, 24)}`;
  let storedUser;
  const calls = [];
  runQuery = async (text, params) => {
    calls.push({ text, params });
    assert.match(text, /INSERT INTO users \(name, email, google_id, role, username, last_login_at\)/);
    assert.match(text, /'admin_' \|\| substr\(md5\(lower\(\$1\)\), 1, 24\)/);
    assert.match(text, /username = COALESCE\(users\.username, EXCLUDED\.username\)/);
    if (!storedUser) {
      storedUser = {
        user_id: 'admin-user-id',
        token_version: 0,
        role: 'admin',
        account_status: 'active',
        username: expectedUsername,
      };
    } else {
      storedUser.role = 'admin';
      storedUser.account_status = 'active';
      storedUser.username = storedUser.username || expectedUsername;
    }
    return { rows: [storedUser] };
  };

  const route = router.stack.find((layer) => layer.route && layer.route.path === '/admin-login');
  assert.ok(route);
  const handler = route.route.stack[0].handle;
  async function login() {
    const response = {
      cookie(name, value) { this.sessionCookie = { name, value }; return this; },
      json(body) { this.body = body; return this; },
    };
    let nextError;
    await handler(
      { body: { email, password: process.env.ADMIN_PASSWORD } },
      response,
      (error) => { nextError = error; }
    );
    assert.equal(nextError, undefined);
    assert.deepEqual(response.body, { ok: true, admin: true });
    assert.equal(response.sessionCookie.name, 'm500_session');
    return response;
  }

  try {
    await login();
    assert.match(storedUser.username, /^[a-z0-9_]{3,30}$/);
    assert.equal(storedUser.username, expectedUsername);
    assert.equal(storedUser.role, 'admin');
    assert.equal(storedUser.account_status, 'active');

    await login();
    assert.equal(storedUser.username, expectedUsername);
    storedUser.username = 'existing_admin';
    await login();
    assert.equal(storedUser.username, 'existing_admin');
    assert.equal(storedUser.role, 'admin');
    assert.equal(storedUser.account_status, 'active');
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[0].params, [email, `local:${email}`]);
    assert.deepEqual(calls[1].params, [email, `local:${email}`]);
    assert.deepEqual(calls[2].params, [email, `local:${email}`]);
  } finally {
    runQuery = undefined;
  }
});
