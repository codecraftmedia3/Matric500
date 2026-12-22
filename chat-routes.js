'use strict';

const crypto = require('crypto');
const express = require('express');
const { query, transaction } = require('./db');
const { requireAuth, requireAdmin, requireNotTeacher } = require('./auth');
const chat = require('./chat-service');
const hub = require('./hub');

const user = express.Router();
const admin = express.Router();
user.use(requireAuth);
admin.use(requireAdmin);

function handle(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
}

function fail(res, err) {
  if (!err.status) return false;
  res.status(err.status).json({ error: err.code || 'request_failed' });
  return true;
}

const validPostId = (value) => /^\d{1,19}$/.test(String(value || ''));
const validUuid = (value) => chat.validateUuid(value);

user.get('/posts', handle(async (req, res) => res.json({ posts: await chat.listPosts(req.user.user_id) })));

user.put('/posts/:id/reaction', handle(async (req, res) => {
  if (!validPostId(req.params.id)) return res.status(400).json({ error: 'bad_id' });
  const reaction = req.body && req.body.reaction;
  if (reaction !== null && !chat.REACTIONS.includes(reaction)) return res.status(400).json({ error: 'bad_request' });
  const { rows: posts } = await query('SELECT 1 FROM news_posts WHERE id=$1::bigint AND published', [req.params.id]);
  if (!posts.length) return res.status(404).json({ error: 'not_found' });
  if (reaction === null) {
    await query('DELETE FROM post_reactions WHERE post_id=$1::bigint AND user_id=$2', [req.params.id, req.user.user_id]);
  } else {
    await query(
      `INSERT INTO post_reactions(post_id,user_id,reaction) VALUES($1::bigint,$2,$3)
       ON CONFLICT(post_id,user_id) DO UPDATE SET reaction=EXCLUDED.reaction`,
      [req.params.id, req.user.user_id, reaction]
    );
  }
  res.json({ ok: true });
}));

user.post('/posts/:id/report', handle(async (req, res) => {
  if (!validPostId(req.params.id)) return res.status(400).json({ error: 'bad_id' });
  res.status(201).json(await chat.report(req.user.user_id, 'post', req.params.id, req.body && req.body.reason));
}));
user.get('/posts/:id/comments', handle(async (req, res) => {
  res.json({ comments: await chat.postComments(req.params.id) });
}));
user.post('/posts/:id/comments', handle(async (req, res) => {
  const comment = await chat.addPostComment(req.user.user_id, req.params.id, req.body && req.body.body);
  res.status(201).json({ comment });
}));
user.delete('/posts/:id/comments/:commentId', handle(async (req, res) => {
  if (!validPostId(req.params.id) || !validPostId(req.params.commentId)) return res.status(400).json({ error: 'bad_id' });
  const { rows } = await query(
    `DELETE FROM post_comments c USING news_posts p
      WHERE c.post_id=p.id AND p.id=$1::bigint AND c.comment_id=$2::bigint
        AND (c.user_id=$3 OR $4) RETURNING c.comment_id`,
    [req.params.id, req.params.commentId, req.user.user_id, req.user.role === 'admin']
  );
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
}));

user.get('/leaderboard', handle(async (req, res) => res.json({ leagues: await chat.leaderboard() })));
user.get('/my-league/leaderboard', handle(async (req,res)=>{
  const {rows}=await query(`SELECT c.name AS "leagueName",u.user_id AS id,u.name,u.username,u.avatar_url AS "avatarUrl",
    (SELECT count(*)::int FROM jsonb_each_text(u.user_progress) p WHERE p.value='done') AS "roadmapProgress",
    rank() OVER (ORDER BY (SELECT count(*) FROM jsonb_each_text(u.user_progress) p WHERE p.value='done') DESC) AS rank
    FROM users me JOIN conversations c ON c.kind='league' AND c.school_id=me.school_id AND c.grade=me.grade
    JOIN users u ON u.school_id=c.school_id AND u.grade=c.grade AND u.role='student' AND u.account_status='active'
    WHERE me.user_id=$1 AND me.school_id IS NOT NULL AND me.grade IS NOT NULL
    ORDER BY "roadmapProgress" DESC,u.name ASC LIMIT 100`,[req.user.user_id]);
  res.json({leagueName:rows[0]?.leagueName||null,students:rows.map(r=>({...r,roadmapProgress:Number(r.roadmapProgress)}))});
}));
user.use(requireNotTeacher);

user.get('/conversations', handle(async (req, res) => res.json({ conversations: await chat.listConversations(req.user.user_id) })));
user.get('/unread', handle(async (req, res) => {
  const conversations = await chat.listConversations(req.user.user_id);
  res.json({ unread: conversations.reduce((sum, item) => sum + Number(item.unread || 0), 0), conversations: conversations.map(({ convId, unread }) => ({ convId, unread })) });
}));
user.get('/search', handle(async (req, res) => res.json(await chat.search(req.user.user_id, req.query.q))));
user.get('/discover', handle(async (req, res) => res.json(await chat.discover(req.user.user_id, req.query.page))));

user.post('/conversations/dm', handle(async (req, res) => {
  const result = await chat.createDm(req.user.user_id, req.body && req.body.userId);
  res.status(result.created ? 201 : 200).json(result);
}));
user.post('/conversations', handle(async (req, res) => {
  const conversation = await chat.createGroup(req.user.user_id, req.body || {});
  res.status(201).json({ conversation });
}));
user.post('/join/:code', handle(async (req, res) => {
  const code = req.params.code;
  if (!/^[A-Za-z0-9_-]{12,40}$/.test(code)) return res.status(400).json({ error: 'bad_invite' });
  const { rows } = await query('SELECT conv_id FROM conversations WHERE kind=\'group\' AND invite_code=$1', [code]);
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  await chat.joinGroup(req.user.user_id, rows[0].conv_id, code);
  res.json({ ok: true, convId: rows[0].conv_id });
}));

user.get('/settings', handle(async (req, res) => {
  const { rows } = await query('SELECT dm_policy AS "dmPolicy", school_id AS "schoolId", grade FROM users WHERE user_id=$1', [req.user.user_id]);
  res.json(rows[0] || {});
}));
user.patch('/settings', handle(async (req, res) => {
  const policy = req.body && req.body.dmPolicy;
  if (!['everyone', 'shared'].includes(policy)) return res.status(400).json({ error: 'bad_request' });
  await query('UPDATE users SET dm_policy=$2 WHERE user_id=$1', [req.user.user_id, policy]);
  res.json({ ok: true, dmPolicy: policy });
}));

user.get('/blocked', handle(async (req, res) => {
  const { rows } = await query(
    `SELECT u.user_id AS id,u.name,u.username FROM user_blocks b JOIN users u ON u.user_id=b.blocked_id
      WHERE b.blocker_id=$1 ORDER BY u.name`,
    [req.user.user_id]
  );
  res.json({ users: rows });
}));
user.post('/blocks/:userId', handle(async (req, res) => {
  const targetId = validUuid(req.params.userId);
  if (targetId === req.user.user_id) return res.status(400).json({ error: 'bad_request' });
  const { rows } = await query('SELECT user_id FROM users WHERE user_id=$1 AND account_status=\'active\'', [targetId]);
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  await transaction(async (client) => {
    await client.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user.user_id, targetId]);
    await client.query(`DELETE FROM social_follows WHERE (follower_id=$1 AND followed_id=$2) OR (follower_id=$2 AND followed_id=$1)`, [req.user.user_id, targetId]);
    await client.query(`UPDATE social_friend_requests SET status='removed',updated_at=now() WHERE status IN ('pending','accepted') AND LEAST(requester_id,recipient_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(requester_id,recipient_id)=GREATEST($1::uuid,$2::uuid)`, [req.user.user_id, targetId]);
    await client.query(`DELETE FROM social_close_friends WHERE (owner_id=$1 AND friend_id=$2) OR (owner_id=$2 AND friend_id=$1)`, [req.user.user_id, targetId]);
  });
  res.json({ ok: true });
}));
user.delete('/blocks/:userId', handle(async (req, res) => {
  const targetId = validUuid(req.params.userId);
  await query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2', [req.user.user_id, targetId]);
  res.json({ ok: true });
}));

user.get('/conversations/:id/messages', handle(async (req, res) => {
  const messages = await chat.messages(req.user.user_id, req.params.id, req.query.before);
  res.json({ messages, nextBefore: messages.length ? String(messages[0].messageId) : null });
}));
user.post('/conversations/:id/messages', handle(async (req, res) => {
  const message = await chat.sendMessage(req.user.user_id, { ...(req.body || {}), convId: req.params.id });
  res.status(201).json({ message });
}));
user.post('/conversations/:id/read', handle(async (req, res) => {
  const convId = validUuid(req.params.id);
  const messageId = req.body && req.body.messageId;
  await chat.access(convId, req.user.user_id);
  if (!/^\d{1,19}$/.test(String(messageId || ''))) return res.status(400).json({ error: 'bad_request' });
  const { rows } = await query('SELECT 1 FROM messages WHERE message_id=$1::bigint AND conv_id=$2', [messageId, convId]);
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  await query('UPDATE conversation_members SET last_read_id=greatest(coalesce(last_read_id,0),$3::bigint) WHERE conv_id=$1 AND user_id=$2', [convId, req.user.user_id, messageId]);
  hub.toConversation(convId, 'read', { convId, userId: req.user.user_id, messageId: String(messageId) });
  res.json({ ok: true });
}));
user.get('/conversations/:id/members', handle(async (req, res) => {
  await chat.access(req.params.id, req.user.user_id);
  const { rows } = await query(
    `SELECT u.user_id AS id,u.name,u.username,cm.role,cm.joined_at AS "joinedAt"
       FROM conversation_members cm JOIN users u USING(user_id)
      WHERE cm.conv_id=$1 ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,u.name`,
    [req.params.id]
  );
  res.json({ members: rows });
}));
user.post('/conversations/:id/join', handle(async (req, res) => {
  const { rows } = await query('SELECT invite_code FROM conversations WHERE conv_id=$1 AND kind=\'group\'', [validUuid(req.params.id)]);
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  await chat.joinGroup(req.user.user_id, req.params.id, req.body && req.body.inviteCode);
  res.json({ ok: true });
}));
user.patch('/conversations/:id', handle(async (req, res) => res.json({ conversation: await chat.updateGroup(req.user.user_id, req.params.id, req.body || {}) })));
user.post('/conversations/:id/leave', handle(async (req, res) => res.json(await chat.leaveGroup(req.user.user_id, req.params.id))));
user.delete('/conversations/:id', handle(async (req, res) => {
  const c = await chat.access(req.params.id, req.user.user_id);
  if (c.kind !== 'group' || (c.role !== 'owner' && req.user.role !== 'admin')) return res.status(403).json({ error: 'forbidden' });
  await query('DELETE FROM conversations WHERE conv_id=$1', [req.params.id]);
  hub.toConversation(req.params.id, 'conv:removed', { convId: req.params.id });
  res.json({ ok: true });
}));
user.post('/conversations/:id/invite', handle(async (req, res) => {
  const c = await chat.access(req.params.id, req.user.user_id);
  if (c.kind !== 'group' || c.role !== 'owner') return res.status(403).json({ error: 'forbidden' });
  const code = crypto.randomBytes(12).toString('base64url');
  await query('UPDATE conversations SET visibility=\'private\',invite_code=$2 WHERE conv_id=$1', [req.params.id, code]);
  hub.toConversation(req.params.id, 'conv:updated', { convId: req.params.id });
  res.json({ inviteCode: code });
}));

user.patch('/conversations/:id/members/:userId', handle(async (req, res) => {
  const convId = validUuid(req.params.id), targetId = validUuid(req.params.userId);
  const c = await chat.access(convId, req.user.user_id);
  const role = req.body && req.body.role;
  if (c.kind !== 'group' || c.role !== 'owner' || !['moderator', 'member'].includes(role)) return res.status(403).json({ error: 'forbidden' });
  const { rows } = await query(
    `UPDATE conversation_members SET role=$3 WHERE conv_id=$1 AND user_id=$2 AND role <> 'owner' RETURNING user_id`,
    [convId, targetId, role]
  );
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  hub.toConversation(convId, 'conv:updated', { convId, roleChanged: targetId, role });
  res.json({ ok: true });
}));
user.delete('/conversations/:id/members/:userId', handle(async (req, res) => {
  const convId = validUuid(req.params.id), targetId = validUuid(req.params.userId);
  const c = await chat.access(convId, req.user.user_id);
  const { rows: targetRows } = await query('SELECT role FROM conversation_members WHERE conv_id=$1 AND user_id=$2', [convId, targetId]);
  const target = targetRows[0];
  if (c.kind !== 'group' || !target || target.role === 'owner' ||
      (c.role !== 'owner' && c.role !== 'moderator') ||
      (c.role === 'moderator' && target.role !== 'member')) return res.status(403).json({ error: 'forbidden' });
  await transaction(async (client) => {
    await client.query('DELETE FROM conversation_members WHERE conv_id=$1 AND user_id=$2', [convId, targetId]);
    await client.query(
      `INSERT INTO conversation_bans(conv_id,user_id,until) VALUES($1,$2,now()+interval '7 days')
       ON CONFLICT(conv_id,user_id) DO UPDATE SET until=EXCLUDED.until`,
      [convId, targetId]
    );
  });
  hub.leaveUserConversation(targetId, convId);
  hub.toUser(targetId, 'conv:removed', { convId });
  hub.toConversation(convId, 'conv:updated', { convId, memberRemoved: targetId });
  res.json({ ok: true });
}));
user.post('/messages/:id/report', handle(async (req, res) => {
  const result = await chat.report(req.user.user_id, 'message', req.params.id, req.body && req.body.reason);
  res.status(201).json(result);
}));
user.delete('/messages/:id', handle(async (req, res) => {
  const result = await chat.deleteMessage(req.user.user_id, req.params.id, req.user.role === 'admin');
  res.json(result);
}));
user.post('/reports', handle(async (req, res) => {
  const result = await chat.report(req.user.user_id, req.body && req.body.targetType, req.body && req.body.targetId, req.body && req.body.reason);
  res.status(201).json(result);
}));

admin.get('/reports', handle(async (req, res) => {
  const status = ['open', 'resolved', 'dismissed'].includes(req.query.status) ? req.query.status : 'open';
  const { rows } = await query(
    `SELECT r.report_id AS id,r.target_type AS "targetType",r.target_id AS "targetId",r.reason,
            r.body_snapshot AS "bodySnapshot",r.status,r.created_at AS "createdAt",
            reporter.name AS "reporterName",reporter.username AS "reporterUsername"
       FROM chat_reports r JOIN users reporter ON reporter.user_id=r.reporter_id
      WHERE r.status=$1 ORDER BY r.created_at ASC LIMIT 200`,
    [status]
  );
  res.json({ reports: rows });
}));
admin.post('/reports/:id/resolve', handle(async (req, res) => {
  const action = req.body && req.body.action;
  if (!['resolve', 'dismiss', 'mute'].includes(action)) return res.status(400).json({ error: 'bad_request' });
  const reportId = Number(req.params.id);
  if (!Number.isSafeInteger(reportId) || reportId < 1) return res.status(400).json({ error: 'bad_id' });
  const result = await transaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM chat_reports WHERE report_id=$1 AND status=\'open\' FOR UPDATE', [reportId]);
    const report = rows[0];
    if (!report) return null;
    if (action === 'mute') {
      let targetUserId = null;
      if (report.target_type === 'message' && /^\d{1,19}$/.test(report.target_id)) {
        const { rows: messageRows } = await client.query('SELECT sender_id FROM messages WHERE message_id=$1::bigint', [report.target_id]);
        targetUserId = messageRows[0] && messageRows[0].sender_id;
      } else if (report.target_type === 'user' && /^[0-9a-f-]{36}$/i.test(report.target_id)) {
        const { rows: userRows } = await client.query('SELECT user_id FROM users WHERE user_id=$1', [report.target_id]);
        targetUserId = userRows[0] && userRows[0].user_id;
      }
      if (!targetUserId) throw Object.assign(new Error('bad_request'), { status: 400, code: 'bad_request' });
      await client.query(`UPDATE users SET muted_until=now()+interval '24 hours',mute_reason=$2 WHERE user_id=$1`, [targetUserId, report.reason]);
      hub.toUser(targetUserId, 'muted', { until: new Date(Date.now() + 86400000).toISOString() });
    }
    const status = action === 'dismiss' ? 'dismissed' : 'resolved';
    await client.query('UPDATE chat_reports SET status=$2,reviewed_by=$3,reviewed_at=now() WHERE report_id=$1', [reportId, status, req.user.user_id]);
    await client.query(
      `INSERT INTO moderation_audit(admin_id,target_type,target_id,action,detail) VALUES($1,$2,$3,$4,$5)`,
      [req.user.user_id, report.target_type, report.target_id, action, report.reason]
    );
    return { status };
  });
  if (!result) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true, status: result.status });
}));
admin.delete('/messages/:id', handle(async (req, res) => {
  res.json(await chat.deleteMessage(req.user.user_id, req.params.id, true));
}));
admin.get('/groups', handle(async (req, res) => {
  const { rows } = await query(
    `SELECT c.conv_id AS id,c.name,c.visibility,c.subject,c.created_at AS "createdAt",
            u.name AS "ownerName",count(cm.user_id)::int AS members
       FROM conversations c LEFT JOIN users u ON u.user_id=c.owner_id
       LEFT JOIN conversation_members cm USING(conv_id)
      WHERE c.kind='group' GROUP BY c.conv_id,u.name ORDER BY c.created_at DESC LIMIT 200`
  );
  res.json({ groups: rows });
}));
admin.delete('/groups/:id', handle(async (req, res) => {
  const id = validUuid(req.params.id);
  const { rows } = await query('DELETE FROM conversations WHERE conv_id=$1 AND kind=\'group\' RETURNING conv_id', [id]);
  if (!rows[0]) return res.status(404).json({ error: 'not_found' });
  hub.toConversation(id, 'conv:removed', { convId: id });
  res.json({ ok: true });
}));
admin.get('/banned-words', handle(async (req, res) => {
  const { rows } = await query('SELECT word_id AS id,word FROM banned_words ORDER BY word');
  res.json({ words: rows });
}));
admin.post('/banned-words', handle(async (req, res) => {
  const word = req.body && typeof req.body.word === 'string' ? req.body.word.trim().toLowerCase() : '';
  if (!word || word.length > 80 || /[\r\n]/.test(word)) return res.status(400).json({ error: 'bad_request' });
  const { rows } = await query('INSERT INTO banned_words(word,created_by) VALUES($1,$2) ON CONFLICT(word) DO UPDATE SET word=EXCLUDED.word RETURNING word_id AS id,word', [word, req.user.user_id]);
  res.status(201).json({ word: rows[0] });
}));
admin.delete('/banned-words/:id', handle(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'bad_id' });
  await query('DELETE FROM banned_words WHERE word_id=$1', [id]);
  res.json({ ok: true });
}));

user.use((err, req, res, next) => { if (!fail(res, err)) next(err); });
admin.use((err, req, res, next) => { if (!fail(res, err)) next(err); });

module.exports = { user, admin };
