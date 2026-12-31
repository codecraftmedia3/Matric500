'use strict';
require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const auth = require('./auth');
const roadmap = require('./roadmap');
const admin = require('./admin');
const aiRoutes = require('./ai-routes');
const news = require('./news-routes');
const schools = require('./schools');
const chat = require('./chat-routes');
const socialProfiles = require('./profile-routes');
const learningRoutes = require('./learning-routes');
const examRoutes = require('./exam-routes');
const { attachChatSocket } = require('./chat-socket');

/* ---------- fail fast on bad configuration ---------- */
if (!process.env.GOOGLE_CLIENT_ID) console.warn('[config] GOOGLE_CLIENT_ID not set: Google sign-in is disabled');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
  // Google sign-in opens a popup that must talk back to this page.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  // Helmet defaults to a stricter policy. Google specifically requires this
  // policy for local HTTP/localhost testing; production only sends the origin.
  referrerPolicy: {
    policy: process.env.NODE_ENV === 'production'
      ? 'strict-origin-when-cross-origin'
      : 'no-referrer-when-downgrade',
  },
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"],
    // 'unsafe-inline' + cdn.tailwindcss.com are only needed for the in-browser Tailwind build. Compile Tailwind for production and drop both.
    scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com', 'https://accounts.google.com'],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'https:'],
    connectSrc: ["'self'", 'https://accounts.google.com'],
    frameSrc: ["'self'", 'https://accounts.google.com'],
  } },
  }));
  app.use(compression());

  app.use('/api/admin/news', express.json({ limit: '3mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }));
  app.use('/api/auth', rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));
  app.get('/health/live', (req, res) => res.json({ ok: true }));
  app.get('/health/ready', async (req, res) => {
    try { await db.query('SELECT 1'); res.json({ ok: true, database: 'ready' }); }
    catch (err) { res.status(503).json({ ok: false, database: 'unavailable' }); }
  });

  app.use('/api', auth.requireFetchHeader, auth.loadUser, roadmap.entitlements);

  app.use('/api/auth', auth.router);
  app.use('/api', roadmap.router);
  app.use('/api', aiRoutes);
  app.use('/api', learningRoutes);
  app.use('/api', examRoutes.user);
  app.use('/api/admin', examRoutes.admin);
  app.use('/api', schools.public);
  app.use('/api', news.user);
  app.use('/api/socials', chat.user);
  app.use('/api/socials', socialProfiles);
  app.use('/api/admin/chat', chat.admin);
  app.use('/api/admin', schools.admin);
  app.use('/api/admin', news.admin);
  app.use('/api/admin', admin.router);

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  app.get('/admin', auth.loadUser, (req, res) =>
    req.user && req.user.role === 'admin' ? res.sendFile(path.join(__dirname, 'admin.html')) : res.redirect('/'));

  app.get('/socials', auth.loadUser, (req, res) => req.user
    ? res.sendFile(path.join(__dirname, 'socials.html'))
    : res.redirect('/login.html'));
  app.get('/socials.html', auth.loadUser, (req, res) => req.user
    ? res.sendFile(path.join(__dirname, 'socials.html'))
    : res.redirect('/login.html'));

  const PUBLIC = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/app.js': 'app.js',
    '/login': 'login.html',
    '/login.html': 'login.html',
    '/login.js': 'login.js',
    '/assistant.js': 'assistant.js',
    '/socials.css': 'socials.css',
    '/socials.js': 'socials.js',
    '/design-system.css': 'styles/design-system.css',
    '/ai-tutor.js': 'modules/ai-tutor.js',
    '/admin-exams.js': 'admin-exams.js',
  };
  app.get(Object.keys(PUBLIC), (req, res) => res.sendFile(path.join(__dirname, PUBLIC[req.path]), { maxAge: '5m' }));

  app.use((err, req, res, next) => {
    console.error('[error]', err.code || '', err.message);
    const status = err.status || (err.code === 'NO_DB' ? 503 : 500);
    const code = err.code === 'NO_DB' ? 'database_unavailable' : (err.code || 'server_error');
    res.status(status).json({ error: code });
  });
  return app;
}

async function start() {
  try {
    // Database-backed features are not healthy without PostgreSQL. Fail startup
    // instead of serving an app that can only return misleading save failures.
    await db.connectDb(3, 1000);
    const port = Number(process.env.PORT || 3000);
    const app = createApp();
    const server = http.createServer(app);
    const io = new Server(server);
    attachChatSocket(io);
    server.listen(port, () => console.log(`[server] http://localhost:${port}`));
    const stop = () => server.close(() => Promise.resolve(db.close()).then(() => process.exit(0)));
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
  } catch (err) { console.error('[startup]', err.message); process.exit(1); }
}

if (require.main === module) start();

module.exports = { createApp, start };
