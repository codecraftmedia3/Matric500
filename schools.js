'use strict';

const express = require('express');
const { query, transaction } = require('./db');
const { requireAdmin } = require('./auth');
const { afterProfileChange } = require('./chat-service');

const publicRouter = express.Router();
const admin = express.Router();
admin.use(requireAdmin);

const cleanName = (value) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const validId = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function addSchool(client, name) {
  const { rows } = await client.query(
    `INSERT INTO schools(name) VALUES($1)
     ON CONFLICT(name_key) DO UPDATE SET active = true
     RETURNING school_id, name, active`,
    [name]
  );
  const school = rows[0];
  const { rows: matchedUsers } = await client.query(
    `UPDATE users SET school_id = $1, updated_at = now()
      WHERE school_id IS NULL
        AND regexp_replace(lower(btrim(school)), '[[:space:]]+', ' ', 'g') =
            regexp_replace(lower(btrim($2)), '[[:space:]]+', ' ', 'g')
      RETURNING user_id,grade`,
    [school.school_id, name]
  );
  for (const student of matchedUsers) await afterProfileChange(client, student.user_id, school.school_id, student.grade);
  await client.query(
    `UPDATE school_requests SET status = 'added', resolved_school_id = $1, resolved_at = now()
      WHERE status = 'open' AND name_key = regexp_replace(lower(btrim($2)), '[[:space:]]+', ' ', 'g')`,
    [school.school_id, name]
  );
  return school;
}

publicRouter.get('/schools', async (req, res, next) => {
  try {
    const { rows } = await query('SELECT school_id AS id, name FROM schools WHERE active ORDER BY name');
    res.json({ schools: rows });
  } catch (err) { next(err); }
});

admin.get('/schools', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT s.school_id AS id, s.name, s.active, count(u.user_id)::int AS students
         FROM schools s LEFT JOIN users u ON u.school_id = s.school_id
        GROUP BY s.school_id ORDER BY s.name`
    );
    res.json({ schools: rows });
  } catch (err) { next(err); }
});

admin.post('/schools', async (req, res, next) => {
  try {
    const names = Array.isArray(req.body && req.body.names)
      ? req.body.names.map(cleanName)
      : String(req.body && req.body.names || req.body && req.body.name || '').split(/[\r\n,]+/).map(cleanName);
    const clean = [...new Set(names.filter((name) => name.length > 0))];
    if (!clean.length || clean.some((name) => name.length > 120) || clean.length > 200) return res.status(400).json({ error: 'bad_request' });
    const schools = await transaction(async (client) => {
      const result = [];
      for (const name of clean) result.push(await addSchool(client, name));
      return result;
    });
    res.status(201).json({ schools });
  } catch (err) { next(err); }
});

admin.patch('/schools/:id', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'bad_id' });
    const name = req.body && req.body.name !== undefined ? cleanName(req.body.name) : null;
    const active = req.body && req.body.active;
    if ((name !== null && (!name || name.length > 120)) || (active !== undefined && typeof active !== 'boolean') || (name === null && active === undefined)) {
      return res.status(400).json({ error: 'bad_request' });
    }
    const { rows } = await query(
      `UPDATE schools SET name = coalesce($2, name), active = coalesce($3, active)
        WHERE school_id = $1 RETURNING school_id AS id, name, active`,
      [req.params.id, name, active === undefined ? null : active]
    );
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    if (name) {
      await query(
        `UPDATE users SET school = $2, updated_at = now() WHERE school_id = $1`,
        [req.params.id, rows[0].name]
      );
      await query(
        `UPDATE conversations SET name=$2 || ' · Grade ' || grade::text
          WHERE kind='league' AND school_id=$1`,
        [req.params.id, rows[0].name]
      );
    }
    res.json({ school: rows[0] });
  } catch (err) { next(err); }
});

admin.get('/school-requests', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT r.request_id AS id, r.school_name AS name, r.name_key, r.created_at,
              u.name AS student_name, u.username
         FROM school_requests r JOIN users u USING(user_id)
        WHERE r.status = 'open' ORDER BY r.created_at ASC`
    );
    res.json({ requests: rows });
  } catch (err) { next(err); }
});

admin.post('/school-requests/:id/resolve', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = req.body && req.body.action;
    const schoolId = req.body && req.body.schoolId;
    if (!Number.isSafeInteger(id) || id < 1 || !['add', 'map', 'dismiss'].includes(action)) return res.status(400).json({ error: 'bad_request' });
    if (action === 'map' && !validId(schoolId)) return res.status(400).json({ error: 'bad_request' });
    const result = await transaction(async (client) => {
      const found = await client.query(`SELECT * FROM school_requests WHERE request_id = $1 AND status = 'open' FOR UPDATE`, [id]);
      if (!found.rows[0]) return null;
      const request = found.rows[0];
      let school = null;
      if (action === 'add') school = await addSchool(client, request.school_name);
      if (action === 'map') {
        const mapped = await client.query('SELECT school_id, name FROM schools WHERE school_id = $1 AND active', [schoolId]);
        if (!mapped.rows[0]) return { invalidSchool: true };
        school = mapped.rows[0];
      }
      if (school) {
        const { rows: changed } = await client.query(
          'UPDATE users SET school_id = $2, school = $3, updated_at = now() WHERE user_id = $1 RETURNING grade',
          [request.user_id, school.school_id, school.name]
        );
        if (changed[0]) await afterProfileChange(client, request.user_id, school.school_id, changed[0].grade);
        await client.query(`UPDATE school_requests SET status = 'added', resolved_school_id = $2, resolved_at = now() WHERE request_id = $1`, [id, school.school_id]);
      } else {
        await client.query(`UPDATE school_requests SET status = 'dismissed', resolved_at = now() WHERE request_id = $1`, [id]);
      }
      return { school };
    });
    if (!result) return res.status(404).json({ error: 'not_found' });
    if (result.invalidSchool) return res.status(400).json({ error: 'school_not_found' });
    res.json({ ok: true, school: result.school });
  } catch (err) { next(err); }
});

module.exports = { public: publicRouter, admin, cleanName, addSchool };
