# Matric500 Frontend/Backend Audit

## Scope and baseline

Audited the delivered `Matric500-UI-Redesign-Final.zip` source. Reviewed the main app, login flow, Socials page, Express API mounts, PostgreSQL schema/startup, Socket.IO attachment, deployment settings, and study-assistant integration. Then disabled the Gemini BYOK path after identifying a provider-terms conflict for a school platform likely to be accessed by under-18 students.

## Frontend-to-backend map

| Area | Frontend | Backend | Audit result |
|---|---|---|---|
| Login/session | `login.js`, `app.js` | `auth.js`, mounted at `/api/auth` | Route architecture is connected; live Google OAuth was not testable without credentials. |
| Main profile/roadmap | `app.js` | `roadmap.js`, mounted at `/api` | Profile editor and roadmap API calls are present. Database persistence was not live-tested. |
| Social feed/chat/groups | `socials.html`, `socials.js` | `chat-routes.js`, `chat-service.js`, `chat-socket.js` | Main Socials interactions are connected through `/api/socials` and Socket.IO. Live database/socket behavior was not testable here. |
| Social profile relationships | No corresponding Socials UI controls in current HTML/JS | `profile-routes.js`, `/api/socials` | Backend routes exist, but normal website UI does not expose follows, friend requests, or Close Friends actions. See `SOCIALS_IMPLEMENTATION_REPORT.md`. |
| AI tutor | `assistant.js` | `ai-routes.js` | UI shows a disabled notice; authenticated chat route returns 503. No third-party model receives learner prompts. |
| Database initialization | App start | `db.js`, `schema.sql` | Startup connects PostgreSQL and applies `schema.sql`; no live database was available to execute it. |
| UI assets | `index.html`, `login.html`, `socials.html` | Explicit static-file routes in `server.js` | Redesign stylesheet and assistant status script paths are in the static allowlist. |

## Confirmed code changes

1. Replaced the assistant key-entry/chat UI with a clear unavailable state. It no longer asks for personal API keys or makes browser requests to AI settings endpoints.
2. Fixed the AI router export so `server.js` receives an Express router (not a plain object), then made its authenticated chat endpoint return a non-forwarding `503 ai_provider_unavailable` response. This prevents accidental external model calls while the provider decision is unresolved.
3. Removed the student-key encryption and Gemini provider modules/tests, Gemini environment settings, and Render secret generation.
4. Updated `schema.sql` to drop the obsolete `user_ai_settings` table, which removes previously stored encrypted Gemini BYOK credentials when the schema is applied.
5. Corrected the Socials implementation report so it distinguishes the API/schema from the UI functions that actually exist.
6. Corrected a server-startup blocker: `server.js` mounts `aiRoutes` as middleware, so `ai-routes.js` now exports the Express router directly instead of a plain object. Added an isolated route-execution test for this contract.
7. Added `npm run check` for repeatable JavaScript syntax validation.

## Why Gemini BYOK was disabled

The Gemini API Additional Terms include an age requirement of 18+ for API users and state that API clients must not be directed to, or likely to be accessed by, under-18 individuals. Google's current Gemini API Additional Terms state these restrictions: [Gemini API age requirements clarification](https://ai.google.dev/gemini-api/terms#age-requirements). As Matric500 is a school education service, a student BYOK design is not appropriate. Do not re-enable it or ask learners to create API keys. Select another provider only after reviewing its current contractual terms for youth-facing educational products, data processing, and school use.

## Validation results and limits

- JavaScript syntax: checked for all top-level `.js` files.
- Dependency-free route and structural tests: 12 passed via `node --test static-checks.test.js ai-routes.test.js`.
- Full `node --test`: cannot complete in this environment because `pg` and `express` are absent; `auth.test.js` and `socials.test.js` fail at module loading. An `npm ci` attempt did not finish. This is not represented as a full-suite pass.
- PostgreSQL schema execution, OAuth, browser automation, Socket.IO behavior against a live server, and Render deployment: not run.

## Staging verification checklist

1. Back up the database, deploy to a staging database, and review the schema change that drops `user_ai_settings`.
2. Install dependencies with `npm ci`; run `npm run check` and `npm test`.
3. Confirm `/health/live` returns 200 and `/health/ready` returns 200 with the database connected.
4. Test sign-in, profile completion/save, roadmap load, Socials feed, chat, group create/join, message send, sharing, moderation, and teacher/admin restrictions with separate test accounts.
5. Confirm the assistant status panel opens/closes on desktop and mobile and no API-key input is rendered. Confirm `/api/ai/chat` returns 503 without contacting an external provider.
6. Treat Socials follows/friend requests/Close Friends as API-only until corresponding UI screens and actions are built.

## Final assessment

The source has connected UI/API paths for the main account, roadmap, and Socials feature areas, but it has **not** been proven to work perfectly end to end. This workspace lacked installed runtime dependencies, a live PostgreSQL database, OAuth credentials, and an authenticated browser session. In addition, Socials relationship features remain backend-only, and the AI tutor is intentionally disabled pending a youth-appropriate provider review. Deploy to staging and complete the checklist above before production rollout.
