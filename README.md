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

The standalone `/socials` page includes an official-post feed, student chat and groups, school leagues, public-group discovery, and student profiles with public/private visibility, independent follow requests, mutual friend requests, and a private Close Friends list. Signup offers a self-declared student or teacher role. Teachers can view the official feed and aggregate league insights; student conversation APIs and chat sockets reject teacher accounts. Only administrators can publish official feed posts.

Student and teacher profiles require a unique lowercase username. The server enforces username uniqueness and a 30-day change cooldown. The startup schema maps legacy `user` roles to `student`, and no longer fabricates usernames or adds unapproved schools from free-text profile entries. Schools remain admin-managed; requests for unlisted schools are stored for review.

Known gaps: profile photo and cover photo are currently set using HTTPS image URLs rather than direct file uploads; persisted in-app notifications for relationship events are not implemented; private groups use invitation codes rather than a separate join-approval queue; teacher verification management and public read-only league previews are not implemented. Group removals currently include a seven-day rejoin restriction; confirm this policy before treating it as a product requirement. The student league leaderboard ranks members by the existing count of roadmap entries whose stored value is `done`; it does not use exam marks or grade as a score.

The schema is extended idempotently in `schema.sql`; this repository does not contain the numbered `migrate.js` migration runner referenced in the original implementation brief. Back up an existing PostgreSQL database before deploying schema changes. The migration maps legacy `user` roles to `student`; fresh and upgraded database behavior still needs PostgreSQL integration testing.

Socket.IO uses the existing `m500_session` httpOnly cookie. WebSocket connections require same-origin access unless an explicit origin is listed in `ALLOWED_ORIGINS`. Multi-instance deployments require a Redis adapter.

## Deployment

- Render: build with `npm install`, start with `npm start`
- Set `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, and the optional Socials variables in the platform environment
- Run one server instance per deployment. Multi-instance Socket.IO requires a Redis adapter.

## Profile and relationship behavior

- `/socials#/profile` is the Socials profile workspace. Bio, avatar URL, cover URL, and public/private visibility are stored on the existing `users` record and are also exposed to the main app's profile summary.
- Avatar and cover images are currently referenced by HTTPS URL; direct media upload is not part of this update.
- Follow relationships are directional. Public profiles accept follows immediately; private profiles create pending requests that the owner can approve or decline.
- Friend requests are separate from follows. An accepted request creates one mutual friendship record for both participants.
- Close Friends is a private, manually maintained list restricted to accepted friends. It does not grant additional access.
- The Leagues page ranks students within their school-and-grade league by the existing roadmap metric: the count of `user_progress` entries whose value is `done`.

Run `npm run check` for JavaScript syntax checks and `node --test static-checks.test.js` for dependency-free Socials structure checks. The full `npm test` suite requires `npm ci` first.
