'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { transaction } = require('./db');
const { requireAuth } = require('./auth');
const { updateUsernameInTransaction } = require('./username-service');

const router = express.Router();

// The general /api IP limiter remains active as well. This second limiter
// prevents one authenticated account from rapidly cycling username attempts.
const usernameAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.user_id),
  handler: (req, res) => res.status(429).json({ error: 'username_rate_limited' }),
});

router.patch('/username', requireAuth, usernameAttemptLimiter, async (req, res, next) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some((key) => key !== 'username') ||
        !Object.prototype.hasOwnProperty.call(body, 'username')) {
      return res.status(400).json({ error: 'bad_request' });
    }

    const result = await transaction((client) =>
      updateUsernameInTransaction(client, req.user.user_id, body.username)
    );
    res.json({ ok: true, ...result });
  } catch (err) {
    if (['bad_username', 'reserved_username', 'username_taken', 'auth_required'].includes(err.code)) {
      const payload = { error: err.code };
      return res.status(err.status || 400).json(payload);
    }
    next(err);
  }
});

module.exports = router;
