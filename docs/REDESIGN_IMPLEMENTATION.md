# MATRIC500 Full Redesign — Implementation and Deployment Guide

This release applies the Stitch UI concept to the existing MATRIC500 application and extends its backend for learning notes/activity, timed multiple-choice exams, and a Gemini Bring-Your-Own-Key (BYOK) tutor.

## 1. Architecture decisions

- Keep the existing Node.js/Express application, PostgreSQL database, Google sign-in, roadmap/content data, Socials routes, and Socket.IO messaging.
- Keep the existing `index.html` application shell and route new learning views through the hash router in `app.js`.
- Keep Socials at `/socials`; it uses its existing route/service/socket implementation with the new visual system applied around it.
- Add new modules as focused routers and browser modules instead of replacing the existing backend.
- Keep correct exam answers on the server. Student endpoints never return the `correct_answer` column.
- Store Gemini user API keys encrypted with AES-256-GCM. The browser can see whether a key exists and its last four-character hint, but cannot retrieve the saved secret.

## 2. New and expanded modules

### Study Hub

The home view is reorganized into a student study dashboard. It uses the existing roadmap index and stored progress for subject completion, challenging topics, and continue-learning navigation. It does not fabricate streaks or progress metrics.

### Subject roadmap and lesson reader

The existing curriculum JSON and ID hierarchy remain authoritative. The reader loads the existing content endpoint, provides previous/next navigation, supports marking a topic done/challenging, and stores notes under the authenticated account.

### Socials

The existing `socials.js`, `socials.css`, `chat-routes.js`, `chat-service.js`, `chat-socket.js`, and profile routes remain in use. The workspace, discovery, chats, and league interfaces should continue calling the existing APIs. The redesign does not replace the messaging engine.

### Profile and activity

The profile view now loads real relationship counts and saved learning activity. The activity heatmap reflects events stored in `learning_activity`; it is not seeded with sample values. Profile biography, HTTPS avatar/cover URLs, and visibility are saved through `/api/socials/me`.

### Practice exams and timed exam runner

Administrators can create exam records, add multiple-choice questions, and publish an exam from `/admin`.

Student endpoints:

- `GET /api/exams` — published exam library (optional grade, subject, and year filters).
- `GET /api/exams/:id` — public question content without correct answers.
- `POST /api/exams/:id/attempts` — begin or resume an active attempt.
- `GET /api/exam-attempts/:id` — retrieve the signed-in student's attempt and saved answers.
- `PUT /api/exam-attempts/:id/answers` — save one allowed option for a question belonging to that attempt.
- `POST /api/exam-attempts/:id/submit` — server-side scoring and finalization.
- `GET /api/exam-attempts` — student's attempt history.

Administrator endpoints (administrator role required):

- `GET /api/admin/exams`
- `POST /api/admin/exams`
- `POST /api/admin/exams/:id/questions`
- `PATCH /api/admin/exams/:id` — publish/unpublish.

The attempt end time is stored by PostgreSQL. Attempt start, answer writes, and submission use row locks so concurrent actions cannot create duplicate active attempts or write answers after finalization. Only single-answer multiple-choice questions are supported in this release.

### Gemini AI Study Tutor (BYOK)

The AI workspace supports:

- Gemini API-key setup and removal.
- Per-account persistent conversations and messages.
- Conversation search and history.
- Suggested study prompts.
- Topic-aware curriculum retrieval: when opened from a lesson, the server retrieves a bounded excerpt from the existing `roadmap-content.json` for that topic, and verifies that the topic is visible to the signed-in student's stream. The browser cannot submit arbitrary textbook content as trusted curriculum.
- Text and Markdown attachments (limited to 120 KB per file; a bounded text excerpt is sent as context).
- A floating assistant that uses the same account-owned conversation backend.

The AI service uses the API key belonging to the authenticated account. Conversation history is loaded from PostgreSQL using both the conversation ID and owner ID; browser-supplied message histories are not trusted.

AI endpoints:

- `GET /api/ai/settings`
- `PUT /api/ai/settings/key`
- `DELETE /api/ai/settings/key`
- `GET /api/ai/conversations`
- `POST /api/ai/conversations`
- `GET /api/ai/conversations/:id/messages`
- `POST /api/ai/chat`

The model defaults to `gemini-2.5-flash` and can be set with `GEMINI_MODEL`. The AI service has a per-account request limit. The tutor combines the student's selected textbook topic (when available) with Gemini generation; this is bounded curriculum-context retrieval, not a full vector-search RAG pipeline. Users are responsible for the provider account, API-key permissions, and any provider usage charges or quotas associated with their own key.

## 3. Database changes

The following tables are added to `schema.sql`:

- `study_notes`
- `learning_activity`
- `ai_provider_keys`
- `ai_conversations`
- `ai_messages`
- `exams`
- `exam_questions`
- `exam_attempts`
- `exam_answers`

The server runs the idempotent `schema.sql` on startup through `db.connectDb()`. Back up PostgreSQL before deploying. Apply the release first to a staging database and verify the existing account, Socials, profile, roadmap, and progress data before production rollout.

## 4. Environment configuration

Copy `.env.example` to `.env` and set the actual local values. Required production values include:

- `DATABASE_URL` (or all `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` values)
- `JWT_SECRET` — a long, random secret
- `GOOGLE_CLIENT_ID` — the OAuth client ID used by the existing Google sign-in flow
- `BYOK_ENCRYPTION_KEY` — a randomly generated 32-byte key

Optional:

- `GEMINI_MODEL` — defaults to `gemini-2.5-flash`
- `PGSSL=true` for managed PostgreSQL services that require TLS
- Existing Socials configuration such as `ALLOWED_ORIGINS` and `LEAGUE_MIN_MEMBERS`

Generate a BYOK encryption key locally with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the resulting 64-character hexadecimal value in the hosting provider's secret environment settings. Do not put a real key in source code, a committed `.env` file, a client-side variable, or a public issue.

**Critical key management:** Save a secure backup of `BYOK_ENCRYPTION_KEY`. If it is lost or changed without re-encrypting every stored Gemini key, existing users' saved provider keys cannot be decrypted. Restrict access to the secret and rotate it only with a planned re-encryption migration.

## 5. Local setup

```bash
cp .env.example .env
# Edit .env with your database, JWT, Google OAuth and encryption settings.
npm install
npm test
npm start
```

Open `http://localhost:3000`. The server requires PostgreSQL to be reachable before it starts. `/health/live` checks process liveness; `/health/ready` checks database readiness.

In PowerShell, copy the environment sample with:

```powershell
Copy-Item .env.example .env
```

## 6. Render deployment

The existing `render.yaml` remains the deployment blueprint. Configure the secret values in Render's environment settings, especially `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `JWT_SECRET`, and `BYOK_ENCRYPTION_KEY`. Keep `BYOK_ENCRYPTION_KEY` secret and do not use the placeholder from `.env.example`.

The Render service runs `npm install` and `npm start`; its health check is `/health/ready`. Confirm that the production database backup exists before the first deploy because startup applies the schema file.

## 7. Verification and known limitations

The redesign includes source-level tests for route mounting, key encryption boundaries, account-scoped AI conversations, exam answer-key separation, transactional exam protections, and the new UI modules.

Authoring checks completed for this ZIP: `node --check` passed across the JavaScript source files, and `node --test static-checks.test.js redesign.test.js` passed all 17 focused source-level tests. A full dependency-backed `npm test`, live PostgreSQL migration test, Gemini request, Google OAuth flow, and browser end-to-end run were not completed in this environment; run these checks in staging before production deployment.

The following items still require a staging environment and real credentials before production release:

1. PostgreSQL integration tests against a disposable database, including applying the full schema to a copy of the current production database.
2. Google sign-in end-to-end test using the real OAuth client ID and allowed origins.
3. Gemini end-to-end tests using a test user's own API key, including invalid-key and quota responses.
4. Browser testing at desktop and mobile breakpoints, keyboard accessibility, and real student/admin sessions.
5. Exam content creation and review. No official exam questions are bundled; administrators must provide verified question sets and correct answers.

Functional scope limits in this release:

- Exam questions are single-answer multiple choice; essay/free-response, question randomization, proctoring, anti-cheating controls, and certificates are not included.
- The AI attachment control accepts text and Markdown only; PDF extraction and OCR ingestion are not included in this UI/backend release.
- The activity panel shows recorded events; daily study goals and streak calculations are not implemented as separate product rules.
- The HTML design folder is a visual prototype. Its sample students, messages, groups, scores, and exam content are not imported as real application data.

Do not consider the site production-ready until the database, OAuth, Gemini, and browser checks above have been completed in staging.
