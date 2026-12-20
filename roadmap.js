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

const INDEX = {};
const GROUPS = {};
for (const [key, s] of Object.entries(data.subjects)) {
  for (const g of s.grades || []) {
    for (const c of g.chapters || []) {
      for (const t of c.topics || []) {
        const group = `${s.name} · G${g.grade}`;
        INDEX[t.topic_id] = { subject: key, grade: g.grade, title: t.topic_title, group, key };
        GROUPS[group] = (GROUPS[group] || 0) + 1;
        for (const sub of t.subtopics || []) {
          INDEX[sub.subtopic_id] = { subject: key, grade: g.grade, title: sub.subtopic_title, group, key };
          GROUPS[group]++;
        }
      }
    }
  }
}
const TOTAL_NODES = Object.keys(INDEX).length;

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
      grades: (s.grades || []).map((g) => ({ ...g, chapter_count: (g.chapters || []).length })),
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
    profile: { name: u.name, grade: u.grade, school: u.school, schoolId: u.school_id, stream: u.stream },
    profileComplete: !!(u.name && u.grade && u.school && u.stream),
  };

const router = express.Router();

router.get('/config', (req, res) => {
  res.json({ user: publicUser(req.user), googleClientId: process.env.GOOGLE_CLIENT_ID || null, adminLogin: !!(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) });
});

router.get('/roadmap', requireAuth, (req, res) => {
  if (req.user.role !== 'admin' && !publicUser(req.user).profileComplete) {
    return res.status(403).json({ error: 'profile_incomplete' });
  }
  res.json({ user: publicUser(req.user), subjects: visibleRoadmap(req.user) });
});

router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const { name, grade, schoolId, schoolName, school, stream } = req.body || {};
    const n = typeof name === 'string' ? name.trim() : '';
    const g = grade === null || grade === '' ? null : Number(grade);
    const typedSchool = typeof schoolName === 'string' ? schoolName.trim().replace(/\s+/g, ' ')
      : typeof school === 'string' ? school.trim().replace(/\s+/g, ' ') : '';
    if (n.length < 1 || n.length > 80) return res.status(400).json({ error: 'bad_request' });
    if (g !== null && !(Number.isInteger(g) && g >= 9 && g <= 12)) return res.status(400).json({ error: 'bad_request' });
    if (typedSchool.length > 120) return res.status(400).json({ error: 'bad_request' });
    if (stream !== null && stream !== undefined && !['natural', 'social'].includes(stream)) return res.status(400).json({ error: 'bad_request' });
    if (schoolId !== undefined && schoolId !== null && schoolId !== '' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(schoolId)) {
      return res.status(400).json({ error: 'bad_request' });
    }
    if ((schoolId === undefined || schoolId === null || schoolId === '') && typedSchool.length > 120) return res.status(400).json({ error: 'bad_request' });
    const { rows } = await transaction(async (client) => {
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
      const schoolNameValue = school ? school.name : (typedSchool || null);
      const updated = await client.query(
        `UPDATE users SET name=$2, grade=$3, school=$4, school_id=$5, stream=$6, updated_at=now()
          WHERE user_id=$1 RETURNING name,grade,school,school_id,stream`,
        [req.user.user_id, n, g, schoolNameValue, school && school.school_id, stream || null]
      );
      if (!updated.rows[0]) throw Object.assign(new Error('auth_required'), { code: 'auth_required', status: 401 });
      await afterProfileChange(client, req.user.user_id, school && school.school_id, g);
      return updated.rows;
    });
    res.json({ ok: true, profile: { ...rows[0], schoolId: rows[0].school_id } });
  } catch (err) { next(err); }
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

module.exports = { router, entitlements, guardGrade, INDEX, GROUPS, TOTAL_NODES, visibleSubjects, visibleIds, visibleRoadmap, myStream, publicUser };
