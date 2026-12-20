# Matric500

Matric500 is a Node.js and PostgreSQL study platform for Ethiopian matric students.

## Public and server files

- Front end: `index.html`, `app.js`, `login.html`, `login.js`, `socials.html`, `socials.css`, `socials.js`
- Admin: `admin.html`, `admin.js`
- Server: `server.js`, `auth.js`, `roadmap.js`, `admin.js`, `news-routes.js`, `schools.js`
- Socials: `chat-routes.js`, `chat-service.js`, `chat-socket.js`, `hub.js`
- Database: `db.js`, `schema.sql`

## Run locally

Copy `.env.example` to `.env`, fill in the database and authentication values, then run:

```powershell
npm install
npm start
```

The server creates an HTTP and Socket.IO listener on `PORT` (default `3000`). Socials is available at `/socials`.

## Environment variables

Existing variables include `DATABASE_URL` or the `PGHOST`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE` settings, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_EMAILS`, `PGSSL`, and `PORT`.

Socials also supports:

- `LEAGUE_MIN_MEMBERS` - minimum learners required for an automatic school-and-grade league to appear in the leaderboard (default `3`)
- `ALLOWED_ORIGINS` - optional comma-separated additional origins allowed to open a Socket.IO connection
- `NODE_ENV=production` - enables secure session cookies

## Socials

The standalone `/socials` page provides an official-post feed, direct messages, public and private study groups, school leagues, discovery, reactions, comments, sharing, reports, blocks, unread badges, and settings.

Only administrators can publish official posts. School lists are maintained from the admin page. PostgreSQL stores groups, memberships, messages, reports, moderation settings, schools, and reactions. The database schema is idempotent and is applied at startup.

Socket.IO uses the existing `m500_session` httpOnly cookie. WebSocket connections require same-origin access unless an explicit origin is listed in `ALLOWED_ORIGINS`.

## Deployment

- Render: build with `npm install`, start with `npm start`
- Set `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, and the optional Socials variables in the platform environment
- Run one server instance per deployment. Multi-instance Socket.IO requires a Redis adapter.
