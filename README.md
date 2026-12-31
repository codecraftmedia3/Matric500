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

## AI tutor

The study-assistant panel is currently present as a status notice, but model requests are intentionally disabled. Matric500 is an education platform for school students and is likely to be accessed by people under 18. Google's Gemini API Additional Terms state that API users must be 18 or older and that API clients must not be directed to, or likely to be accessed by, under-18s. Google's current Gemini API Additional Terms state these restrictions: [Gemini API age requirements clarification](https://ai.google.dev/gemini-api/terms#age-requirements).

Do not collect student Gemini API keys or turn the Gemini BYOK flow back on. Select an AI provider only after reviewing its current terms for youth-facing education services, data processing, and school use. Keep the feature disabled until that review is complete. The `/api/ai/chat` endpoint returns HTTP 503 with `ai_provider_unavailable`; it does not forward student prompts to an external model. The startup schema drops the obsolete `user_ai_settings` table so previously stored student Gemini credentials are removed.

## Socials

The standalone `/socials` page includes an official-post feed, student chat and groups, school leagues, and populated public-group and league discovery. Signup offers a self-declared student or teacher role. Teachers can view the official feed and aggregate league insights; student conversation APIs and chat sockets reject teacher accounts. Only administrators can publish official feed posts.

Google sign-in stores a validated Google profile image URL when one is supplied; Socials falls back to the account's first initial if the image is empty or unavailable. Every account receives a unique lowercase username during Google sign-in or the startup migration. Legacy blank usernames are backfilled from the account email plus a stable user-ID suffix, and the database now enforces `username NOT NULL` plus case-insensitive uniqueness. Students can search other students by `@username` or name. The first username choice during profile completion is allowed; later username changes are limited by the 30-day cooldown. The startup schema maps legacy `user` roles to `student`; schools remain admin-managed and requests for unlisted schools are stored for review.

Social profile/follow/friend/Close Friends APIs and schema exist in `profile-routes.js`, but the current Socials HTML/JS does not expose the related profile screens or actions; treat them as backend-only until that UI is implemented. Teacher verification management, public read-only league previews, and group join approval are also not implemented. Group removals currently include a seven-day rejoin restriction; confirm this policy before treating it as a product requirement.

Back up an existing PostgreSQL database before deploying schema changes. The migration maps legacy `user` roles to `student`; fresh and upgraded database behavior still needs PostgreSQL integration testing.

Socket.IO uses the existing `m500_session` httpOnly cookie. WebSocket connections require same-origin access unless an explicit origin is listed in `ALLOWED_ORIGINS`. Multi-instance deployments require a Redis adapter.

## Deployment

- Render: build with `npm install`, start with `npm start`
- Set `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, and the optional Socials variables in the platform environment
- Run one server instance per deployment. Multi-instance Socket.IO requires a Redis adapter.
