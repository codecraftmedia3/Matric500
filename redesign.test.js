'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('new learning, AI, and exam tables are declared idempotently', () => {
  const sql = read('schema.sql');
  for (const table of ['study_notes','learning_activity','ai_provider_keys','ai_conversations','ai_messages','exams','exam_questions','exam_attempts','exam_answers']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`, 'i'), `${table} table missing`);
  }
});

test('feature routers are mounted behind shared authentication middleware', () => {
  const server = read('server.js');
  assert.match(server, /app\.use\('\/api', auth\.requireFetchHeader, auth\.loadUser, roadmap\.entitlements\)/);
  for (const route of ['learningRoutes','examRoutes.user','examRoutes.admin','aiRoutes']) assert.ok(server.includes(route), `${route} not mounted`);
});

test('Gemini BYOK keys use authenticated encryption and are never returned to clients', () => {
  const ai = read('ai-routes.js');
  assert.match(ai, /createCipheriv\('aes-256-gcm'/);
  assert.match(ai, /createDecipheriv\('aes-256-gcm'/);
  assert.match(ai, /BYOK_ENCRYPTION_KEY/);
  assert.match(ai, /CONTENT_BY_ID/);
  assert.match(ai, /visibleIds\(user\)/);
  assert.match(ai, /curriculumExcerpt/);
  assert.match(ai, /SELECT encrypted_key,iv,auth_tag FROM ai_provider_keys WHERE user_id=\$1/);
  assert.doesNotMatch(ai, /res\.json\(\{[^}]*encrypted_key/);
  assert.match(ai, /keyHint/);
});

test('learning records and curriculum retrieval enforce stream visibility', () => {
  const learning = read('learning-routes.js');
  const ai = read('ai-routes.js');
  assert.match(learning, /new Set\(visibleIds\(user\)\)/);
  assert.match(ai, /new Set\(visibleIds\(user\)\)/);
  assert.match(ai, /curriculumExcerpt/);
});

test('AI messages and conversations are user-scoped', () => {
  const ai = read('ai-routes.js');
  assert.match(ai, /WHERE conversation_id=\$1 AND user_id=\$2/);
  assert.match(ai, /req\.user\.user_id/);
  assert.match(ai, /historyRows\.reverse\(\)/);
});

test('exam answer keys are not included in the student question endpoint', () => {
  const exams = read('exam-routes.js');
  const endpoint = exams.slice(exams.indexOf("user.get('/exams/:id'"), exams.indexOf("user.post('/exams/:id/attempts'"));
  assert.doesNotMatch(endpoint, /correct_answer/);
  assert.match(exams, /status !== 'in_progress' \|\| new Date\(rows\[0\]\.ends_at\) <= new Date\(\)/);
  assert.match(exams, /FOR UPDATE/);
  assert.match(exams, /SELECT exam_id,duration_minutes FROM exams WHERE exam_id=\$1 AND published=true AND \(\$2::text IS NULL OR stream IS NULL OR stream='both' OR stream=\$2\) FOR UPDATE/);
  assert.match(exams, /invalid_answer/);
  assert.match(exams, /exam_not_editable/);
  assert.match(exams, /e\.stream='both' OR e\.stream=\$2/);
});

test('admin has an exam authoring interface and students have a dedicated tutor and reader view', () => {
  const admin = read('admin.html');
  const index = read('index.html');
  const app = read('app.js');
  assert.match(admin, /id="examCreateForm"/);
  assert.match(admin, /id="examQuestionForm"/);
  for (const view of ['view-reader','view-exam','view-ai']) assert.ok(index.includes(`id="${view}"`), `${view} missing`);
  for (const route of ["name === 'reader'", "name === 'exam'", "name === 'ai'"]) assert.ok(app.includes(route), `${route} missing`);
});

test('new design system and frontend modules are served by the application', () => {
  const server = read('server.js');
  assert.match(server, /'\/design-system\.css': 'styles\/design-system\.css'/);
  assert.match(server, /'\/ai-tutor\.js': 'modules\/ai-tutor\.js'/);
  assert.match(server, /'\/admin-exams\.js': 'admin-exams\.js'/);
});

test('exam library exposes grade, subject, and year filters to the filtered exam API', () => {
  const app = read('app.js');
  const routes = read('exam-routes.js');
  for (const id of ['examGradeFilter','examSubjectFilter','examYearFilter','examFilterForm']) assert.ok(app.includes(id), `${id} missing`);
  assert.match(app, /params\.set\('grade', examFilters\.grade\)/);
  assert.match(app, /params\.set\('subject', examFilters\.subject\)/);
  assert.match(app, /params\.set\('year', examFilters\.year\)/);
  assert.match(routes, /const \{ grade, subject, year \} = req\.query/);
});
