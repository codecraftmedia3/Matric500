'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { originAllowed } = require('./chat-socket');
const { requireNotTeacher } = require('./auth');
const db = require('./db');
const chat = require('./chat-service');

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
  assert.match(html, /id="profileSection"/);
  assert.match(html, /data-chat-filter="dm"/);
  assert.match(html, /data-chat-filter="group"/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(js, /const esc =/);
  assert.match(js, /replaceState/);
});

test('database schema is idempotent and includes Socials tables', () => {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  for (const table of ['schools', 'conversations', 'conversation_members', 'messages', 'chat_reports', 'post_reactions', 'banned_words', 'social_follows', 'social_friend_requests', 'social_close_friends']) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`, 'i'));
  }
  assert.match(schema, /CREATE TABLE IF NOT EXISTS schools/i);
  assert.match(schema, /ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS pinned/i);
  assert.match(schema, /ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS announcement/i);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS profile_visibility/i);
  const routes = fs.readFileSync(path.join(__dirname, 'profile-routes.js'), 'utf8');
  for (const route of ['/profiles/:id/follow', '/friend-requests/:id/:action', '/close-friends/:id']) assert.ok(routes.includes(route));
});
