'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { originAllowed } = require('./chat-socket');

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

test('Socials files exist and contain escaped text rendering and hash routing', () => {
  const root = __dirname;
  const html = fs.readFileSync(path.join(root, 'socials.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'socials.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'socials.js'), 'utf8');
  assert.match(html, /id="feedSection"/);
  assert.match(html, /id="chatsSection"/);
  assert.match(html, /id="discoverSection"/);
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
});
