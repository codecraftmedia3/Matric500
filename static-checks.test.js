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

test('username is generated for accounts and remains unique', () => {
  const sql = read('schema.sql');
  assert.match(sql, /ALTER TABLE users ADD COLUMN IF NOT EXISTS username text;/i);
  assert.match(sql, /UPDATE users[\s\S]*WHERE username IS NULL;/i);
  assert.match(sql, /ALTER TABLE users ALTER COLUMN username SET NOT NULL/i);
  assert.match(sql, /users_username_lower_idx ON users \(lower\(username\)\) WHERE username IS NOT NULL/i);
  assert.match(read('auth.js'), /reserveUsername/);
  assert.match(read('roadmap.js'), /profileComplete: !!\(u\.name && u\.username/);
});

test('profile APIs expose independent follows, friendship, and private Close Friends', () => {
  const routes = read('profile-routes.js');
  for (const route of ["'/profiles/:id/follow'", "'/follow-requests'", "'/profiles/:id/friend-requests'", "'/friend-requests/:id/:action'", "'/close-friends/:id'"]) {
    assert.ok(routes.includes(route), `missing ${route}`);
  }
  assert.match(routes, /profile_visibility/);
  assert.match(routes, /status='accepted'/);
});

test('Socials account settings link to the main app profile editor', () => {
  const html = read('socials.html');
  const app = read('app.js');
  assert.match(html, /href="\/#\/profile"/);
  assert.match(html, /id="profileDropdown"/);
  assert.match(app, /location\.hash === '#\/profile'/);
  assert.match(app, /async function saveProfile\(/);
});

test('server mounts the Socials profile API behind the shared API auth middleware', () => {
  const server = read('server.js');
  assert.ok(server.includes("require('./profile-routes')"));
  assert.ok(server.includes("app.use('/api/socials', socialProfiles)"));
});

test('Google login preserves a user-edited display name', () => {
  const auth = read('auth.js');
  assert.match(auth, /name=COALESCE\(NULLIF\(name,''\),\$2\)/);
});

test('AI chat history is loaded from the authenticated account, not trusted from the browser', () => {
  const ai = read('ai-routes.js');
  assert.match(ai, /typeof \(req\.body && req\.body\.message\) === 'string'/);
  assert.match(ai, /SELECT role,body FROM ai_messages WHERE conversation_id=\$1 AND user_id=\$2/);
  assert.doesNotMatch(ai, /req\.body\.messages/);
});

test('database failures are not silently converted into unauthenticated requests', () => {
  const auth = read('auth.js');
  const server = read('server.js');
  assert.match(auth, /return next\(err\)/);
  assert.match(server, /err\.code === 'NO_DB' \? 503/);
  assert.match(server, /health\/ready/);
});
