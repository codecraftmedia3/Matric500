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

The standalone `/socials` page includes an official-post feed, student chat and groups, school leagues, and populated public-group and league discovery. Signup offers a self-declared student or teacher role. Teachers can view the official feed and aggregate league insights; student conversation APIs and chat sockets reject teacher accounts. Only administrators can publish official feed posts.

Google sign-in stores a validated Google profile image URL when one is supplied; Socials falls back to the account's first initial if the image is empty or unavailable. Every account receives a unique lowercase username during Google sign-in or the startup migration. Legacy blank usernames are backfilled from the account email plus a stable user-ID suffix, and the database now enforces `username NOT NULL` plus case-insensitive uniqueness. Students can search other students by `@username` or name. Users can change their username whenever they need to, subject to format, reserved-name, uniqueness, and short request-rate limits. The startup schema maps legacy `user` roles to `student`; schools remain admin-managed and requests for unlisted schools are stored for review.

Known gaps against the full Socials product specification: student following/follower features (including follower-ranked student discovery), teacher verification management, public read-only league previews, and group join approval are not implemented yet. Group removals currently include a seven-day rejoin restriction; confirm this policy before treating it as a product requirement.

Back up an existing PostgreSQL database before deploying schema changes. The migration maps legacy `user` roles to `student`; fresh and upgraded database behavior still needs PostgreSQL integration testing.

Socket.IO uses the existing `m500_session` httpOnly cookie. WebSocket connections require same-origin access unless an explicit origin is listed in `ALLOWED_ORIGINS`. Multi-instance deployments require a Redis adapter.

## Deployment

- Render: build with `npm install`, start with `npm start`
- Set `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, and the optional Socials variables in the platform environment
- Run one server instance per deployment. Multi-instance Socket.IO requires a Redis adapter.
