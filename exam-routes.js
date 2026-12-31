'use strict';
const express = require('express');
const { query, transaction } = require('./db');
const { requireAuth, requireAdmin, requireNotTeacher } = require('./auth');

const user = express.Router();
const admin = express.Router();
const bad = (res, error = 'bad_request', status = 400) => res.status(status).json({ error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeQuestion = (row) => ({ id: row.question_id, position: row.position, ...row.question_data, points: Number(row.points) });

user.use(requireAuth, requireNotTeacher);
user.get('/exams', async (req, res, next) => {
  try {
    const { grade, subject, year } = req.query;
    const params = [];
    let where = 'published=true';
    if (grade && /^(9|1[0-2])$/.test(String(grade))) { params.push(Number(grade)); where += ` AND (grade=$${params.length} OR grade IS NULL)`; }
    if (subject && String(subject).length <= 80) { params.push(String(subject)); where += ` AND (subject_key=$${params.length} OR subject_key='')`; }
    if (year && /^\d{4}$/.test(String(year))) { params.push(Number(year)); where += ` AND exam_year=$${params.length}`; }
    if (req.user.stream) { params.push(req.user.stream); where += ` AND (stream IS NULL OR stream='both' OR stream=$${params.length})`; }
    const { rows } = await query(
      `SELECT e.exam_id AS id,e.title,e.description,e.subject_key AS "subjectKey",e.subject_name AS "subjectName",
              e.grade,e.stream,e.exam_year AS year,e.duration_minutes AS "durationMinutes",
              (SELECT count(*)::int FROM exam_questions q WHERE q.exam_id=e.exam_id) AS "questionCount"
         FROM exams e WHERE ${where} ORDER BY exam_year DESC NULLS LAST, created_at DESC LIMIT 100`, params
    );
    res.json({ exams: rows });
  } catch (err) { next(err); }
});

user.get('/exams/:id', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'not_found', 404);
    const { rows } = await query(
      `SELECT e.exam_id AS id,e.title,e.description,e.subject_name AS "subjectName",e.grade,e.exam_year AS year,
              e.duration_minutes AS "durationMinutes",q.question_id AS "questionId",q.position,q.question_data,q.points
         FROM exams e LEFT JOIN exam_questions q ON q.exam_id=e.exam_id
        WHERE e.exam_id=$1 AND e.published=true AND ($2::text IS NULL OR e.stream IS NULL OR e.stream='both' OR e.stream=$2) ORDER BY q.position`, [req.params.id, req.user.stream || null]
    );
    if (!rows.length) return bad(res, 'not_found', 404);
    const first = rows[0];
    res.json({ exam: { id:first.id,title:first.title,description:first.description,subjectName:first.subjectName,grade:first.grade,year:first.year,durationMinutes:first.durationMinutes,
      questions: rows.filter(r => r.questionId).map(r => safeQuestion({ question_id:r.questionId,position:r.position,question_data:r.question_data,points:r.points })) } });
  } catch (err) { next(err); }
});

user.post('/exams/:id/attempts', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'not_found', 404);
    const attempt = await transaction(async (client) => {
      // Lock the exam row so simultaneous start requests cannot create duplicate active attempts.
      const { rows: exams } = await client.query(
        `SELECT exam_id,duration_minutes FROM exams WHERE exam_id=$1 AND published=true AND ($2::text IS NULL OR stream IS NULL OR stream='both' OR stream=$2) FOR UPDATE`, [req.params.id, req.user.stream || null]
      );
      if (!exams[0]) return null;
      const { rows: existing } = await client.query(
        `SELECT attempt_id,status,ends_at FROM exam_attempts WHERE user_id=$1 AND exam_id=$2 AND status='in_progress' ORDER BY started_at DESC LIMIT 1`, [req.user.user_id, req.params.id]
      );
      if (existing[0] && new Date(existing[0].ends_at) > new Date()) return existing[0];
      if (existing[0]) await client.query(`UPDATE exam_attempts SET status='expired',submitted_at=now() WHERE attempt_id=$1`, [existing[0].attempt_id]);
      const { rows } = await client.query(
        `INSERT INTO exam_attempts(exam_id,user_id,ends_at) VALUES($1,$2,now()+make_interval(mins => $3::int))
         RETURNING attempt_id,status,started_at,ends_at`, [req.params.id, req.user.user_id, exams[0].duration_minutes]
      );
      await client.query(`INSERT INTO learning_activity(user_id,activity_type,metadata) VALUES($1,'exam_started',$2::jsonb)`, [req.user.user_id, JSON.stringify({ examId:req.params.id })]);
      return rows[0];
    });
    if (!attempt) return bad(res, 'not_found', 404);
    res.status(201).json({ attempt: { id:attempt.attempt_id,status:attempt.status,startedAt:attempt.started_at,endsAt:attempt.ends_at } });
  } catch (err) { next(err); }
});

user.get('/exam-attempts/:id', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'not_found', 404);
    const { rows } = await query(
      `SELECT a.attempt_id,a.status,a.started_at,a.ends_at,a.submitted_at,a.score,a.max_score,
              e.exam_id,e.title,e.duration_minutes,q.question_id,q.position,q.question_data,q.points,ans.answer
         FROM exam_attempts a JOIN exams e ON e.exam_id=a.exam_id
         JOIN exam_questions q ON q.exam_id=e.exam_id
         LEFT JOIN exam_answers ans ON ans.attempt_id=a.attempt_id AND ans.question_id=q.question_id
        WHERE a.attempt_id=$1 AND a.user_id=$2 ORDER BY q.position`, [req.params.id, req.user.user_id]
    );
    if (!rows.length) return bad(res, 'not_found', 404);
    const f = rows[0];
    res.json({ attempt: { id:f.attempt_id,status:f.status,startedAt:f.started_at,endsAt:f.ends_at,submittedAt:f.submitted_at,
      score:f.score == null ? null : Number(f.score),maxScore:f.max_score == null ? null : Number(f.max_score),
      exam:{id:f.exam_id,title:f.title,durationMinutes:f.duration_minutes},
      questions:rows.map(r => ({...safeQuestion({question_id:r.question_id,position:r.position,question_data:r.question_data,points:r.points}),answer:r.answer || ''})) } });
  } catch (err) { next(err); }
});

user.put('/exam-attempts/:id/answers', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'not_found', 404);
    const { questionId, answer } = req.body || {};
    if (!UUID.test(questionId || '') || typeof answer !== 'string' || answer.length > 1000) return bad(res);
    const saved = await transaction(async (client) => {
      // Serialize answer writes against submit/expiry so no answer can be written after finalization.
      const { rows } = await client.query(
        `SELECT a.exam_id,a.ends_at,a.status FROM exam_attempts a WHERE a.attempt_id=$1 AND a.user_id=$2 FOR UPDATE`, [req.params.id,req.user.user_id]
      );
      if (!rows[0]) return { error:'not_found', status:404 };
      if (rows[0].status !== 'in_progress' || new Date(rows[0].ends_at) <= new Date()) return { error:'attempt_closed', status:409 };
      const { rows: q } = await client.query(
        `SELECT question_data FROM exam_questions WHERE question_id=$1 AND exam_id=$2`, [questionId,rows[0].exam_id]
      );
      if (!q[0]) return { error:'question_not_in_exam', status:404 };
      const options = Array.isArray(q[0].question_data?.options) ? q[0].question_data.options : [];
      if (!options.includes(answer.trim())) return { error:'invalid_answer', status:400 };
      await client.query(
        `INSERT INTO exam_answers(attempt_id,question_id,answer) VALUES($1,$2,$3)
         ON CONFLICT(attempt_id,question_id) DO UPDATE SET answer=EXCLUDED.answer,updated_at=now(),is_correct=NULL`,
        [req.params.id,questionId,answer.trim()]
      );
      return { ok:true };
    });
    if (saved.error) return bad(res, saved.error, saved.status);
    res.json({ ok:true });
  } catch (err) { next(err); }
});

user.post('/exam-attempts/:id/submit', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'not_found', 404);
    const result = await transaction(async (client) => {
      const { rows: attempts } = await client.query('SELECT * FROM exam_attempts WHERE attempt_id=$1 AND user_id=$2 FOR UPDATE', [req.params.id,req.user.user_id]);
      const a = attempts[0];
      if (!a) return null;
      if (a.status !== 'in_progress') return { alreadySubmitted:true,score:Number(a.score || 0),maxScore:Number(a.max_score || 0),status:a.status };
      const { rows: marks } = await client.query(
        `SELECT q.question_id,q.correct_answer,q.points,ans.answer FROM exam_questions q
           LEFT JOIN exam_answers ans ON ans.question_id=q.question_id AND ans.attempt_id=$1
          WHERE q.exam_id=$2 ORDER BY q.position`, [a.attempt_id,a.exam_id]
      );
      let score=0, maxScore=0;
      for (const m of marks) {
        const correct = String(m.answer || '').trim().toLocaleLowerCase() === String(m.correct_answer).trim().toLocaleLowerCase();
        maxScore += Number(m.points); if (correct) score += Number(m.points);
        await client.query('UPDATE exam_answers SET is_correct=$3 WHERE attempt_id=$1 AND question_id=$2', [a.attempt_id,m.question_id,correct]);
      }
      const expired = new Date(a.ends_at) < new Date();
      const { rows: updated } = await client.query(
        `UPDATE exam_attempts SET status=$2,submitted_at=now(),score=$3,max_score=$4 WHERE attempt_id=$1
         RETURNING status,score,max_score,submitted_at`, [a.attempt_id,expired?'expired':'submitted',score,maxScore]
      );
      return { ...updated[0], score:Number(updated[0].score),maxScore:Number(updated[0].max_score) };
    });
    if (!result) return bad(res, 'not_found', 404);
    if (!result.alreadySubmitted) await query(`INSERT INTO learning_activity(user_id,activity_type,metadata) VALUES($1,'exam_submitted',$2::jsonb)`, [req.user.user_id,JSON.stringify({attemptId:req.params.id,score:result.score,maxScore:result.maxScore})]);
    res.json({ result });
  } catch (err) { next(err); }
});

user.get('/exam-attempts', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.attempt_id AS id,a.status,a.started_at AS "startedAt",a.submitted_at AS "submittedAt",
              a.score,a.max_score AS "maxScore",e.title,e.subject_name AS "subjectName",e.exam_year AS year
         FROM exam_attempts a JOIN exams e ON e.exam_id=a.exam_id WHERE a.user_id=$1
        ORDER BY a.created_at DESC LIMIT 30`, [req.user.user_id]
    );
    res.json({ attempts:rows });
  } catch (err) { next(err); }
});

admin.use(requireAuth, requireAdmin);
admin.get('/exams', async(req,res,next)=>{try{const {rows}=await query(`SELECT e.exam_id AS id,e.title,e.subject_name AS \"subjectName\",e.grade,e.exam_year AS year,e.duration_minutes AS \"durationMinutes\",e.published,(SELECT count(*)::int FROM exam_questions q WHERE q.exam_id=e.exam_id) AS \"questionCount\" FROM exams e ORDER BY e.created_at DESC LIMIT 100`);res.json({exams:rows});}catch(err){next(err);}});
admin.post('/exams', async (req, res, next) => {
  try {
    const b=req.body || {};
    if (typeof b.title!=='string'||!b.title.trim()||b.title.length>180||typeof b.subjectName!=='string'||b.subjectName.length>120) return bad(res);
    const grade=b.grade==null?null:Number(b.grade),duration=Number(b.durationMinutes||60),year=b.year==null?null:Number(b.year);
    if ((grade!==null&&![9,10,11,12].includes(grade))||!Number.isInteger(duration)||duration<1||duration>300||(year!==null&&(!Number.isInteger(year)||year<1990||year>2100))) return bad(res);
    const { rows } = await query(
      `INSERT INTO exams(title,description,subject_key,subject_name,grade,stream,exam_year,duration_minutes,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING exam_id AS id,title,published`,
      [b.title.trim(),String(b.description||'').slice(0,1500),String(b.subjectKey||'').slice(0,80),b.subjectName.trim(),grade,['natural','social','both'].includes(b.stream)?b.stream:null,year,duration,req.user.user_id]
    );
    res.status(201).json({ exam:rows[0] });
  } catch (err) { next(err); }
});
admin.post('/exams/:id/questions', async (req, res, next) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res,'not_found',404);
    const b=req.body||{},data=b.questionData,correct=String(b.correctAnswer??'');
    if (!data||typeof data!=='object'||Array.isArray(data)||typeof data.prompt!=='string'||!data.prompt.trim()||data.prompt.length>8000||correct.length>1000) return bad(res);
    const options=Array.isArray(data.options)?data.options:[];
    if (options.length<2||options.length>8||options.some(o=>typeof o!=='string'||!o.trim()||o.length>500)||new Set(options.map(o=>o.trim())).size!==options.length) return bad(res,'invalid_options');
    if (!options.some(option => option.trim() === correct.trim())) return bad(res,'correct_answer_not_in_options');
    const created = await transaction(async(client)=>{
      const { rows: e }=await client.query('SELECT 1 FROM exams WHERE exam_id=$1 AND published=false FOR UPDATE',[req.params.id]);
      if(!e[0]) return {error:'exam_not_editable',status:409};
      const { rows: pos }=await client.query('SELECT COALESCE(max(position),0)+1 AS position FROM exam_questions WHERE exam_id=$1',[req.params.id]);
      const { rows }=await client.query(
        `INSERT INTO exam_questions(exam_id,position,question_data,correct_answer,explanation,points)
         VALUES($1,$2,$3::jsonb,$4,$5,$6) RETURNING question_id AS id,position`,
        [req.params.id,pos[0].position,JSON.stringify({prompt:data.prompt.trim(),options}),correct,String(b.explanation||'').slice(0,3000),Math.min(100,Math.max(.1,Number(b.points)||1))]
      );
      return {question:rows[0]};
    });
    if(created.error) return bad(res,created.error,created.status);
    res.status(201).json({ question:created.question });
  } catch (err) { next(err); }
});
admin.patch('/exams/:id', async (req,res,next)=>{
  try {
    if(!UUID.test(req.params.id)) return bad(res,'not_found',404);
    const b=req.body||{};
    if(typeof b.published!=='boolean') return bad(res);
    const updated = await transaction(async(client)=>{
      const {rows:exam}=await client.query('SELECT exam_id,published FROM exams WHERE exam_id=$1 FOR UPDATE',[req.params.id]);
      if(!exam[0]) return {error:'not_found',status:404};
      if(exam[0].published && b.published) return {error:'already_published',status:409};
      const {rows:count}=await client.query('SELECT count(*)::int AS n FROM exam_questions WHERE exam_id=$1',[req.params.id]);
      if(b.published&&count[0].n<1) return {error:'exam_requires_questions',status:409};
      const {rows}=await client.query('UPDATE exams SET published=$2,updated_at=now() WHERE exam_id=$1 RETURNING exam_id AS id,published',[req.params.id,b.published]);
      return {exam:rows[0]};
    });
    if(updated.error) return bad(res,updated.error,updated.status);
    res.json({exam:updated.exam});
  } catch(err){next(err);}
});

module.exports={user,admin};
