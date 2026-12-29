'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { originAllowed } = require('./chat-socket');
const { requireNotTeacher, safeGoogleAvatar } = require('./auth');
const db = require('./db');
const chat = require('./chat-service');
const { usernameBase, reserveUsername } = require('./username');


test('username generation produces valid deterministic handles and unique fallback', async () => {
  assert.equal(usernameBase('Nóva Star', 'nova@example.com'), 'nova_star');
  assert.equal(usernameBase('', 'nova.star@example.com'), 'nova_star');
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: calls.length === 1 ? [{}] : [] };
  } };
  const handle = await reserveUsername(client, 'Nova Star', 'nova@example.com', 'google-subject');
  assert.match(handle, /^nova_star_[a-f0-9]{20}$/);
  assert.equal(calls.length, 2);
});

test('Socials people search accepts @username and queries normalized handles', async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  };
  try {
    const result = await chat.search('search-user-' + Date.now(), '  @Nova_Star ');
    assert.deepEqual(result.people, []);
    assert.equal(calls[0].params[1], 'Nova_Star');
    assert.equal(calls[0].params[2], true);
    assert.match(calls[0].text || calls[0].sql, /username IS NOT NULL/i);
    assert.match(calls[0].sql, /position\(lower\(\$2\) in lower\(username\)\)>0/i);
  } finally {
    db.query = originalQuery;
  }
});

test('socket origin allows same-origin hosts', () => {
  assert.equal(originAllowed('https://matric500.example', 'matric500.example'), true);
  assert.equal(originAllowed('https://other.example', 'matric500.example'), false);
});

test('socket origin allows configured additional origins', () => {
  const previous = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://preview.example';
  assert.equal(originAllowed('https://preview.example', 'matric500.example'), true);
  process.env.ALLOWED_ORIGINS = previous;
});

test('Google avatar URLs are restricted to HTTPS Google user-content hosts', () => {
  assert.equal(safeGoogleAvatar('https://lh3.googleusercontent.com/a/photo'), 'https://lh3.googleusercontent.com/a/photo');
  assert.equal(safeGoogleAvatar('http://lh3.googleusercontent.com/a/photo'), null);
  assert.equal(safeGoogleAvatar('https://example.com/avatar.png'), null);
});

test('teacher chat access is denied while student access continues', () => {
  const response = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let nextCalled = false;
  requireNotTeacher({ user: { role: 'teacher' } }, response, () => { nextCalled = true; });
  assert.equal(response.statusCode, 403);
  assert.deepEqual(response.body, { error: 'forbidden' });
  assert.equal(nextCalled, false);

  requireNotTeacher({ user: { role: 'student' } }, response, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test('discover returns ranked sections using bounded page offsets', async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (text, params) => {
    calls.push({ text, params });
    if (text.includes('HAVING count(DISTINCT u.user_id)')) return { rows: [{ rank: 1, name: 'School · Grade 12', average_done: 4 }] };
    if (text.includes("m.created_at >= now() - interval '7 days'")) return { rows: [{ id: 'trending' }] };
    return { rows: [{ id: 'popular' }] };
  };
  try {
    const result = await chat.discover('student-id', '2');
    assert.deepEqual(result.groups, [{ id: 'popular' }]);
    assert.deepEqual(result.trending, [{ id: 'trending' }]);
    assert.equal(result.leagues[0].name, 'School · Grade 12');
    assert.equal(result.leagues[0].averageDone, 4);
    assert.equal(result.page, 2);
    assert.deepEqual(calls.map((call) => call.params), [[10], ['student-id', 10], [3]]);
  } finally {
    db.query = originalQuery;
  }
});

test('Socials files exist and contain escaped text rendering and hash routing', () => {
  const root = __dirname;
  const html = fs.readFileSync(path.join(root, 'socials.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'socials.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'socials.js'), 'utf8');
  assert.match(html, /id="feedSection"/);
  assert.match(html, /id="chatsSection"/);
  assert.match(html, /id="discoverSection"/);
  assert.match(html, /id="profileDropdown"/);
  assert.match(html, /id="chatKindDialog"/);
  assert.match(html, /data-discover-category="trending"/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(js, /const esc =/);
  assert.match(js, /replaceState/);
});

test('database schema is idempotent and includes Socials tables', () => {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  for (const table of ['schools', 'conversations', 'conversation_members', 'messages', 'chat_reports', 'post_reactions', 'banned_words']) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`, 'i'));
  }
  assert.match(schema, /CREATE TABLE IF NOT EXISTS schools/i);
  assert.match(schema, /ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS pinned/i);
  assert.match(schema, /ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS announcement/i);
  assert.match(schema, /ALTER TABLE users ALTER COLUMN username SET NOT NULL/i);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS avatar_url text/i);
});
