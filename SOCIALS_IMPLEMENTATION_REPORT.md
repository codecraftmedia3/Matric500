# Matric500 Socials Implementation Status

## What is present in this source archive

The Socials page currently provides an admin-only official feed, student conversations and groups, search, public group discovery, league chat/leaderboard views, sharing of official posts, blocked-user controls, and responsive navigation. The page uses the shared account identity and links Account settings to the main application profile editor.

The backend also contains a separate student profile/relationship API in `profile-routes.js`. It is mounted under `/api/socials` and has schema support for biography, avatar/cover URLs, public/private profile visibility, follows, friend requests, and Close Friends.

## Important frontend integration gap

The profile/relationship endpoints are **not currently wired into `socials.html` or `socials.js`**. The current Socials page has no profile workspace or controls for viewing other profiles, editing social-profile fields, following/unfollowing, reviewing follow requests, sending/accepting friend requests, or managing Close Friends. These routes can be called by an authenticated student client, but the normal website UI does not expose those features yet.

The existing account-settings link goes to `/#/profile`, the root application's profile editor. That editor is separate from the `/api/socials/me` profile API, so it does not currently provide editing controls for the Socials-only bio/avatar/cover/privacy fields.

## Backend behavior retained

- Profile routes are authenticated and restricted to student accounts.
- Public profiles accept follows; private profiles create pending follow requests.
- Friendship is independent from following.
- Close Friends requires an accepted friendship and is not used as a permission grant elsewhere.
- Blocking is checked by the profile endpoints, and the Socials blocking flow cleans up relationship data.
- Profile and relationship tables are declared in the startup-applied `schema.sql`.

## Other Socials product limitations

- There is no upload/storage pipeline for avatar or cover images; the API accepts HTTPS URLs only.
- There are no persisted in-app notifications for follow/friend/group events.
- Private groups continue to use invitation codes; there is no join-approval queue.
- Teacher verification management and public read-only league previews are not implemented.
- The seven-day group rejoin restriction remains in the chat backend.

Do not treat the backend profile APIs as complete user-facing features until their frontend screens/actions are implemented and tested against PostgreSQL.
