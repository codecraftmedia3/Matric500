'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('profile and relationship schema is idempotently declared', () => {
  const sql = read('schema.sql');
  for (const name of ['social_follows', 'social_friend_requests', 'social_close_friends']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${name}\\b`, 'i'));
  }
  for (const field of ['bio', 'avatar_url', 'cover_url', 'profile_visibility']) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${field}`, 'i'));
  }
});

test('username is optional for profile completion and stays unique when set', () => {
  const sql = read('schema.sql');
  const column = sql.indexOf('ALTER TABLE users ADD COLUMN IF NOT EXISTS username text;');
  const nullableMigration = sql.indexOf('ALTER TABLE users ALTER COLUMN username DROP NOT NULL;');
  const uniqueIndex = sql.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx');
  assert.ok(column >= 0 && nullableMigration > column && uniqueIndex > nullableMigration);
  assert.match(sql, /users_username_lower_idx ON users \(lower\(username\)\) WHERE username IS NOT NULL/i);
  assert.match(read('db.js'), /readFileSync\(require\('path'\)\.join\(__dirname, 'schema\.sql'\)/);
});

test('profile APIs expose independent follows, friendship, and private Close Friends', () => {
  const routes = read('profile-routes.js');
  for (const route of ["'/profiles/:id/follow'", "'/follow-requests'", "'/profiles/:id/friend-requests'", "'/friend-requests/:id/:action'", "'/close-friends/:id'"]) {
    assert.ok(routes.includes(route), `missing ${route}`);
  }
  assert.match(routes, /profile_visibility/);
  assert.match(routes, /status='accepted'/);
});

test('Socials UI has explicit private/group chat filters and a profile destination', () => {
  const html = read('socials.html');
  const js = read('socials.js');
  assert.match(html, /data-chat-filter="dm"/);
  assert.match(html, /data-chat-filter="group"/);
  assert.match(html, /id="profileSection"/);
  assert.match(js, /my-league\/leaderboard/);
  assert.match(js, /data-follow-user/);
});
