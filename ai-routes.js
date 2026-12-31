'use strict';

const express = require('express');
const { requireAuth } = require('./auth');

const router = express.Router();

// The AI tutor is intentionally disabled until Matric500 selects a provider
// whose current terms explicitly permit an education service used by minors.
// Do not collect student API keys or forward student prompts to an unapproved
// external model provider from this route.
router.post('/ai/chat', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.status(503).json({ error: 'ai_provider_unavailable' });
});

module.exports = router;
