'use strict';
const express = require('express');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const crypto = require('crypto');
const { query, transaction } = require('./db');
const { reserveUsername } = require('./username');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured with at least 32 characters in production.');
  }
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('[config] JWT_SECRET missing/short: using a temporary development secret (logins reset on restart). Set JWT_SECRET in .env');
}
const COOKIE = 'm500_session';
const isProd = process.env.NODE_ENV === 'production';
const google = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const adminEmails = new Set((process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

const cookieOpts = { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/', maxAge: 7 * 24 * 3600 * 1000 };
const sign = (u) => jwt.sign({ sub: u.user_id, tv: u.token_version }, process.env.JWT_SECRET, { expiresIn: '7d' });
const safeGoogleAvatar = (value) => {
  if (typeof value !== 'string' || value.length > 1200) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'googleusercontent.com' || url.hostname.endsWith('.googleusercontent.com')) ? url.href : null;
  } catch { return null; }
};

/** Optional auth: attaches req.user when the session is valid. Banned users are refused everywhere. */
async function loadUser(req, res, next) {
  req.user = null;
  const token = req.cookies[COOKIE];
  if (!token) return next();
  try {
    const p = jwt.verify(token, process.env.JWT_SECRET);
    const { rows } = await query('SELECT * FROM users WHERE user_id = $1', [p.sub]);
    const u = rows[0];
    if (!u || u.token_version !== p.tv) { res.clearCookie(COOKIE); return next(); } // revoked or deleted
    if (u.account_status === 'banned') { res.clearCookie(COOKIE); return res.status(403).json({ error: 'account_banned' }); }
    req.user = u;
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') res.clearCookie(COOKIE);
    else {
      console.error('[auth] session lookup failed:', err.code || err.message);
      return next(err);
    }
    req.user = null; next();
  }
}

const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'auth_required' }));
const requireAdmin = (req, res, next) =>
  !req.user ? res.status(401).json({ error: 'auth_required' })
  : req.user.role !== 'admin' ? res.status(403).json({ error: 'forbidden' }) : next();
const requireNotTeacher = (req, res, next) =>
  !req.user ? res.status(401).json({ error: 'auth_required' })
  : req.user.role === 'teacher' ? res.status(403).json({ error: 'forbidden' }) : next();
/** Cheap CSRF defence: browsers can't add this header cross-site without a CORS preflight we never allow. */
const requireFetchHeader = (req, res, next) =>
  ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-Requested-With') === 'fetch' ? next() : res.status(403).json({ error: 'csrf' });

async function userFromToken(token) {
  if (typeof token !== 'string' || !token) return null;
  let payload;
  try { payload = jwt.verify(token, process.env.JWT_SECRET); }
  catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') return null;
    throw err;
  }
  const { rows } = await query('SELECT * FROM users WHERE user_id = $1', [payload.sub]);
  const user = rows[0];
  return user && user.token_version === payload.tv && user.account_status !== 'banned' ? user : null;
}

const router = express.Router();

router.post('/google', async (req, res, next) => {
  try {
    const credential = req.body && req.body.credential;
    if (typeof credential !== 'string' || credential.length > 8192) return res.status(400).json({ error: 'bad_request' });
    const requestedRole = req.body && req.body.role;
    if (!['student', 'teacher'].includes(requestedRole)) return res.status(400).json({ error: 'bad_request' });
    if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'google_not_configured' });

    let payload;
    try {
      payload = (await google.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID })).getPayload();
    } catch (verifyError) {
      // Diagnostic metadata only. Never log the credential or decoded token.
      console.warn('[auth] Google ID token verification failed:', {
        name: verifyError && verifyError.name || 'Error',
        code: verifyError && verifyError.code || null,
        status: verifyError && verifyError.response && verifyError.response.status || null,
      });
      return res.status(401).json({ error: 'invalid_google_token' });
    }
    if (!payload || !payload.sub || !payload.email || !payload.email_verified) {
      return res.status(401).json({ error: 'email_not_verified' });
    }

    const email = String(payload.email).trim().toLowerCase();
    const displayName = String(payload.name || email.split('@')[0]).trim().slice(0, 80) || 'Student';
    const isAdmin = adminEmails.has(email);
    const avatarUrl = safeGoogleAvatar(payload.picture);

    // Retry once on a username/email uniqueness race. The transaction also links an
    // older verified-email account whose Google subject changed, instead of failing
    // with a generic email_in_use response.
    let user;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        user = await transaction(async (client) => {
          const byGoogle = await client.query(
            'SELECT * FROM users WHERE google_id=$1 FOR UPDATE', [payload.sub]
          );
          let current = byGoogle.rows[0];

          if (!current) {
            const byEmail = await client.query(
              'SELECT * FROM users WHERE lower(email)=lower($1) FOR UPDATE', [email]
            );
            current = byEmail.rows[0] || null;
          }

          if (current) {
            if (current.account_status === 'banned') throw Object.assign(new Error('account_banned'), { code: 'ACCOUNT_BANNED' });
            const username = current.username || await reserveUsername(client, displayName, email, payload.sub);
            const updated = await client.query(
              `UPDATE users
                  SET name=COALESCE(NULLIF(name,''),$2), email=$3, google_id=$4, username=coalesce(username,$5),
                      avatar_url=coalesce($7,avatar_url), last_login_at=now(),
                      role=CASE WHEN $6 THEN 'admin' ELSE role END,
                      updated_at=now()
                WHERE user_id=$1 RETURNING *`,
              [current.user_id, displayName, email, payload.sub, username, isAdmin, avatarUrl]
            );
            return updated.rows[0];
          }

          const username = await reserveUsername(client, displayName, email, payload.sub);
          const created = await client.query(
            `INSERT INTO users (name,email,google_id,username,avatar_url,role,last_login_at)
             VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING *`,
            [displayName, email, payload.sub, username, avatarUrl, isAdmin ? 'admin' : requestedRole]
          );
          return created.rows[0];
        });
        break;
      } catch (err) {
        if (attempt === 0 && err.code === '23505') continue;
        throw err;
      }
    }

    if (!user) return res.status(503).json({ error: 'account_setup_failed' });
    if (user.account_status === 'banned') return res.status(403).json({ error: 'account_banned' });
    res.cookie(COOKIE, sign(user), cookieOpts).json({ ok: true, username: user.username });
  } catch (err) {
    if (err.code === 'ACCOUNT_BANNED') return res.status(403).json({ error: 'account_banned' });
    if (err.code === '23505' && err.constraint === 'users_email_lower_idx') return res.status(409).json({ error: 'email_in_use' });
    if (err.code === 'NO_DB') return res.status(503).json({ error: 'database_unavailable' });
    if (err.code === 'USERNAME_ALLOCATION_FAILED') return res.status(503).json({ error: 'account_setup_failed' });
    next(err);
  }
});

const safeEq = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

/** Admin sign-in with ADMIN_EMAIL / ADMIN_PASSWORD from .env (no Google needed). */
router.post('/admin-login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const AE = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(), AP = process.env.ADMIN_PASSWORD || '';
    if (!AE || !AP) return res.status(503).json({ error: 'admin_login_not_configured' });
    if (typeof email !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'bad_request' });
    if (!(safeEq(email.trim().toLowerCase(), AE) & safeEq(password, AP))) return res.status(401).json({ error: 'invalid_credentials' });
    const user = await transaction(async (client) => {
      const { rows: existing } = await client.query('SELECT * FROM users WHERE lower(email)=lower($1) FOR UPDATE', [AE]);
      if (existing[0]) {
        if (existing[0].account_status === 'banned') throw Object.assign(new Error('account_banned'), { code: 'ACCOUNT_BANNED' });
        const username = existing[0].username || await reserveUsername(client, 'Admin', AE, existing[0].google_id);
        const { rows } = await client.query(
          `UPDATE users SET role='admin',username=coalesce(username,$2),last_login_at=now(),updated_at=now()
            WHERE user_id=$1 RETURNING *`,
          [existing[0].user_id, username]
        );
        return rows[0];
      }
      const username = await reserveUsername(client, 'Admin', AE, 'local:' + AE);
      const { rows } = await client.query(
        `INSERT INTO users (name,email,google_id,username,role,last_login_at)
         VALUES ('Admin',$1,$2,$3,'admin',now()) RETURNING *`,
        [AE, 'local:' + AE, username]
      );
      return rows[0];
    });
    if (user.account_status === 'banned') return res.status(403).json({ error: 'account_banned' });
    res.cookie(COOKIE, sign(user), cookieOpts).json({ ok: true, admin: true });
  } catch (err) {
    if (err.code === 'ACCOUNT_BANNED') return res.status(403).json({ error: 'account_banned' });
    if (err.code === 'NO_DB') return res.status(503).json({ error: 'database_unavailable' });
    if (err.code === 'USERNAME_ALLOCATION_FAILED') return res.status(503).json({ error: 'account_setup_failed' });
    next(err);
  }
});

router.post('/logout', (req, res) => res.clearCookie(COOKIE).json({ ok: true }));

module.exports = { router, loadUser, requireAuth, requireAdmin, requireNotTeacher, requireFetchHeader, COOKIE, sign, userFromToken, safeGoogleAvatar };
