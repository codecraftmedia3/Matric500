# MATRIC500 Repair Audit

## Scope

This repair was performed against the uploaded `socials-testing` project archive. It focused on the profile-save failure, Socials profile API integration, schema dependencies, authentication persistence, and backend failure reporting.

## Confirmed findings in the uploaded source

1. `profile-routes.js` existed but was not imported or mounted by `server.js`.
2. The Socials profile routes referenced `users.bio`, `users.cover_url`, and `users.profile_visibility`, but the uploaded `schema.sql` did not define those columns.
3. The Socials profile routes referenced `social_follows`, `social_friend_requests`, and `social_close_friends`, but those tables were absent from the uploaded schema.
4. `socials.html` sends Account settings to `/#/profile`. The actual profile editor is in the main application (`app.js`) and saves through `PUT /api/profile` implemented in `roadmap.js`. It is not a missing Socials-only profile screen.
5. Google sign-in updated `users.name` on every login, which could overwrite a name edited by the user.
6. `ai-routes.js` used a type check that did not guard against a null message entry.
7. `server.js` allowed the HTTP server to start after database connection failure, leaving database-backed features to fail later.
8. `auth.loadUser` treated database lookup errors like invalid sessions, which could make database outages appear as authentication failures.
9. The Socials profile update endpoint cleared avatar and cover values when those fields were omitted from a request.
10. Existing static tests contained stale expectations for a separate `profileSection` in Socials and optional usernames. The actual product flow generates a username during account creation and treats it as part of profile completion.

## Changes implemented

- Mounted `profile-routes.js` at `/api/socials`, after the shared API authentication middleware.
- Added the profile columns and three relationship tables to `schema.sql`, with foreign keys, status constraints, uniqueness, and lookup indexes.
- Preserved existing avatar/cover URLs when an update omits those properties; explicit null/empty values can still clear them.
- Preserved a non-empty user-edited display name on subsequent Google sign-ins; Google name is used as a fallback only when the stored name is blank.
- Made database lookup errors propagate to centralized error handling instead of being converted into `auth_required`.
- Added `/health/live` and `/health/ready` endpoints.
- Changed startup to fail when PostgreSQL cannot be connected, rather than serving a misleading partially functional application.
- Mapped the internal `NO_DB` condition to HTTP 503 with `database_unavailable`.
- Corrected null-safe AI message validation.
- Improved profile-save feedback for username, school, validation, and database errors.
- Updated static tests to assert the actual profile architecture and username policy in this source tree.
- Required an explicit production `JWT_SECRET` of at least 32 characters; temporary secrets remain development-only.

## Architecture clarification

The main student profile is edited in the root application, not inside the Socials SPA. The Socials Account settings link points to that main editor. The separate Socials profile API provides profile visibility, bio, avatar/cover, follow, friendship, and Close Friends operations. Both systems share the same `users` table but serve different responsibilities.

## Not verified

No live PostgreSQL database or Render deployment was available during this local repair. The database schema changes therefore require deployment to a test/staging database before production rollout. No GitHub commit or push was performed.
