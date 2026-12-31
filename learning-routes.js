'use strict';
const express = require('express');
const { query } = require('./db');
const { requireAuth, requireNotTeacher } = require('./auth');
const { INDEX, visibleIds } = require('./roadmap');

const router = express.Router();
router.use(requireAuth, requireNotTeacher);
const fail = (res, code, status = 400) => res.status(status).json({ error: code });
const validContentId = (id, user) => typeof id === 'string' && id.length <= 180 && Object.prototype.hasOwnProperty.call(INDEX, id) && new Set(visibleIds(user)).has(id);
const logActivity = async (userId, type, contentId = null, metadata = {}) => query(
  `INSERT INTO learning_activity(user_id, activity_type, content_id, metadata)
   VALUES($1,$2,$3,$4::jsonb)`, [userId, type, contentId, JSON.stringify(metadata)]
);

router.get('/learning/overview', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'Africa/Addis_Ababa'), 'YYYY-MM-DD') AS day,
              count(*)::int AS events
         FROM learning_activity
        WHERE user_id=$1 AND created_at >= now() - interval '90 days'
        GROUP BY 1 ORDER BY 1`, [req.user.user_id]
    );
    const { rows: stats } = await query(
      `SELECT count(*) FILTER (WHERE activity_type='topic_completed')::int AS topics_completed,
              count(*) FILTER (WHERE activity_type='exam_submitted')::int AS exams_submitted,
              count(*) FILTER (WHERE activity_type='note_saved')::int AS notes_saved
         FROM learning_activity WHERE user_id=$1`, [req.user.user_id]
    );
    res.json({ activity: rows, stats: stats[0] || { topics_completed: 0, exams_submitted: 0, notes_saved: 0 } });
  } catch (err) { next(err); }
});

router.get('/learning/activity', async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const { rows } = await query(
      `SELECT activity_id AS id, activity_type AS type, content_id AS "contentId", metadata,
              created_at AS "createdAt"
         FROM learning_activity WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, [req.user.user_id, limit]
    );
    res.json({ activity: rows });
  } catch (err) { next(err); }
});

router.post('/learning/activity', async (req, res, next) => {
  try {
    const { type, contentId, metadata } = req.body || {};
    const allowed = new Set(['topic_opened','topic_completed','topic_challenging','exam_started','ai_chat']);
    if (!allowed.has(type) || (contentId != null && !validContentId(contentId, req.user))) return fail(res, 'bad_request');
    const safeMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
    if (JSON.stringify(safeMetadata).length > 2000) return fail(res, 'metadata_too_large');
    await logActivity(req.user.user_id, type, contentId || null, safeMetadata);
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/learning/notes', async (req, res, next) => {
  try {
    const { contentId } = req.query;
    if (contentId && !validContentId(contentId, req.user)) return fail(res, 'bad_content_id');
    const params = [req.user.user_id];
    let where = 'user_id=$1';
    if (contentId) { params.push(contentId); where += ' AND content_id=$2'; }
    const { rows } = await query(
      `SELECT note_id AS id, content_id AS "contentId", title, body,
              created_at AS "createdAt", updated_at AS "updatedAt"
         FROM study_notes WHERE ${where} ORDER BY updated_at DESC LIMIT 100`, params
    );
    res.json({ notes: rows });
  } catch (err) { next(err); }
});

router.post('/learning/notes', async (req, res, next) => {
  try {
    const { contentId, title = '', body } = req.body || {};
    if (!validContentId(contentId, req.user) || typeof title !== 'string' || title.length > 160 || typeof body !== 'string' || !body.trim() || body.length > 5000) return fail(res, 'bad_request');
    const { rows } = await query(
      `INSERT INTO study_notes(user_id,content_id,title,body) VALUES($1,$2,$3,$4)
       RETURNING note_id AS id, content_id AS "contentId", title, body, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [req.user.user_id, contentId, title.trim(), body.trim()]
    );
    await logActivity(req.user.user_id, 'note_saved', contentId);
    res.status(201).json({ note: rows[0] });
  } catch (err) { next(err); }
});

router.put('/learning/notes/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id), { title = '', body } = req.body || {};
    if (!Number.isSafeInteger(id) || id < 1 || typeof title !== 'string' || title.length > 160 || typeof body !== 'string' || !body.trim() || body.length > 5000) return fail(res, 'bad_request');
    const { rows } = await query(
      `UPDATE study_notes SET title=$3, body=$4, updated_at=now()
        WHERE note_id=$1 AND user_id=$2
        RETURNING note_id AS id, content_id AS "contentId", title, body, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, req.user.user_id, title.trim(), body.trim()]
    );
    if (!rows[0]) return fail(res, 'not_found', 404);
    await logActivity(req.user.user_id, 'note_saved', rows[0].contentId);
    res.json({ note: rows[0] });
  } catch (err) { next(err); }
});

router.delete('/learning/notes/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return fail(res, 'bad_request');
    const { rowCount } = await query('DELETE FROM study_notes WHERE note_id=$1 AND user_id=$2', [id, req.user.user_id]);
    if (!rowCount) return fail(res, 'not_found', 404);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
