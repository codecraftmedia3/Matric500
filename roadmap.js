'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const { query } = require('./db');
const { transaction } = require('./db');
const { requireAuth } = require('./auth');
const { afterProfileChange } = require('./chat-service');

const FILES = ['roadmap-data.json', 'roadmap-social.json'];
const STREAMS = ['natural', 'social', 'both'];
const subjects = {};
const seen = new Set();

const claim = (id, where) => {
  if (!id || seen.has(id)) throw new Error(`[roadmap] duplicate or missing id "${id}" in ${where}`);
  seen.add(id);
};

for (const fileName of FILES) {
  const filePath = path.join(__dirname, fileName);
  if (!fs.existsSync(filePath)) {
    console.warn(`[roadmap] ${fileName} not found, skipped`);
    continue;
  }

  const json = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  for (const [key, subject] of Object.entries(json.subjects || {})) {
    if (subjects[key]) throw new Error(`[roadmap] duplicate subject key "${key}" in ${fileName}`);
    if (!subject || typeof subject !== 'object') throw new Error(`[roadmap] invalid subject "${key}" in ${fileName}`);
    if (!STREAMS.includes(subject.stream)) subject.stream = 'natural';
    for (const g of subject.grades || []) {
      for (const c of g.chapters || []) {
        claim(c.chapter_id, fileName);
        for (const t of c.topics || []) {
          claim(t.topic_id, fileName);
          for (const sub of t.subtopics || []) claim(sub.subtopic_id, fileName);
        }
      }
    }
    subjects[key] = subject;
  }
}

const data = { subjects };

// Reconstructed lesson bodies are kept separately so the initial roadmap response
// remains small. The client fetches a node's content only when the user opens it.
const CONTENT_PATH = path.join(__dirname, 'roadmap-content.json');
let CONTENT_BY_ID = {};
if (fs.existsSync(CONTENT_PATH)) {
  try {
    CONTENT_BY_ID = JSON.parse(fs.readFileSync(CONTENT_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`[roadmap] Could not parse roadmap-content.json: ${err.message}`);
  }
} else {
  console.warn('[roadmap] roadmap-content.json not found; reconstructed content is unavailable');
}

const INDEX = {};
const GROUPS = {};
for (const [key, s] of Object.entries(data.subjects)) {
  for (const g of s.grades || []) {
    for (const c of g.chapters || []) {
      for (const t of c.topics || []) {
        const group = `${s.name} · G${g.grade}`;
        const topicContent = CONTENT_BY_ID[t.topic_id] || {};
        const topicBlocks = Array.isArray(topicContent.content_blocks) ? topicContent.content_blocks.length : 0;
        INDEX[t.topic_id] = { subject: key, grade: g.grade, title: t.topic_title, group, key, has_content: !!t.content_available && !!CONTENT_BY_ID[t.topic_id], content_block_count: topicBlocks };
        GROUPS[group] = (GROUPS[group] || 0) + 1;
        for (const sub of t.subtopics || []) {
          const subContent = CONTENT_BY_ID[sub.subtopic_id] || {};
          const subBlocks = Array.isArray(subContent.content_blocks) ? subContent.content_blocks.length : 0;
          INDEX[sub.subtopic_id] = { subject: key, grade: g.grade, title: sub.subtopic_title, group, key, has_content: !!sub.content_available && !!CONTENT_BY_ID[sub.subtopic_id], content_block_count: subBlocks };
          GROUPS[group]++;
        }
      }
    }
  }
}
const TOTAL_NODES = Object.keys(INDEX).length;
const CONTENT_NODES = Object.values(INDEX).filter((node) => node.has_content).length;
const CONTENT_BLOCKS = Object.values(CONTENT_BY_ID).reduce((total, item) => total + ((item && item.content_blocks) || []).length, 0);
const unknownContentIds = Object.keys(CONTENT_BY_ID).filter((id) => !INDEX[id]);
if (unknownContentIds.length) console.warn(`[roadmap] ${unknownContentIds.length} content IDs do not match a roadmap node`);

const myStream = (u) => (u && u.stream) || null;
const visibleSubjects = (u) => u && u.role === 'admin'
  ? data.subjects
  : Object.fromEntries(Object.entries(data.subjects).filter(([, s]) => s.stream === 'both' || s.stream === myStream(u)));
const visibleKeys = (u) => new Set(Object.keys(visibleSubjects(u)));
const visibleIds = (u) => Object.keys(INDEX).filter((id) => visibleKeys(u).has(INDEX[id].key));

const entitlements = (req, res, next) => { req.premium = true; next(); };

const guardGrade = (req, res, next) => {
  const s = data.subjects[req.params.key];
  const g = s && s.grades.find((x) => x.grade === Number(req.params.grade));
  if (!g) return res.status(404).json({ error: 'not_found' });
  req.grade = g;
  next();
};

const visibleRoadmap = (u) => {
  const subjectsMap = {};
  for (const [key, s] of Object.entries(visibleSubjects(u))) {
    subjectsMap[key] = {
      ...s,
      grades: (s.grades || []).map((g) => ({
        ...g,
        chapter_count: (g.chapters || []).length,
        topic_count: (g.chapters || []).reduce((n, c) => n + (c.topics || []).reduce((m, t) => m + 1 + (t.subtopics || []).length, 0), 0),
        content_topic_count: (g.chapters || []).reduce((n, c) => n + (c.topics || []).reduce((m, t) => m + (t.content_available ? 1 : 0) + (t.subtopics || []).filter(x => x.content_available).length, 0), 0),
      })),
      stream: s.stream || 'natural',
    };
  }
  return subjectsMap;
};

const publicUser = (u) =>
  u && {
    userId: u.user_id,
    name: u.name,
    email: u.email,
    role: u.role,
    premium: true,
    progress: u.user_progress || {},
    username: u.username,
    avatarUrl: u.avatar_url || null,
    profile: { name: u.name, grade: u.grade, school: u.school, schoolId: u.school_id, stream: u.stream },
    profileComplete: !!(u.name && u.username && u.grade && u.school && u.stream),
  };

async function profileIsComplete(user) {
  const account = publicUser(user);
  if (!account || account.profileComplete || user.role === 'admin') return !!account;
  if (!(user.name && user.username && user.grade && user.stream)) return false;
  const { rows } = await query(
    `SELECT 1 FROM school_requests WHERE user_id=$1 AND status='open' LIMIT 1`,
    [user.user_id]
  );
  return rows.length > 0;
}

const router = express.Router();

router.get('/config', async (req, res, next) => {
  try {
    const user = publicUser(req.user);
    if (user) user.profileComplete = await profileIsComplete(req.user);
    res.json({ user, googleClientId: process.env.GOOGLE_CLIENT_ID || null, adminLogin: !!(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) });
  } catch (err) { next(err); }
});

router.get('/roadmap', requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin' && !await profileIsComplete(req.user)) {
      return res.status(403).json({ error: 'profile_incomplete' });
    }
    const user = publicUser(req.user);
    user.profileComplete = true;
    res.json({ user, subjects: visibleRoadmap(req.user) });
  } catch (err) { next(err); }
});

router.get('/content/:id', requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin' && !await profileIsComplete(req.user)) {
      return res.status(403).json({ error: 'profile_incomplete' });
    }
    const node = INDEX[req.params.id];
    if (!node || !node.has_content || !visibleKeys(req.user).has(node.key)) {
      return res.status(404).json({ error: 'not_found' });
    }
    const content = CONTENT_BY_ID[req.params.id];
    if (!content) return res.status(404).json({ error: 'content_not_found' });
    res.json(content);
  } catch (err) { next(err); }
});

router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const { name, username: rawUsername, grade, schoolId, schoolName, school, stream } = req.body || {};
    const n = typeof name === 'string' ? name.trim() : '';
    const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
    const g = grade === null || grade === '' ? null : Number(grade);
    const typedSchool = typeof schoolName === 'string' ? schoolName.trim().replace(/\s+/g, ' ')
      : typeof school === 'string' ? school.trim().replace(/\s+/g, ' ') : '';
    if (n.length < 1 || n.length > 80) return res.status(400).json({ error: 'bad_request' });
    if (rawUsername !== undefined && !/^[a-z0-9_]{3,30}$/.test(username)) return res.status(400).json({ error: 'bad_username' });
    if (g !== null && !(Number.isInteger(g) && g >= 9 && g <= 12)) return res.status(400).json({ error: 'bad_request' });
    if (typedSchool.length > 120) return res.status(400).json({ error: 'bad_request' });
    if (stream !== null && stream !== undefined && !['natural', 'social'].includes(stream)) return res.status(400).json({ error: 'bad_request' });
    if (schoolId !== undefined && schoolId !== null && schoolId !== '' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(schoolId)) {
      return res.status(400).json({ error: 'bad_request' });
    }
    if ((schoolId === undefined || schoolId === null || schoolId === '') && typedSchool.length > 120) return res.status(400).json({ error: 'bad_request' });
    const { rows } = await transaction(async (client) => {
      if (username) {
        const { rows: currentRows } = await client.query(
          `SELECT username,username_change_count,
                      (username_change_count > 0 AND username_changed_at > now() - interval '30 days') AS username_change_locked
             FROM users WHERE user_id=$1 FOR UPDATE`,
          [req.user.user_id]
        );
        const current = currentRows[0];
        if (!current) throw Object.assign(new Error('auth_required'), { code: 'auth_required', status: 401 });
        if (current.username !== username && current.username_change_locked) {
          throw Object.assign(new Error('username_cooldown'), { code: 'username_cooldown', status: 429 });
        }
      }
      let school = null;
      if (schoolId) {
        const found = await client.query('SELECT school_id,name FROM schools WHERE school_id=$1 AND active', [schoolId]);
        if (!found.rows[0]) throw Object.assign(new Error('school_not_found'), { code: 'school_not_found', status: 400 });
        school = found.rows[0];
      } else if (typedSchool) {
        const found = await client.query(
          `SELECT school_id,name FROM schools
            WHERE active AND name_key=regexp_replace(lower(btrim($1)), '[[:space:]]+', ' ', 'g')`,
          [typedSchool]
        );
        if (found.rows[0]) school = found.rows[0];
        else {
          await client.query(
            `INSERT INTO school_requests(user_id,school_name,name_key)
             VALUES($1,$2,regexp_replace(lower(btrim($2)), '[[:space:]]+', ' ', 'g'))
             ON CONFLICT(user_id) WHERE status='open'
             DO UPDATE SET school_name=EXCLUDED.school_name,name_key=EXCLUDED.name_key,created_at=now()`,
            [req.user.user_id, typedSchool]
          );
        }
      }
      const schoolNameValue = school ? school.name : null;
      const updated = await client.query(
        `UPDATE users SET name=$2, grade=$3, school=$4, school_id=$5, stream=$6,
                          username=coalesce($7,username),
                          username_changed_at=CASE WHEN $7 IS NOT NULL AND username IS DISTINCT FROM $7 THEN now() ELSE username_changed_at END,
                          username_change_count=CASE WHEN $7 IS NOT NULL AND username IS DISTINCT FROM $7 THEN username_change_count + 1 ELSE username_change_count END,
                          updated_at=now()
          WHERE user_id=$1 RETURNING name,grade,school,school_id,stream,username`,
        [req.user.user_id, n, g, schoolNameValue, school && school.school_id, stream || null, username || null]
      );
      if (!updated.rows[0]) throw Object.assign(new Error('auth_required'), { code: 'auth_required', status: 401 });
      await afterProfileChange(client, req.user.user_id, school && school.school_id, g);
      return updated.rows;
    });
    res.json({ ok: true, profile: { ...rows[0], schoolId: rows[0].school_id } });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'users_username_lower_idx') return res.status(409).json({ error: 'username_taken' });
    next(err);
  }
});

router.get('/subjects/:key/grades/:grade', requireAuth, guardGrade, (req, res) => res.json(req.grade));

router.put('/progress', requireAuth, async (req, res, next) => {
  try {
    const incoming = req.body && req.body.progress;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return res.status(400).json({ error: 'bad_request' });
    const clean = {};
    for (const [id, status] of Object.entries(incoming)) {
      const n = INDEX[id];
      if (!n || !['done', 'challenging'].includes(status)) continue;
      clean[id] = status;
    }
    await query('UPDATE users SET user_progress = $2::jsonb, updated_at = now() WHERE user_id = $1', [req.user.user_id, JSON.stringify(clean)]);
    res.json({ ok: true, saved: Object.keys(clean).length });
  } catch (err) { next(err); }
});

module.exports = { router, entitlements, guardGrade, INDEX, GROUPS, TOTAL_NODES, CONTENT_NODES, CONTENT_BLOCKS, CONTENT_BY_ID, visibleSubjects, visibleIds, visibleRoadmap, myStream, publicUser };
