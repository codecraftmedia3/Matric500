'use strict';

const { userFromToken, COOKIE } = require('./auth');
const { query } = require('./db');
const chat = require('./chat-service');
const hub = require('./hub');

const typingTimes = new Map();

function originAllowed(origin, host) {
  if (!origin || !host) return false;
  let url;
  try { url = new URL(origin); } catch { return false; }
  if (url.host.toLowerCase() === String(host).toLowerCase()) return true;
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean);
  return allowed.includes(url.origin);
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return null; }
  }
  return null;
}

function attachChatSocket(io) {
  hub.attach(io);
  io.use(async (socket, next) => {
    try {
      if (!originAllowed(socket.handshake.headers.origin, socket.handshake.headers.host)) return next(new Error('origin_not_allowed'));
      const token = cookieValue(socket.handshake.headers.cookie, COOKIE);
      const user = await userFromToken(token);
      if (!user) return next(new Error('auth_required'));
      if (user.role === 'teacher') return next(new Error('forbidden'));
      socket.data.user = user;
      next();
    } catch (err) {
      console.error('[socket] authentication failed:', err.code || err.message);
      next(new Error('auth_required'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.user.user_id;
    socket.join(`user:${userId}`);
    try {
      const { rows } = await query(
        `SELECT c.conv_id FROM conversation_members cm JOIN conversations c USING(conv_id)
          JOIN users u ON u.user_id=cm.user_id
          WHERE cm.user_id=$1 AND (c.kind <> 'league' OR (c.school_id=u.school_id AND c.grade=u.grade))
            AND NOT (c.kind='dm' AND EXISTS (
              SELECT 1 FROM conversation_members peer JOIN user_blocks b
                ON (b.blocker_id=$1 AND b.blocked_id=peer.user_id)
                OR (b.blocker_id=peer.user_id AND b.blocked_id=$1)
               WHERE peer.conv_id=c.conv_id AND peer.user_id<>$1
            ))`,
        [userId]
      );
      for (const row of rows) socket.join(`conv:${row.conv_id}`);
      socket.emit('ready');
    } catch (err) {
      console.error('[socket] room initialization failed:', err.code || err.message);
      socket.disconnect(true);
      return;
    }

    socket.on('conversation:watch', async (input, ack) => {
      try {
        await chat.access(input && input.convId, userId);
        await socket.join(`conv:${input.convId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ error: err.code || 'not_found' });
      }
    });

    socket.on('message:send', async (input, ack) => {
      try {
        const message = await chat.sendMessage(userId, input || {});
        if (typeof ack === 'function') ack({ ok: true, message });
      } catch (err) {
        if (typeof ack === 'function') ack({ error: err.code || 'send_failed' });
      }
    });

    socket.on('typing', async (input) => {
      try {
        const convId = input && input.convId;
        await chat.access(convId, userId);
        const key = `${userId}:${convId}`;
        if (Date.now() - (typingTimes.get(key) || 0) < 1500) return;
        typingTimes.set(key, Date.now());
        const { rows } = await query(
          `SELECT cm.user_id FROM conversation_members cm
            WHERE cm.conv_id=$1 AND cm.user_id<>$2 AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id=cm.user_id AND b.blocked_id=$2)
                  OR (b.blocker_id=$2 AND b.blocked_id=cm.user_id)
            )`,
          [convId, userId]
        );
        for (const member of rows) hub.toUser(member.user_id, 'typing', { convId, userId, name: socket.data.user.name });
      } catch (err) {
        if (!err.status) console.error('[socket] typing event failed:', err.code || err.message);
      }
    });

    socket.on('read', async (input) => {
      try {
        const convId = input && input.convId;
        const messageId = input && String(input.messageId);
        await chat.access(convId, userId);
        if (!/^\d{1,19}$/.test(messageId)) return;
        const { rows } = await query('SELECT 1 FROM messages WHERE message_id=$1::bigint AND conv_id=$2', [messageId, convId]);
        if (!rows[0]) return;
        await query(
          'UPDATE conversation_members SET last_read_id=greatest(coalesce(last_read_id,0),$3::bigint) WHERE conv_id=$1 AND user_id=$2',
          [convId, userId, messageId]
        );
        const { rows: members } = await query(
          `SELECT cm.user_id FROM conversation_members cm
            WHERE cm.conv_id=$1 AND cm.user_id<>$2 AND NOT EXISTS (
              SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id=cm.user_id AND b.blocked_id=$2)
                  OR (b.blocker_id=$2 AND b.blocked_id=cm.user_id)
            )`,
          [convId, userId]
        );
        for (const member of members) hub.toUser(member.user_id, 'read', { convId, userId, messageId });
      } catch (err) {
        if (!err.status) console.error('[socket] read event failed:', err.code || err.message);
      }
    });
  });
}

module.exports = { attachChatSocket, originAllowed };
