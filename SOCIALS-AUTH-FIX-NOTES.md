# Matric500 authentication and Socials update

## Authentication and usernames

- Google ID tokens are verified against `GOOGLE_CLIENT_ID`; unverified email accounts are rejected.
- A returning Google account is matched by its Google subject first, then by its verified email. This links an older account with the same verified email rather than failing on the lower-case email unique index.
- Every new Google account receives a username before its SQL row is inserted. A deterministic hash suffix is used when a preferred name/email handle is already taken.
- The startup schema migration normalizes blank legacy usernames, backfills missing usernames from the email/name and stable user ID, then enforces `username NOT NULL` and case-insensitive uniqueness.
- Verified Google profile images are saved as an HTTPS `googleusercontent.com` URL. Socials shows the photo when available and falls back to the first letter of the display name.
- Database-unavailable and username-allocation failures now return explicit sign-in errors rather than an unhelpful generic failure.
- The local admin login no longer reactivates a banned account.

## User search and chat synchronisation

- Discover search accepts either `@username` or a plain username/name query.
- Search ranks exact and prefix username matches first, excludes the current user, inactive accounts and blocked users, and returns students only (teacher chat access remains disabled by the existing policy).
- Chat reconnect, tab visibility changes and fallback polling refresh the conversation list, unread counts and active messages.
- Refreshing an active chat keeps older pages already loaded and pending optimistic messages, instead of replacing the whole conversation with only the latest 50 rows.

## Socials interface

- Replaced the separate header actions with a profile dropdown containing the account name, username, avatar/initial, Account settings, conditional Admin panel and Sign out.
- Replaced the old header roadmap action with a centred five-minute study reminder that bounces when the timer expires.
- Discover now has Popular, Trending and League category tabs, a search field at the top and a Join league action.
- The page frame no longer has an outer body scrollbar. The central chat area is fixed while the conversation list and message history scroll inside their panes.
- The left sidebar includes a compact **Keep it kind** note.
- Entering Chats opens a mandatory **Keep it kind** dialog. The acceptance is held only in page memory and is requested again each time the user leaves and re-enters Chats; no consent table or persistent acceptance record is added.

## Deploying

1. Back up the PostgreSQL database first.
2. Ensure `.env` has a valid `DATABASE_URL` (or all required `PG*` values), a stable `JWT_SECRET` of at least 32 characters, and the Google OAuth Web Client ID in `GOOGLE_CLIENT_ID`.
3. In the Google Cloud OAuth client, add the site's HTTPS origin (and the local development origin, if used) to its authorised JavaScript origins.
4. Run `npm install` and `npm start`. `db.connectDb()` applies `schema.sql` at startup. Check the server log for `[db] schema ready`; a migration or connection error leaves the app running without a database and sign-in returns `database_unavailable`.

## Validation status

- All JavaScript files passed `node --check`.
- All project JSON files parsed successfully.
- Focused smoke checks passed for username generation/collision fallback, Google-avatar URL allow-listing and `@username` search SQL parameters.
- The complete `npm test` suite and end-to-end Google/SQL chat tests were not run in this workspace because project dependencies are not installed here and no production Google OAuth credentials or PostgreSQL database are available. Run `npm ci` followed by `npm test` in the project environment, then test with a staging database and an authorised Google OAuth client before production deployment.
