---
title: Matric500 Backend Architecture and Hosting Research
scope: Backend only
status: Confirmed findings and implementation recommendations
---

# Matric500 Backend Architecture and Hosting Research

## Executive Summary

- **Critical/launch blocker:** the relationship/profile implementation is not wired into `server.js`, and its referenced PostgreSQL tables/columns are absent from `schema.sql`. The `/api/me` and `/api/profiles/:id` family will not work on a fresh or migrated deployment: `profile-routes.js` is neither imported nor mounted, and `schema.sql` contains no `social_follows`, `social_friend_requests`, `social_close_friends`, `bio`, `cover_url`, or `profile_visibility` declarations. Evidence: `server.js:6-17,48-58`; `schema.sql:1-213`; `profile-routes.js:1-79`; `static-checks.test.js:9-43`.
- **High:** startup can begin listening without PostgreSQL. `server.js:106-114` catches `db.connectDb(...)` and explicitly starts an HTTP server with database-backed login/admin/chat disabled. There is no `/health`, `/healthz`, or readiness endpoint to prevent traffic or expose that degraded state; `server.js:48-58,106-114` only registers API fallback and static routes.
- **High:** local admin login and Google/profile authentication can generate or accept risky configuration in some deployment states. `auth.js:9-19` creates a temporary in-process JWT secret when `JWT_SECRET` is missing or short, invalidating sessions on restart. The Render manifest generates `JWT_SECRET`, but `render.yaml:10-20` does not declare `ANTHROPIC_API_KEY`, `PGSSL_REJECT_UNAUTHORIZED`, or `ALLOWED_ORIGINS`. See Environment and Hosting.
- **Medium:** schema startup is coupled to application boot and mutates legacy data. `db.js:50-61` reads and executes the full `schema.sql` on every process start. It handles some migrations, but there is no migration history/checksum/rollback; `schema.sql:1-213` mixes schema creation, constraints, backfills, and data updates.
- **Medium:** several no-acknowledge in-memory controls (`chat-service.js:17-20,22-38,524-529`) do not scale across Render instances and reset on process restart. README notes the Redis requirement for Socket.IO only at `README.md:43-44,53-54`, but this does not cover chat rate buckets, repeat/spam buckets, or search buckets.
- **Medium:** current tests are inconsistent with source. After restoring dependencies, `npm test` reports 10 passing and 4 failing tests: stale admin-login/mock assumptions plus three static checks exposing missing profile schema/routes/UI artifacts. This is a confirmed repository state, not a production runtime result.

## Architecture and Request Flow

### Runtime

- Node.js 18+ Express 4 HTTP server: `package.json:6-23`; `server.js:1-18,105-114`.
- HTTP and Socket.IO share the same Node `http.Server`; `server.js:107-110`.
- PostgreSQL is accessed through a `pg.Pool`; `db.js:1-12,27-50`.
- Static frontend files are served directly from the repository root; `server.js:66-91`.
- Redis is not configured or supplied. `README.md:43-44,53-54` explicitly states Redis is required for multi-instance Socket.IO; `hub.js:1-23` is a process-local adapter boundary.

### Route Mount Map

| Area | Base mount | Evidence |
|---|---|---|
| Auth | `/api/auth` | `server.js:49-58`; `auth.js:74-206` |
| Roadmap/content/profile progress | `/api` | `server.js:50`; `roadmap.js:149-274` |
| AI | `/api` | `server.js:51`; `ai-routes.js:16-51` |
| Schools/public | `/api` | `server.js:52`; `schools.js:47-151` |
| News/user | `/api` | `server.js:53`; `news-routes.js:36-192` |
| Social chat/user | `/api/socials` | `server.js:54`; `chat-routes.js:28-317` |
| Social chat/admin | `/api/admin/chat` | `server.js:55`; `chat-routes.js:232-317` |
| Schools/admin | `/api/admin` | `server.js:56`; `schools.js:47-151` |
| News/admin | `/api/admin` | `server.js:57`; `news-routes.js:84-192` |
| Admin users/stats | `/api/admin` | `server.js:58`; `admin.js:12-99` |
| Profile/follows/friends | **No mount** | `profile-routes.js:1-79`; absent from `server.js:6-17,48-58` |

## Confirmed API and Authorization Findings

### Authentication and session handling

- Google login verifies an ID token and its audience, requires `email_verified`, maps an account by Google subject or lowercased email, and creates an account in a database transaction: `auth.js:74-152`.
- The login cookie is named `m500_session`, `httpOnly`, `sameSite=lax`, 7-day, and `secure` only in production: `auth.js:13-20`.
- `loadUser` verifies JWT signature/expiry, reloads the current database user, checks `token_version`, and rejects banned users: `auth.js:25-46`.
- Mutating API calls require `X-Requested-With: fetch`, while GET/HEAD/OPTIONS do not: `auth.js:54-56`. It is mounted for all `/api` routes after JSON parsing: `server.js:45-49`.
- Admin access is role-based: `auth.js:49-53`; it is applied to admin routers: `admin.js:9-10`, `news-routes.js:82-84`, `schools.js:7-8`, `chat-routes.js:25-26`.
- Admin logout and login: `POST /api/auth/logout`, `POST /api/auth/admin-login`; `auth.js:167-204`.
- **Recommendation:** when any local admin credential is enabled in production, require a one-time environment hash/long secret or rotateable credential; never rely on an environment password alone. Use Argon2id/bcrypt for local credentials if supported by product requirements.
- **Recommendation:** add explicit JWT issuer/audience and key separation if the service gains multiple auth surfaces. This is not currently confirmed exploitable, but is a hardening improvement.

### CSRF, CORS, and headers

- Helmet is enabled with CSP, cross-origin opener policy, referrer policy, and `x-powered-by` disabled: `server.js:22-42`.
- Helmet's CSP deliberately allows `'unsafe-inline'` and `cdn.tailwindcss.com`; `server.js:30-40` explicitly says to compile Tailwind in production. CSP is consequently weaker than it could be.
- No `cors` middleware is used. The API is intended as same-origin. Socket.IO uses a strict origin check: same `Origin` host or exact `ALLOWED_ORIGINS` entry: `chat-socket.js:10-16,29-33`.
- The custom fetch-header is cheap CSRF mitigation, but browser cross-site requests may not send it and no double-submit token or Origin allowlist is used for HTTP mutations: `auth.js:54-56`. For same-origin HTML SPA use, this is a reasonable defense but should be replaced/augmented if third-party embedded use is introduced.

### Major endpoints

- Google/admin auth: `/api/auth/google`, `/api/auth/admin-login`, `/api/auth/logout`: `auth.js:74-204`.
- Roadmap/config/profile/progress: `/api/config`, `/api/roadmap`, `/api/content/:id`, `/api/profile`, `/api/progress`, `/api/subjects/:key/grades/:grade`: `roadmap.js:149-274`.
- AI: `POST /api/ai/chat`: `ai-routes.js:16-51`.
- Schools: `GET /api/schools`; admin CRUD/list at `/api/admin/schools` and `/api/admin/school-requests`: `schools.js:47-151`.
- News: `GET /api/news`, `GET /api/news/:id/image`, admin `/api/admin/news` and `/api/admin/news/:id`: `news-routes.js:36-192`.
- Social chat: `/api/socials/posts`, `/api/socials/conversations...`, blocks, reports, settings and discover/search; exact route list: `chat-routes.js:28-317`.
- Social admin: `/api/admin/chat/reports`, `/api/admin/chat/groups`, `/api/admin/chat/banned-words`, `/api/admin/chat/messages/:id`: `chat-routes.js:232-317`.
- Admin: `/api/admin/stats`, `/api/admin/users`, `/api/admin/users/:id/progress`, `/api/admin/users/:id/ban`, `/api/admin/users/:id/reset-tokens`: `admin.js:12-99`.
- Profile relations: declared in source as `/api/me`, `/api/profiles/:id`, `/api/friend-requests`, `/api/close-friends/:id`, and follow/friend routes, but currently not mounted: `profile-routes.js:25-79`; `server.js:48-58`.

## Validation, Limits, and Errors

- Global JSON limit is `100kb`; news/admin news has a separate `3mb` parser; `server.js:43-45`.
- News post max title 120, body 4000; image 1.5 MB; accepted MIME types and magic-byte/signature checks: `news-routes.js:7-31,103-123`.
- Chat message body 2000 characters; one client id ≤80, shared posts allowed; `chat-service.js:112-126`; DB constraint also limits body to 2000 and rejects empty body unless a shared post exists: `schema.sql:147-160`.
- AI sends up to 10 prior messages, each 1000 characters, maximum 600 output tokens, 10-minute/20-request per-user limiter: `ai-routes.js:16-25,27-47`.
- Global API limit is 120 requests/minute/IP; auth limit is 30 requests/15 minutes/IP: `server.js:46-47`. Both are process memory and behind `trust proxy 1`.
- Social chat sends use a 10-token bucket replenishing at 1.5 seconds/token: `chat-service.js:22-38,112-126`; search has 30/minute per user: `chat-service.js:524-529`. These are process-local.
- Most route errors are `{ error: code }` and global fallback is `500: { error: err.code || 'server_error' }`: `server.js:97-101`.
- **Confirmed gap:** profile fields and relationship operations validate lengths and safe URLs in `profile-routes.js:9-29`, but routes are not mounted. This gap is also reflected by the static tests at `static-checks.test.js:9-43`.

## Data and Schema

### Confirmed schema

- Core tables: `users`, `admin_audit`, `news_posts`, `schools`, `school_requests`, `conversations`, `conversation_members`, `conversation_bans`, `messages`, `user_blocks`, `chat_reports`, `banned_words`, `post_reactions`, `post_comments`, `moderation_audit`: `schema.sql:4-213`.
- Constraints include role/status/subscription enums, grade 9-12, stream values, lowercased unique emails and usernames, bounded text, and useful indexes: `schema.sql:4-34,64-85,106-163,194-213`.
- Useful indexes include users, schools, conversation/member, message pagination, comment, news pinning, and report queues: `schema.sql:34-56,93-163,171-213`.
- Parameterized SQL is used broadly, so no broad SQL-injection pattern was confirmed. Dynamic news updates build column names only from allowlisted request fields: `news-routes.js:129-181`.

### Critical missing profile schema

`profile-routes.js` reads/writes `bio`, `cover_url`, `avatar_url`, `profile_visibility` and queries `social_follows`, `social_friend_requests`, and `social_close_friends`; `profile-routes.js:9-79`. None exist in `schema.sql:1-213`. `static-checks.test.js:9-16,30-43` expects these declarations and currently fails.

**Implementation guidance:**
1. Add `bio text`, `cover_url text`, `profile_visibility text CHECK IN ('public','private')`, and defaults to `users`.
2. Add PK/unique constraints and status checks for follows, friend requests, and close-friends tables.
3. Mount `profile-routes.js` in `server.js` at an approved authenticated base (for example `/api`) before the 404 fallback.
4. Use integration tests with PostgreSQL for create/update/list/private-profile/friend-request behavior.

### Data and performance concerns

- `SELECT * FROM users` on every request/session is used by `loadUser`; it returns sensitive fields to the application and may include password-like or future secret columns. `auth.js:25-46`. **Recommendation:** select only fields needed for auth and authorization.
- Conversation list uses several correlated subqueries and block checks for unread/preview/peers: `chat-service.js:198-240`. This can degrade as message volume grows; add an indexed read-model or use aggregate joins.
- Message pagination is bounded to 50 and uses `(conv_id, message_id DESC)`, matching the query: `chat-service.js:245-263`; `schema.sql:147-149`.
- Search, discovery, and leaderboard use `position(...)` and JSONB/progress scans that are not likely to use normal indexes: `chat-service.js:529-610`; `admin.js:12-45`. **Recommendation:** add trigram/full-text indexes or search tables for data beyond small test scale, and evaluate `EXPLAIN (ANALYZE, BUFFERS)` for these queries.
- Discover uses offset pagination and fetches 11 items to derive `hasMore`: `chat-service.js:590-610`. Deep offsets degrade.
- News pagination is keyset by `id` and fetches `limit+1`: `news-routes.js:36-62`. This is preferable and retained.
- News images are stored in PostgreSQL `bytea`: `schema.sql:43-54`; `news-routes.js:7-31,64-72`. This scales poorly for large payload volume. **Recommendation:** use object storage/CDN for production and retain metadata only, while preserving the 1.5 MB limit and MIME validation.

## Storage and Reliability

- News images are database storage, not external object storage. Confirmed: `schema.sql:43-54`, `news-routes.js:64-72,103-181`.
- Socket state and hub events are in process memory: `hub.js:1-23`; chat maps are in process memory: `chat-service.js:17-20,524-529`.
- Transactions protect auth account updates and several chat/news moderation operations: `db.js:30-48`; examples include `auth.js:98-143`, `schools.js:115-143`, `chat-routes.js:246-269`.
- Startup retries PostgreSQL three times with a 1-second base delay: `server.js:106`; `db.connectDb(3,1000)` and `db.js:27-48`. It also executes `schema.sql` and marks DB readiness only after that succeeds.
- **Reliability defect:** if DB connection/schema setup fails, startup proceeds without a DB and `createApp()` starts. A load balancer will receive healthy traffic until an application-level request returns an error. Fix with `/health/live` and `/health/ready`, and only start listening (or mark ready) after DB success, unless explicit degraded static mode is intentional.
- Graceful shutdown handles `SIGTERM/SIGINT`, closes HTTP and PostgreSQL pool: `server.js:112-114`.
- No request timeouts on outbound Anthropic `fetch`; `ai-routes.js:27-47`. **Recommendation:** use an abort/timeout (for example 15-30 seconds), include user-visible retry guidance, and add provider retry only for retryable failures.
- No outbound timeouts or cancellation around PostgreSQL are defined beyond pool connection timeout (5 seconds); `db.js:6-11`.
- One server instance is documented: `README.md:53-54`. Scaling to one instance avoids split Socket.IO state, but remains a single-instance availability risk.

## Security

### Confirmed strengths

- Google ID tokens are verified against configured audience and `email_verified` is checked: `auth.js:74-95`.
- Google avatar URLs are restricted to HTTPS Google user-content hosts: `auth.js:20-23`.
- JWT is signed, expires after 7 days, and includes `token_version`; ban/reset operations bump it: `auth.js:19-20,88-99`; `admin.js:71-94`.
- Password comparison for local admin login uses SHA-256 digest plus `timingSafeEqual`, rather than direct string comparison: `auth.js:164-173`.
- The chat/news implementation uses parameterized queries for user-provided values and checks many resource access/role constraints.
- News image type is allowlisted and signature-verified: `news-routes.js:7-31`.
- Public profile data is explicitly redacted in `profile-routes.js:36-43`, but this route is currently not mounted and schema is missing.

### Risks and recommendations

1. **High – profile feature launch blocker:** missing mount/tables as described above.
2. **High – degraded startup:** app listens when database is unavailable. Implement readiness and fail startup or serve a clearly degraded static-only mode. `server.js:106-114`.
3. **High – secrets/config:** `.env.example` is a template with placeholder credentials and no production-vault integration; `render.yaml:10-20` does not declare Anthropic or allowed origins. Ensure Render secrets are set, and never import `.env.example` as-is.
4. **Medium – temporary JWT secret:** missing/short `JWT_SECRET` auto-generates a runtime secret. This is safe for availability but unacceptable as the sole production behavior because it resets all sessions on restart and can diverge across instances. Render generates the secret; still add fail-fast in production: `auth.js:9-13`.
5. **Medium – in-memory rate limits:** global, auth, AI, chat-send, repeat, and search limits are process-local. An attacker or high-volume traffic can exceed one instance or bypass a limit after restart/load rebalance. Use Redis-backed or database-backed limits for multi-instance/long-lived controls.
6. **Medium – Socket.IO origin:** exact origin and host checks are strong, but `ALLOWED_ORIGINS` is not set in `render.yaml`. This is not an issue for same-origin, but cross-origin deployments require both explicit origins and validation.
7. **Medium – admin credential exposure:** `ADMIN_PASSWORD` is an environment secret and `ADMIN_LOGIN` is always tied to a single account; `auth.js:167-194`. Add MFA/SSO or remove local admin login after migration to Google `ADMIN_EMAILS`.
8. **Low/medium – CSP:** remove `'unsafe-inline'` and `cdn.tailwindcss.com` after compiling Tailwind and moving inline scripts/styles to files or nonce-based CSP: `server.js:30-40`.
9. **Medium – dependency audit:** `npm audit --omit=dev --json` found 2 moderate production findings, both under transitive `uuid`/`gaxios` and fixable (`uuid <11.1.1`; fix available). This is confirmed by the current dependency tree. Run `npm update uuid gaxios`/the package-manager fix and test Google auth.
10. **Uncertain – AI prompt/PII policy:** context is declared but not visibly used in the Anthropic request body; `ai-routes.js:17-38`. Confirm whether analytics/logging retains messages before adding retention controls. No AI payload logging was found in source.

## Environment and Render Hosting

### `render.yaml`

- Web service, Node runtime, `npm install`, `npm start`: `render.yaml:1-7`.
- Production NODE_ENV, generated JWT secret, forced PostgreSQL SSL, external database URL, and admin/Google secrets: `render.yaml:8-20`.
- No health check path, disk, persistent storage, Redis service, Anthropic key, allowed origins, PostgreSQL SSL verification setting, or instance count: `render.yaml:1-20`.
- `startCommand: npm start` matches `package.json:10-13`.
- The app listens on `PORT || 3000`: `server.js:105-114`, compatible with Render-provided `PORT`.

### Environment variables confirmed in source

`NODE_ENV`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (declared but not read by source), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_EMAILS`, `DATABASE_URL`, `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGPORT`, `PGSSL`, `PGSSL_REJECT_UNAUTHORIZED`, `ANTHROPIC_API_KEY`, `AI_MODEL`, `ALLOWED_ORIGINS`, `LEAGUE_MIN_MEMBERS`, `PORT`: `db.js:4-24`; `auth.js:9-16,167-194`; `server.js:22,34,104`; `chat-socket.js:15`; `chat-service.js:610`; `ai-routes.js:17,35`; `.env.example:1-16`.

**Uncertain but recommended:** set `GOOGLE_CLIENT_SECRET` only if a future server-side OAuth code flow needs it; the current Google implementation uses ID-token verification and does not read this variable. `auth.js:74-95`.

**Render implementation guidance:**
1. Add `healthCheckPath: /health/ready` to `render.yaml`.
2. Implement liveness and readiness:
   - liveness: process is responsive;
   - readiness: database `SELECT 1`, schema/migrations complete, AI key optionally not required for readiness.
3. Set readiness to fail on DB/schema failure and remove the “listen without DB” catch, or expose an intentional static-only mode.
4. Set `ANTHROPIC_API_KEY` and `ALLOWED_ORIGINS` as sync:false Render secrets/env values if AI/cross-origin support is used.
5. Set `PGSSL_REJECT_UNAUTHORIZED=true` and verify a managed-Postgres CA chain; currently default is true when `PGSSL=true`: `db.js:4-11`.
6. Add Redis service and a Redis-backed Socket.IO adapter for more than one instance.
7. Back up PostgreSQL and run migration/rollback tooling before startup migration changes; `README.md:45-54` correctly advises a backup but Render currently has no migration step.

## Database Migration and Startup

- `db.connectDb()` always reads `schema.sql` after `SELECT 1`: `db.js:50-61`.
- Schema is idempotent in many places with `CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS`, but startup updates old roles/usernames and maps schools: `schema.sql:26-29,64-91,93-105`.
- **Recommendation:** move to versioned migrations (for example numbered SQL), validate fresh and upgrade databases in CI, separate startup readiness from migration execution, and do not run destructive backfills at arbitrary boot.
- At minimum, document PostgreSQL version and extensions; `pgcrypto`/`gen_random_uuid()` is required: `schema.sql:1-4`.
- `CREATE EXTENSION IF NOT EXISTS pgcrypto` may require database privileges. A managed database role may not have extension privileges; failover behavior is currently `SCHEMA_SETUP_FAILED`: `db.js:50-61`.

## Performance and Scalability

### Confirmed favorable choices

- Keyset pagination for news and bounded 50-message chat pages: `news-routes.js:36-62`; `chat-service.js:245-263`.
- Connection pool max 10, 30-second idle timeout, 5-second connection timeout: `db.js:6-11`.
- Payload limits and compressed responses: `server.js:43-45`; `server.js:41-42`.
- Most write-heavy chat/news operations use indexes and direct IDs.

### Recommended prioritizations

1. Mount and migrate profile features, then add integration tests.
2. Add DB readiness and health paths before Render traffic.
3. Add Redis adapter and Redis-backed rate/event controls before scaling.
4. Move news images to object storage/CDN.
5. Replace deep-offset discovery/search or add cursor/keyset pagination.
6. Add `EXPLAIN (ANALYZE, BUFFERS)` for leaderboard, search, admin stats, and conversation-list queries.
7. Add response caching for public static/school/news content where product freshness allows.
8. Add outbound AI timeouts, provider retry policy, and per-request cost tracking.

## Validation Results

- `npm install --quiet` restored dependencies and installed 152 packages. Initial test failure was missing `pg`; after install, `npm test` was executed.
- Final test state: **10 pass, 4 fail**:
  - `auth.test.js` admin-login test fails because its mock response lacks `status()` and reflects stale implementation assumptions.
  - `static-checks.test.js:9-16` fails profile/relationship schema declarations.
  - `static-checks.test.js:19-26` fails username/profile migration expectations.
  - `static-checks.test.js:38-43` fails missing profile/chat UI static expectations.
- The test failures confirm source/schema inconsistency, but they do not prove runtime PostgreSQL behavior. No live PostgreSQL service or Render deployment credentials were used for this report.
- Production dependency audit: 2 moderate findings, 0 high/critical, both `uuid/gaxios` transitive fixable findings. The audit result should be rerun after dependency updates.
