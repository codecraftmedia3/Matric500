'use strict';

const crypto = require('crypto');
const db = require('./db');
const hub = require('./hub');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BIGINT = 9223372036854775807n;
const REACTIONS = ['like', 'love', 'helpful', 'insightful', 'fire'];
const buckets = new Map();
const lastMessages = new Map();
const searchBuckets = new Map();

function problem(code, status = 400) {
  const err = new Error(code);
  err.code = code;
  err.status = status;
  return err;
}

function validateUuid(value) {
  if (!UUID.test(String(value || ''))) throw problem('bad_id');
  return value;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkRate(userId) {
  const now = Date.now();
  const bucket = buckets.get(userId) || { tokens: 10, updatedAt: now };
  bucket.tokens = Math.min(10, bucket.tokens + (now - bucket.updatedAt) / 1500);
  bucket.updatedAt = now;
  if (bucket.tokens < 1) throw problem('rate_limited', 429);
  bucket.tokens -= 1;
  buckets.set(userId, bucket);
}

async function afterProfileChange(client, userId, schoolId, grade) {
  const { rows: accountRows } = await client.query('SELECT role FROM users WHERE user_id=$1', [userId]);
  if (accountRows[0] && accountRows[0].role === 'teacher') {
    const { rows } = await client.query(
      `DELETE FROM conversation_members cm USING conversations c
        WHERE cm.conv_id=c.conv_id AND cm.user_id=$1 AND c.kind='league'
        RETURNING cm.conv_id`,
      [userId]
    );
    for (const row of rows) {
      hub.leaveUserConversation(userId, row.conv_id);
      hub.toUser(userId, 'conv:removed', { convId: row.conv_id });
    }
    return;
  }
  const old = await client.query(
    `SELECT cm.conv_id FROM conversation_members cm JOIN conversations c USING(conv_id)
      WHERE cm.user_id = $1 AND c.kind = 'league'
        AND (c.school_id IS DISTINCT FROM $2 OR c.grade IS DISTINCT FROM $3)`,
    [userId, schoolId, grade]
  );
  if (old.rows.length) {
    await client.query(
      `DELETE FROM conversation_members cm USING conversations c
        WHERE cm.conv_id = c.conv_id AND cm.user_id = $1 AND c.kind = 'league'
          AND (c.school_id IS DISTINCT FROM $2 OR c.grade IS DISTINCT FROM $3)`,
      [userId, schoolId, grade]
    );
    for (const row of old.rows) {
      hub.leaveUserConversation(userId, row.conv_id);
      hub.toUser(userId, 'conv:removed', { convId: row.conv_id });
    }
  }
  if (!schoolId || !grade) return;
  const { rows } = await client.query(
    `INSERT INTO conversations(kind, name, school_id, grade)
     SELECT 'league', s.name || ' · Grade ' || $2::smallint::text, s.school_id, $2::smallint
       FROM schools s WHERE s.school_id = $1 AND s.active
     ON CONFLICT (school_id, grade) WHERE kind = 'league' DO UPDATE SET name = EXCLUDED.name
     RETURNING conv_id, name, school_id, grade`,
    [schoolId, grade]
  );
  if (!rows[0]) return;
  const { rows: inserted } = await client.query(
    `INSERT INTO conversation_members(conv_id, user_id, role)
     VALUES($1, $2, 'member') ON CONFLICT(conv_id, user_id) DO NOTHING
     RETURNING conv_id`,
    [rows[0].conv_id, userId]
  );
  if (inserted.length) hub.toUser(userId, 'conv:new', { conversation: { ...rows[0], kind: 'league' } });
}

async function access(convId, userId) {
  validateUuid(convId);
  const { rows } = await db.query(
    `SELECT c.*, cm.role, cm.joined_at, u.school_id AS user_school_id, u.grade AS user_grade, u.role AS user_role
       FROM conversations c
       JOIN conversation_members cm ON cm.conv_id = c.conv_id AND cm.user_id = $2
       JOIN users u ON u.user_id = $2
      WHERE c.conv_id = $1
        AND (c.kind <> 'league' OR (c.school_id = u.school_id AND c.grade = u.grade))`,
    [convId, userId]
  );
  if (!rows[0]) throw problem('not_found', 404);
  if (rows[0].user_role === 'teacher') throw problem('forbidden', 403);
  if (rows[0].kind === 'dm') {
    const { rows: peers } = await db.query(
      'SELECT user_id FROM conversation_members WHERE conv_id=$1 AND user_id<>$2',
      [convId, userId]
    );
    if (peers[0]) await assertUnblocked(db, userId, peers[0].user_id);
  }
  return rows[0];
}

async function assertUnblocked(client, a, b) {
  const { rows } = await client.query(
    'SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1',
    [a, b]
  );
  if (rows.length) throw problem('blocked', 403);
}

async function sendMessage(userId, input) {
  const convId = validateUuid(input && input.convId);
  const body = typeof (input && input.body) === 'string' ? input.body.trim() : '';
  const clientId = typeof (input && input.clientId) === 'string' ? input.clientId : '';
  const sharedPostId = input && input.sharedPostId ? String(input.sharedPostId) : null;
  if (body.length > 2000 || (!body && !sharedPostId) || clientId.length > 80 || !clientId) throw problem('bad_request');
  if (sharedPostId && !/^\d{1,19}$/.test(sharedPostId)) throw problem('bad_request');
  checkRate(userId);

  const conversation = await access(convId, userId);
  const { rows: freshRows } = await db.query(
    'SELECT account_status, muted_until, role FROM users WHERE user_id = $1',
    [userId]
  );
  const fresh = freshRows[0];
  if (!fresh || fresh.account_status !== 'active') throw problem('auth_required', 401);
  if (fresh.muted_until && new Date(fresh.muted_until).getTime() > Date.now()) throw problem('muted', 403);

  if (conversation.kind === 'dm') {
    const { rows: peers } = await db.query('SELECT user_id FROM conversation_members WHERE conv_id=$1 AND user_id<>$2', [convId, userId]);
    if (peers[0]) await assertUnblocked(db, userId, peers[0].user_id);
  }
  if (sharedPostId) {
    const { rows: post } = await db.query('SELECT 1 FROM news_posts WHERE id=$1::bigint AND published', [sharedPostId]);
    if (!post.length) throw problem('post_not_found', 404);
  }

  if (fresh.role !== 'admin' && body) {
    const { rows: words } = await db.query('SELECT word FROM banned_words');
    const text = body.toLowerCase();
    if (words.some(({ word }) => new RegExp(`(^|[^a-z0-9])${escapeRegex(word.toLowerCase())}($|[^a-z0-9])`, 'i').test(text))) {
      throw problem('blocked_word', 400);
    }
  }

  const previous = lastMessages.get(userId);
  const fingerprint = `${convId}\u0000${body}\u0000${sharedPostId || ''}`;
  if (previous && previous.fingerprint === fingerprint && Date.now() - previous.at < 8000) throw problem('repeat_spam', 429);

  const { rows } = await db.query(
    `INSERT INTO messages(conv_id, sender_id, body, shared_post_id, client_id)
     VALUES($1, $2, $3, $4::bigint, $5)
     ON CONFLICT(sender_id, client_id) DO NOTHING
     RETURNING message_id, conv_id, sender_id, body, shared_post_id, client_id, created_at`,
    [convId, userId, body, sharedPostId, clientId]
  );
  let message = rows[0];
  if (!message) {
    const { rows: prior } = await db.query(
      'SELECT message_id, conv_id, sender_id, body, shared_post_id, client_id, created_at FROM messages WHERE sender_id=$1 AND client_id=$2',
      [userId, clientId]
    );
    if (!prior[0] || prior[0].conv_id !== convId || prior[0].body !== body || String(prior[0].shared_post_id || '') !== String(sharedPostId || '')) {
      throw problem('client_id_conflict', 409);
    }
    message = prior[0];
    return message;
  }
  await db.query('UPDATE conversations SET last_message_at=$2 WHERE conv_id=$1', [convId, message.created_at]);
  const { rows: sender } = await db.query('SELECT name, username FROM users WHERE user_id=$1', [userId]);
  message = { ...message, senderName: sender[0].name, senderUsername: sender[0].username };
  lastMessages.set(userId, { fingerprint, at: Date.now() });
  const { rows: members } = await db.query(
    `SELECT cm.user_id FROM conversation_members cm
      WHERE cm.conv_id=$1 AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
         WHERE (b.blocker_id=cm.user_id AND b.blocked_id=$2)
            OR (b.blocker_id=$2 AND b.blocked_id=cm.user_id)
      )`,
    [convId, userId]
  );
  for (const member of members) {
    hub.toUser(member.user_id, 'message:new', message);
    if (member.user_id !== userId) hub.toUser(member.user_id, 'unread:changed', { convId });
  }
  return message;
}

async function listConversations(userId) {
  const { rows: accountRows } = await db.query(
    `SELECT role,school_id,grade FROM users WHERE user_id=$1 AND account_status='active'`,
    [userId]
  );
  const account = accountRows[0];
  if (account && account.role === 'student' && account.school_id && account.grade) {
    await db.transaction((client) => afterProfileChange(client, userId, account.school_id, account.grade));
  }
  const { rows } = await db.query(
    `SELECT c.conv_id AS "convId", c.kind, c.name, c.description, c.visibility, c.subject,
            c.owner_id AS "ownerId", c.invite_code AS "inviteCode", c.school_id AS "schoolId",
            c.grade, c.last_message_at AS "lastMessageAt", cm.role, cm.joined_at AS "joinedAt",
            (SELECT count(*)::int FROM messages m
              WHERE m.conv_id=c.conv_id AND m.message_id > coalesce(cm.last_read_id, 0)
                AND m.sender_id <> $1 AND m.deleted_at IS NULL AND m.created_at >= cm.joined_at
                AND NOT EXISTS (
                  SELECT 1 FROM user_blocks b
                   WHERE (b.blocker_id=$1 AND b.blocked_id=m.sender_id)
                      OR (b.blocker_id=m.sender_id AND b.blocked_id=$1)
                )) AS unread,
            (SELECT CASE WHEN m.deleted_at IS NOT NULL THEN 'Message deleted' ELSE left(m.body, 160) END
               FROM messages m WHERE m.conv_id=c.conv_id AND m.created_at >= cm.joined_at
                 AND NOT EXISTS (
                   SELECT 1 FROM user_blocks b
                    WHERE (b.blocker_id=$1 AND b.blocked_id=m.sender_id)
                       OR (b.blocker_id=m.sender_id AND b.blocked_id=$1)
                 )
               ORDER BY m.message_id DESC LIMIT 1) AS preview,
            (SELECT u.name FROM conversation_members peer
               JOIN users u ON u.user_id=peer.user_id
              WHERE peer.conv_id=c.conv_id AND c.kind='dm' AND peer.user_id<>$1 LIMIT 1) AS "peerName",
            (SELECT u.username FROM conversation_members peer
               JOIN users u ON u.user_id=peer.user_id
              WHERE peer.conv_id=c.conv_id AND c.kind='dm' AND peer.user_id<>$1 LIMIT 1) AS "peerUsername"
            ,(SELECT u.user_id FROM conversation_members peer
               JOIN users u ON u.user_id=peer.user_id
              WHERE peer.conv_id=c.conv_id AND c.kind='dm' AND peer.user_id<>$1 LIMIT 1) AS "peerId"
       FROM conversation_members cm JOIN conversations c USING(conv_id)
       JOIN users me ON me.user_id=$1
      WHERE cm.user_id=$1 AND (c.kind <> 'league' OR (c.school_id=me.school_id AND c.grade=me.grade))
        AND NOT (c.kind='dm' AND EXISTS (
          SELECT 1 FROM conversation_members peer JOIN user_blocks b
            ON (b.blocker_id=$1 AND b.blocked_id=peer.user_id)
            OR (b.blocker_id=peer.user_id AND b.blocked_id=$1)
           WHERE peer.conv_id=c.conv_id AND peer.user_id<>$1
        ))
      ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC`,
    [userId]
  );
  return rows;
}

async function messages(userId, convId, before) {
  const c = await access(convId, userId);
  if (before !== undefined && (!/^\d{1,19}$/.test(String(before)) || BigInt(before) > MAX_BIGINT)) throw problem('bad_cursor');
  const limitBefore = before || String(MAX_BIGINT);
  const { rows } = await db.query(
    `SELECT m.message_id AS "messageId", m.conv_id AS "convId", m.sender_id AS "senderId",
            CASE WHEN m.deleted_at IS NULL THEN m.body ELSE NULL END AS body,
            m.shared_post_id AS "sharedPostId", m.client_id AS "clientId", m.created_at AS "createdAt",
            m.deleted_at IS NOT NULL AS deleted,
            u.name AS "senderName", u.username AS "senderUsername",
            n.title AS "postTitle", n.body AS "postBody"
       FROM messages m JOIN users u ON u.user_id=m.sender_id
       LEFT JOIN news_posts n ON n.id=m.shared_post_id
      WHERE m.conv_id=$1 AND m.message_id < $2::bigint AND m.created_at >= $3
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
           WHERE (b.blocker_id=$4 AND b.blocked_id=m.sender_id)
              OR (b.blocker_id=m.sender_id AND b.blocked_id=$4)
        )
      ORDER BY m.message_id DESC LIMIT 50`,
    [convId, limitBefore, c.joined_at, userId]
  );
  return rows.reverse();
}

async function createDm(userId, targetId) {
  validateUuid(targetId);
  if (userId === targetId) throw problem('bad_request');
  return db.transaction(async (client) => {
    const { rows: accountRows } = await client.query('SELECT role FROM users WHERE user_id=$1 AND account_status=\'active\'', [userId]);
    if (!accountRows[0] || accountRows[0].role === 'teacher') throw problem('forbidden', 403);
    const { rows: targetRows } = await client.query('SELECT user_id, name, username, dm_policy, school_id, grade FROM users WHERE user_id=$1 AND account_status=\'active\' AND role <> \'teacher\'', [targetId]);
    const target = targetRows[0];
    if (!target) throw problem('not_found', 404);
    await assertUnblocked(client, userId, targetId);
    if (target.dm_policy === 'shared') {
      const { rows } = await client.query(
        `SELECT 1 FROM conversation_members a JOIN conversation_members b USING(conv_id)
          JOIN conversations c USING(conv_id)
         WHERE a.user_id=$1 AND b.user_id=$2 AND c.kind IN ('group','league') LIMIT 1`,
        [userId, targetId]
      );
      if (!rows.length) throw problem('dm_not_allowed', 403);
    }
    const dmKey = [userId, targetId].sort().join(':');
    const { rows: existing } = await client.query('SELECT conv_id FROM conversations WHERE dm_key=$1', [dmKey]);
    if (existing[0]) return { convId: existing[0].conv_id, created: false };
    const { rows: created } = await client.query(
      `INSERT INTO conversations(kind, dm_key) VALUES('dm',$1)
       ON CONFLICT(dm_key) DO UPDATE SET dm_key=EXCLUDED.dm_key RETURNING conv_id`,
      [dmKey]
    );
    const convId = created[0].conv_id;
    await client.query(`INSERT INTO conversation_members(conv_id,user_id) VALUES($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [convId, userId, targetId]);
    hub.toUser(targetId, 'conv:new', { conversation: { convId, kind: 'dm', peerName: '' } });
    return { convId, created: true };
  });
}

async function createGroup(userId, body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const visibility = body.visibility || 'public';
  const subject = typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim().slice(0, 100) : null;
  if (name.length < 2 || name.length > 80 || description.length > 500 || !['public', 'private'].includes(visibility)) throw problem('bad_request');
  return db.transaction(async (client) => {
    const { rows: userRows } = await client.query('SELECT role FROM users WHERE user_id=$1 AND account_status=\'active\'', [userId]);
    if (!userRows[0]) throw problem('auth_required', 401);
    if (userRows[0].role === 'teacher') throw problem('forbidden', 403);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
    if (userRows[0].role !== 'admin') {
      const { rows } = await client.query('SELECT count(*)::int AS owned FROM conversations WHERE kind=\'group\' AND owner_id=$1', [userId]);
      if (rows[0].owned >= 5) throw problem('group_limit', 409);
    }
    const inviteCode = visibility === 'private' ? crypto.randomBytes(12).toString('base64url') : null;
    const { rows } = await client.query(
      `INSERT INTO conversations(kind,name,description,visibility,subject,owner_id,invite_code)
       VALUES('group',$1,$2,$3,$4,$5,$6)
       RETURNING conv_id AS "convId", kind, name, description, visibility, subject, owner_id AS "ownerId", invite_code AS "inviteCode"`,
      [name, description || null, visibility, subject, userId, inviteCode]
    );
    const conversation = rows[0];
    await client.query(`INSERT INTO conversation_members(conv_id,user_id,role) VALUES($1,$2,'owner')`, [conversation.convId, userId]);
    hub.toUser(userId, 'conv:new', { conversation });
    return conversation;
  });
}

async function joinGroup(userId, convId, inviteCode) {
  validateUuid(convId);
  const { rows: userRows } = await db.query('SELECT role,account_status FROM users WHERE user_id=$1', [userId]);
  if (!userRows[0] || userRows[0].account_status !== 'active') throw problem('auth_required', 401);
  if (userRows[0].role === 'teacher') throw problem('forbidden', 403);
  const { rows } = await db.query('SELECT * FROM conversations WHERE conv_id=$1 AND kind=\'group\'', [convId]);
  const c = rows[0];
  if (!c) throw problem('not_found', 404);
  if (c.visibility === 'private' && (!inviteCode || inviteCode !== c.invite_code)) throw problem('invite_required', 403);
  const { rows: banRows } = await db.query('SELECT until FROM conversation_bans WHERE conv_id=$1 AND user_id=$2', [convId, userId]);
  if (banRows[0] && new Date(banRows[0].until).getTime() > Date.now()) throw problem('rejoin_blocked', 403);
  await db.query('DELETE FROM conversation_bans WHERE conv_id=$1 AND user_id=$2', [convId, userId]);
  const { rows: member } = await db.query(
    `INSERT INTO conversation_members(conv_id,user_id) VALUES($1,$2)
     ON CONFLICT(conv_id,user_id) DO UPDATE SET joined_at=now()
     RETURNING conv_id`,
    [convId, userId]
  );
  hub.toConversation(convId, 'conv:updated', { convId, memberJoined: userId });
  hub.toUser(userId, 'conv:new', { conversation: { convId, kind: 'group', name: c.name } });
  return member[0];
}

async function leaveGroup(userId, convId) {
  const c = await access(convId, userId);
  if (c.kind !== 'group') throw problem('bad_request');
  return db.transaction(async (client) => {
    if (c.role === 'owner') {
      const { rows: next } = await client.query(
        `SELECT user_id FROM conversation_members WHERE conv_id=$1 AND user_id<>$2
          ORDER BY (role='moderator') DESC, joined_at ASC LIMIT 1`,
        [convId, userId]
      );
      if (next[0]) {
        await client.query('UPDATE conversation_members SET role=\'owner\' WHERE conv_id=$1 AND user_id=$2', [convId, next[0].user_id]);
        await client.query('UPDATE conversations SET owner_id=$2 WHERE conv_id=$1', [convId, next[0].user_id]);
        hub.toConversation(convId, 'conv:updated', { convId, ownerId: next[0].user_id });
      } else {
        await client.query('DELETE FROM conversations WHERE conv_id=$1', [convId]);
        hub.toConversation(convId, 'conv:removed', { convId });
        return { deleted: true };
      }
    }
    await client.query('DELETE FROM conversation_members WHERE conv_id=$1 AND user_id=$2', [convId, userId]);
    hub.leaveUserConversation(userId, convId);
    hub.toUser(userId, 'conv:removed', { convId });
    return { left: true };
  });
}

async function updateGroup(userId, convId, body) {
  const c = await access(convId, userId);
  if (c.kind !== 'group' || c.role !== 'owner') throw problem('forbidden', 403);
  const changes = [];
  const values = [];
  const add = (column, value) => { values.push(value); changes.push(`${column}=$${values.length}`); };
  if (Object.hasOwn(body, 'name')) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 80) throw problem('bad_request');
    add('name', body.name.trim());
  }
  if (Object.hasOwn(body, 'description')) {
    if (typeof body.description !== 'string' || body.description.trim().length > 500) throw problem('bad_request');
    add('description', body.description.trim() || null);
  }
  if (Object.hasOwn(body, 'visibility')) {
    if (!['public', 'private'].includes(body.visibility)) throw problem('bad_request');
    add('visibility', body.visibility);
    if (body.visibility === 'private') add('invite_code', crypto.randomBytes(12).toString('base64url'));
    else add('invite_code', null);
  }
  if (Object.hasOwn(body, 'subject')) {
    if (body.subject !== null && (typeof body.subject !== 'string' || body.subject.trim().length > 100)) throw problem('bad_request');
    add('subject', body.subject && body.subject.trim() || null);
  }
  if (!changes.length) throw problem('bad_request');
  values.push(convId);
  const { rows } = await db.query(`UPDATE conversations SET ${changes.join(',')} WHERE conv_id=$${values.length} RETURNING conv_id AS "convId",name,description,visibility,subject,invite_code AS "inviteCode"`, values);
  hub.toConversation(convId, 'conv:updated', { conversation: rows[0] });
  return rows[0];
}

async function deleteMessage(userId, messageId, isAdmin = false) {
  if (!/^\d{1,19}$/.test(String(messageId)) || BigInt(messageId) > MAX_BIGINT) throw problem('bad_id');
  const { rows } = await db.query(
    `SELECT m.message_id, m.conv_id, m.sender_id, cm.role
       FROM messages m LEFT JOIN conversation_members cm ON cm.conv_id=m.conv_id AND cm.user_id=$2
      WHERE m.message_id=$1::bigint`,
    [messageId, userId]
  );
  const m = rows[0];
  if (!m) throw problem('not_found', 404);
  if (!isAdmin && m.sender_id !== userId && !['owner', 'moderator'].includes(m.role)) throw problem('forbidden', 403);
  await db.query('UPDATE messages SET deleted_at=coalesce(deleted_at,now()), deleted_by=$2 WHERE message_id=$1::bigint', [messageId, userId]);
  hub.toConversation(m.conv_id, 'message:deleted', { messageId: String(messageId), convId: m.conv_id });
  return { ok: true };
}

async function report(userId, targetType, targetId, reason) {
  if (!['message', 'post', 'comment', 'user', 'group'].includes(targetType) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) throw problem('bad_request');
  let snapshot = '';
  if (targetType === 'message') {
    if (!/^\d{1,19}$/.test(String(targetId))) throw problem('bad_id');
    const { rows } = await db.query(
      `SELECT m.body,m.sender_id,m.conv_id FROM messages m WHERE m.message_id=$1::bigint AND m.deleted_at IS NULL`,
      [targetId]
    );
    if (!rows[0]) throw problem('not_found', 404);
    await access(rows[0].conv_id, userId);
    snapshot = rows[0].body;
  } else if (targetType === 'post') {
    const { rows } = await db.query('SELECT title,body FROM news_posts WHERE id=$1::bigint AND published', [targetId]);
    if (!rows[0]) throw problem('not_found', 404);
    snapshot = `${rows[0].title}\n${rows[0].body}`;
  } else if (targetType === 'comment') {
    if (!/^\d{1,19}$/.test(String(targetId))) throw problem('bad_id');
    const { rows } = await db.query(
      `SELECT c.body,p.title FROM post_comments c JOIN news_posts p ON p.id=c.post_id
        WHERE c.comment_id=$1::bigint AND p.published`,
      [targetId]
    );
    if (!rows[0]) throw problem('not_found', 404);
    snapshot = `${rows[0].title}\n${rows[0].body}`;
  } else if (targetType === 'user') {
    validateUuid(targetId);
    const { rows } = await db.query('SELECT name,username FROM users WHERE user_id=$1 AND account_status=\'active\'', [targetId]);
    if (!rows[0]) throw problem('not_found', 404);
    const { rows: visible } = await db.query(
      `SELECT 1 FROM conversation_members a JOIN conversation_members b USING(conv_id)
        WHERE a.user_id=$1 AND b.user_id=$2 LIMIT 1`,
      [userId, targetId]
    );
    if (!visible.length) throw problem('not_found', 404);
    snapshot = `${rows[0].name} (@${rows[0].username})`;
  } else {
    validateUuid(targetId);
    const { rows } = await db.query('SELECT name,description FROM conversations WHERE conv_id=$1 AND kind=\'group\' AND visibility=\'public\'', [targetId]);
    if (!rows[0]) throw problem('not_found', 404);
    snapshot = `${rows[0].name}\n${rows[0].description || ''}`;
  }
  const { rows } = await db.query(
    `INSERT INTO chat_reports(reporter_id,target_type,target_id,reason,body_snapshot)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT(reporter_id,target_type,target_id) WHERE status='open' DO NOTHING
     RETURNING report_id`,
    [userId, targetType, String(targetId), reason.trim(), snapshot.slice(0, 5000)]
  );
  if (!rows[0]) throw problem('duplicate_report', 409);
  return { ok: true, id: rows[0].report_id };
}

async function search(userId, rawQuery) {
  const now = Date.now();
  const searches = (searchBuckets.get(userId) || []).filter((timestamp) => now - timestamp < 60000);
  if (searches.length >= 30) throw problem('rate_limited', 429);
  searches.push(now);
  searchBuckets.set(userId, searches);

  const raw = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 80) : '';
  const handleOnly = raw.startsWith('@');
  const q = raw.replace(/^@+/, '').trim();
  if (q.length < 2) throw problem('query_too_short');

  const { rows: users } = await db.query(
    `SELECT user_id AS id, name, username
       FROM users
      WHERE account_status='active' AND user_id<>$1 AND role='student'
        AND username IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
           WHERE (b.blocker_id=$1 AND b.blocked_id=users.user_id)
              OR (b.blocker_id=users.user_id AND b.blocked_id=$1)
        )
        AND (
          position(lower($2) in lower(username))>0
          OR ($3::boolean = false AND position(lower($2) in lower(name))>0)
        )
      ORDER BY
        CASE WHEN lower(username)=lower($2) THEN 0
             WHEN left(lower(username), length($2)) = lower($2) THEN 1
             ELSE 2 END,
        lower(username), lower(name)
      LIMIT 20`,
    [userId, q, handleOnly]
  );
  const { rows: groups } = await db.query(
    `SELECT conv_id AS id,name,description,subject FROM conversations
      WHERE kind='group' AND visibility='public' AND
        (position(lower($1) in lower(name))>0 OR position(lower($1) in lower(coalesce(description,'')))>0)
      ORDER BY name LIMIT 10`,
    [q]
  );
  const { rows: posts } = await db.query(
    `SELECT id,title,left(body,240) AS excerpt FROM news_posts
      WHERE published AND (position(lower($1) in lower(title))>0 OR position(lower($1) in lower(body))>0)
      ORDER BY pinned DESC,announcement DESC,id DESC LIMIT 10`,
    [q]
  );
  return { people: users, groups, posts: posts.map((post) => ({ ...post, id: String(post.id) })) };
}

async function discover(userId, pageValue) {
  const page = Number.parseInt(pageValue, 10) || 1;
  if (page < 1 || page > 1000) throw problem('bad_request');
  const offset = (page - 1) * 10;
  const [groups, trending] = await Promise.all([
    db.query(
      `SELECT c.conv_id AS id,c.name,c.description,c.subject,count(cm.user_id)::int AS members
         FROM conversations c LEFT JOIN conversation_members cm USING(conv_id)
        WHERE c.kind='group' AND c.visibility='public'
        GROUP BY c.conv_id ORDER BY members DESC,c.name ASC,c.conv_id ASC LIMIT 11 OFFSET $1`,
      [offset]
    ),
    db.query(
      `SELECT c.conv_id AS id,c.name,c.description,c.subject,count(m.message_id)::int AS recent_messages,
              max(m.created_at) AS last_activity
         FROM conversations c JOIN messages m USING(conv_id)
        WHERE c.kind='group' AND c.visibility='public' AND m.deleted_at IS NULL
          AND m.created_at >= now() - interval '7 days'
          AND NOT EXISTS (
            SELECT 1 FROM user_blocks b
             WHERE (b.blocker_id=$1 AND b.blocked_id=m.sender_id)
                OR (b.blocker_id=m.sender_id AND b.blocked_id=$1)
          )
        GROUP BY c.conv_id
        ORDER BY recent_messages DESC,last_activity DESC,c.name ASC,c.conv_id ASC LIMIT 11 OFFSET $2`,
      [userId, offset]
    ),
  ]);
  return {
    page,
    groups: groups.rows.slice(0, 10),
    trending: trending.rows.slice(0, 10),
    hasMore: groups.rows.length > 10 || trending.rows.length > 10,
    leagues: await leaderboard(),
  };
}

async function postComments(postId) {
  if (!/^\d{1,19}$/.test(String(postId))) throw problem('bad_id');
  const { rows } = await db.query(
    `SELECT c.comment_id AS id,c.body,c.created_at AS "createdAt",u.name,u.username
       FROM post_comments c JOIN users u USING(user_id) JOIN news_posts p ON p.id=c.post_id
      WHERE c.post_id=$1::bigint AND p.published ORDER BY c.comment_id ASC LIMIT 100`,
    [postId]
  );
  return rows;
}

async function addPostComment(userId, postId, body) {
  if (!/^\d{1,19}$/.test(String(postId)) || typeof body !== 'string' || !body.trim() || body.trim().length > 1000) throw problem('bad_request');
  const { rows } = await db.query(
    `INSERT INTO post_comments(post_id,user_id,body)
     SELECT $1::bigint,$2,$3 WHERE EXISTS(SELECT 1 FROM news_posts WHERE id=$1::bigint AND published)
     RETURNING comment_id AS id,body,created_at AS "createdAt"`,
    [postId, userId, body.trim()]
  );
  if (!rows[0]) throw problem('not_found', 404);
  return rows[0];
}

async function leaderboard() {
  const { rows } = await db.query(
    `SELECT c.conv_id AS "convId", c.name, c.school_id AS "schoolId", c.grade,
            count(DISTINCT u.user_id)::int AS members,
            coalesce(avg((SELECT count(*) FROM jsonb_each_text(u.user_progress) p WHERE p.value='done')),0)::float AS average_done
       FROM conversations c JOIN users u ON u.school_id=c.school_id AND u.grade=c.grade AND u.account_status='active'
      WHERE c.kind='league' GROUP BY c.conv_id
     HAVING count(DISTINCT u.user_id) >= $1
      ORDER BY average_done DESC, members DESC, c.name ASC LIMIT 20`,
    [Math.max(3, Number(process.env.LEAGUE_MIN_MEMBERS) || 3)]
  );
  return rows.map((row, i) => ({ ...row, rank: i + 1, averageDone: Number(row.average_done.toFixed(1)) }));
}

async function listPosts(userId) {
  const { rows } = await db.query(
    `SELECT n.id,n.title,n.body,(n.image_data IS NOT NULL) AS "hasImage",n.pinned,n.announcement,n.created_at AS "createdAt",
            COALESCE(jsonb_object_agg(r.reaction, r.count) FILTER (WHERE r.reaction IS NOT NULL), '{}'::jsonb) AS reactions,
            max(CASE WHEN r.user_reaction=$1 THEN r.user_reaction END) AS "myReaction"
       FROM news_posts n LEFT JOIN (
         SELECT post_id,reaction,count(*)::int AS count,
                max(CASE WHEN user_id=$1 THEN reaction END) AS user_reaction
           FROM post_reactions GROUP BY post_id,reaction
       ) r ON r.post_id=n.id
      WHERE n.published GROUP BY n.id
      ORDER BY n.pinned DESC,n.announcement DESC,n.id DESC LIMIT 50`,
    [userId]
  );
  return rows.map((post) => ({ ...post, id: String(post.id) }));
}

module.exports = {
  problem, validateUuid, access, sendMessage, listConversations, messages, createDm,
  createGroup, joinGroup, leaveGroup, updateGroup, deleteMessage, report, search,
  leaderboard, discover, listPosts, afterProfileChange, REACTIONS, assertUnblocked,
  postComments, addPostComment,
};
