# MATRIC500 Repair Deployment Guide

## 1. Install dependencies

```bash
npm ci
```

## 2. Configure environment variables

Set the variables required by the existing deployment. At minimum:

- `NODE_ENV=production`
- `JWT_SECRET` — stable secret with at least 32 characters
- `DATABASE_URL` — PostgreSQL connection string
- `PGSSL=true` when required by the managed PostgreSQL provider
- `GOOGLE_CLIENT_ID` for Google sign-in
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_EMAILS` if admin login/allowlisting is used
- `ALLOWED_ORIGINS` only when the Socket.IO service needs additional trusted origins

Never commit real secrets to the repository. Configure them in the hosting provider's secret/environment settings.

## 3. Apply the database schema

The application currently applies `schema.sql` during `db.connectDb()` startup. The updated schema adds Socials profile columns and relationship tables using idempotent declarations. It also removes the obsolete `user_ai_settings` table and any saved student Gemini credentials. Back up the database first, then deploy to staging and confirm the schema setup succeeds before production rollout.

For a controlled manual check, run the schema against a staging database using the PostgreSQL client:

```bash
psql "$DATABASE_URL" -f schema.sql
```

Do not run against production until the staging migration has been reviewed and verified.

## 4. Deploy

```bash
npm ci
npm start
```

The server now fails startup if it cannot connect to PostgreSQL. This is intentional: a running service should not advertise itself as operational when profile and account writes cannot work.

## 5. Verify health endpoints

- `GET /health/live` — confirms the process is responding.
- `GET /health/ready` — confirms the database is reachable; expects HTTP 200 when ready and HTTP 503 when unavailable.

## 6. Verify the profile flow

1. Sign in with a test account.
2. Open Account settings / Profile.
3. Update the display name, username, grade, school, and stream.
4. Save and confirm the success state appears only after the API responds successfully.
5. Refresh the page and confirm the values persist.
6. Attempt a username already in use and confirm a clear validation message appears.
7. Sign in again with Google and confirm the edited display name remains unchanged.
8. Open Socials and verify its profile API endpoints are available to authenticated student accounts. The dedicated follow/friend/Close Friends UI is not present yet.

## 7. Rollback

The source rollback is to redeploy the previous application version. Do not drop the newly added columns or tables during an application rollback; older code can ignore additional schema objects. Database rollback should be a separately reviewed operation, not an automatic deployment step.

## AI tutor status

The tutor is deliberately disabled. Do not configure Gemini BYOK or request API keys from learners. Keep `/api/ai/chat` returning `503 ai_provider_unavailable` until a provider's current contractual terms have been reviewed for a school education platform likely to be accessed by under-18 students.
