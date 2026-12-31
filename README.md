# Matric500

Matric500 is a Node.js and PostgreSQL study platform for Ethiopian secondary-school learners. This branch applies the MATRIC500 UI concept and adds a persisted lesson reader/notes workflow, learning activity, a server-scored practice-exam module, and a Gemini BYOK AI tutor with server-verified context from the existing curriculum data when launched from a lesson.

## Public and server files

- Front end: `index.html`, `app.js`, `login.html`, `login.js`, `socials.html`, `socials.css`, `socials.js`
- Admin: `admin.html`, `admin.js`
- Server: `server.js`, `auth.js`, `roadmap.js`, `admin.js`, `news-routes.js`, `schools.js`
- Socials: `chat-routes.js`, `chat-service.js`, `chat-socket.js`, `hub.js`
- Database: `db.js`, `schema.sql`
- Learning: `learning-routes.js`, `exam-routes.js`, `modules/ai-tutor.js`, `styles/design-system.css`

## Run locally

Copy `.env.example` to `.env`, fill in the database and authentication values, then run:

```powershell
npm install
npm start
```

The server creates an HTTP and Socket.IO listener on `PORT` (default `3000`). Socials is available at `/socials`. The database must be reachable at startup; `db.connectDb()` applies the idempotent `schema.sql` before accepting traffic.

## Environment variables

Required variables include `DATABASE_URL` or the `PGHOST`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE` settings, `JWT_SECRET`, and `GOOGLE_CLIENT_ID`. Set `BYOK_ENCRYPTION_KEY` to a generated 32-byte (64-character hex) secret before allowing users to save Gemini keys. `GEMINI_MODEL` defaults to `gemini-2.5-flash`. Other existing variables include `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_EMAILS`, `PGSSL`, and `PORT`.

Socials also supports:

- `LEAGUE_MIN_MEMBERS` - minimum learners required for an automatic school-and-grade league to appear in the leaderboard (default `3`)
- `ALLOWED_ORIGINS` - optional comma-separated additional origins allowed to open a Socket.IO connection
- `NODE_ENV=production` - enables secure session cookies

## Socials

The standalone `/socials` page includes an official-post feed, student chat and groups, school leagues, and populated public-group and league discovery. Signup offers a self-declared student or teacher role. Teachers can view the official feed and aggregate league insights; student conversation APIs and chat sockets reject teacher accounts. Only administrators can publish official feed posts.

Google sign-in stores a validated Google profile image URL when one is supplied; Socials falls back to the account's first initial if the image is empty or unavailable. Every account receives a unique lowercase username during Google sign-in or the startup migration. Legacy blank usernames are backfilled from the account email plus a stable user-ID suffix, and the database now enforces `username NOT NULL` plus case-insensitive uniqueness. Students can search other students by `@username` or name. The first username choice during profile completion is allowed; later username changes are limited by the 30-day cooldown. The startup schema maps legacy `user` roles to `student`; schools remain admin-managed and requests for unlisted schools are stored for review.

Known gaps against the full Socials product specification: student following/follower features (including follower-ranked student discovery), teacher verification management, public read-only league previews, and group join approval are not implemented yet. Group removals currently include a seven-day rejoin restriction; confirm this policy before treating it as a product requirement.

Back up an existing PostgreSQL database before deploying schema changes. The migration maps legacy `user` roles to `student`; fresh and upgraded database behavior still needs PostgreSQL integration testing.

Socket.IO uses the existing `m500_session` httpOnly cookie. WebSocket connections require same-origin access unless an explicit origin is listed in `ALLOWED_ORIGINS`. Multi-instance deployments require a Redis adapter.

## New learning, exams and AI modules

The main application now includes a Study Hub, dedicated lesson reader with account-owned notes, activity-based profile summary, exam library/timed multiple-choice runner, and expanded Gemini AI Tutor. Administrators author and publish exams at `/admin`. Correct answers remain server-side. Gemini user keys are stored encrypted using AES-256-GCM; the browser receives only configuration status and a short key hint.

See [`docs/REDESIGN_IMPLEMENTATION.md`](docs/REDESIGN_IMPLEMENTATION.md) for the full route list, schema changes, setup, key-management instructions, deployment, verification steps, and known scope limits. The original design tokens are documented in [`docs/MATRIC500_DESIGN_SYSTEM.md`](docs/MATRIC500_DESIGN_SYSTEM.md).

Run source-level tests with `npm test`. Database, Google OAuth, Gemini, and browser end-to-end checks must still be completed in a staging environment before production release.

## Deployment

- Render: build with `npm install`, start with `npm start`
- Set `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, and the optional Socials variables in the platform environment
- Run one server instance per deployment. Multi-instance Socket.IO requires a Redis adapter.
