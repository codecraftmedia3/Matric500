# Matric500 authenticated UI/UX live audit

**Reviewed:** 2026-12-24
**Scope:** Authenticated app, admin, and Socials experiences on `https://matric500.onrender.com/`
**Method:** Existing Playwright MCP context `ui-auth-review`; read-only route navigation, keyboard use, responsive viewport changes, DOM/accessibility inspection, and console/network review. Source references were checked against the live routes. No credentials, account identifiers, cookies, tokens, or user content are included.

## Executive summary

The already-authenticated context exposed the app home, roadmap, subject, exams, profile, Socials, and `/admin` without any credential handling. Home, roadmap, exams, and profile worked at mobile width without document-level horizontal overflow. Socials discovery and a keyboard-submitted search were reachable; the chat list loaded without opening a thread. The live Socials feed request repeatedly returned HTTP 500, leaving feed content unavailable.

Two responsive defects were reproduced: an admin-only header combination on a subject page exceeds a 390px viewport by 11px, and the admin dashboard charts can retain tablet-width canvases after resizing to mobile, producing 721px document width. Cold-loading the admin page at 390px did not overflow; resizing an already-loaded tablet view to 390px reproduced it.

No admin records or application data were edited and no mutating API action was invoked. The subject walkthrough was dismissed to reach the page; its local-only completion flag was removed afterward, restoring its initial unset/default state. A read-only Socials search was submitted and returned no matches.

## Delta from the first UI/UX report

- **Confirms:** The earlier guest-session access limitation is resolved by the supplied authenticated context. Live app route rendering matches the source route map; the exams view explicitly remains “Coming soon.” The Tailwind CDN production warning seen previously also remains.
- **Refines:** Socials is now reachable: discovery rendered, a no-match search returned normally, and the mobile chat list loaded. The first report's “authenticated areas not live-tested” limitation no longer applies to these entry views. Chat messages remain untested because opening a thread can send a read-status POST.
- **New findings:** Socials feed requests returned HTTP 500; the authenticated subject header clips on mobile; admin charts can cause horizontal page overflow after tablet-to-mobile resizing.

## Live observations

### Routes and responsive layout

| Area | Live result |
|---|---|
| App home | `/#/home`; visible on desktop (1536×739), tablet (768×1024), and mobile (390×844); no horizontal document overflow at the sampled widths. |
| Roadmap | `/#/roadmap`; rendered subject cards at desktop and mobile; no horizontal overflow at 390px. |
| Subject | `/#/subject/physics`; subject/chapter content rendered and the walkthrough was dismissed. At 390px the page document is 401px wide because the header action group extends past the viewport. |
| Exams | `/#/exams`; live page states that past papers and practice exams are coming soon and links back to the roadmap. No exam API request was seen. |
| Profile | `/#/profile`; the read-only profile summary, progress, and challenging-topics sections rendered. No profile form was submitted. |
| Socials | `/socials`; feed, discovery, and chats sections were navigable. Discovery search accepted keyboard input and Enter; an intentionally unmatched query produced the three expected empty-result categories. |
| Admin | `/admin`; stats, charts, community-management sections, and a user table loaded. All observed `/api/admin/*` requests returned 200. Controls capable of changing data were not used. |

The mobile app bottom navigation was visible with five 75×67px links, and the active route was announced using `aria-current="page"`. At 768px the top navigation was visible and the bottom navigation hidden. Sampled app and Socials pages had no horizontal document overflow except the subject-header case above. The admin user table has a 1020px minimum width inside an `overflow-x-auto` wrapper; it remains a local horizontal-scroll region on a cold mobile load.

### Keyboard and accessibility sampling

- On the app home, Tab focused a visible link with a solid 2.4px focus outline. The Socials search field had an accessible “Search Socials” name; pressing Enter submitted the search.
- Socials navigation exposed Feed/Chats/Discover/Leagues/Settings buttons with an active `aria-current="page"` state. The discovery categories exposed tab roles/selection state. The conversation list and conversation panel had accessible labels; the message list used a polite live region.
- A focused keyboard/accessibility audit of every admin control, screen-reader behavior, contrast states, and chat-message interactions was not performed. No formal WCAG conformance claim is made.

### Console and network

- App routes and `/admin` showed no console errors during the sampled navigation; the Tailwind CDN production warning persisted.
- Socials produced repeated console errors corresponding to `GET /api/socials/posts` returning **500**. `GET /api/socials/discover?page=1`, the read-only search request, and the conversation-list request returned **200**.
- The observed `/api/admin/stats`, users, news, schools, school requests, chat reports, banned-words, and groups reads returned **200**. No POST, PUT, PATCH, or DELETE request was intentionally triggered.

## Prioritized recommendations

### P1 — Restore Socials feed availability and expose a useful failure state

- **Live evidence:** Repeated `GET /api/socials/posts` responses were 500, with matching browser console errors while visiting `/socials`. The feed did not load successfully.
- **Source mapping:** `socials.js` `loadFeed()` calls `/api/socials/posts`; `socials.html` renders the feed in `#feedSection #feedPosts` (`aria-live="polite"`).
- **Action:** Investigate the failing API response separately from the UI. Ensure `loadFeed()` distinguishes an empty feed from a failed request and gives a clear, retryable, accessible error state. Verify with a successful response and a controlled failure; do not infer the server-side cause from this browser audit.

### P1 — Prevent admin charts from widening the mobile page after resize

- **Live evidence:** At 768×1024, `#signupChart` and `#tierChart` measured 671px wide. Resizing that loaded page to 390×844 left both canvases at 671px and the document at 721px wide. Navigating/reloading `/admin` at 390px instead produced 309px canvases and no document overflow.
- **Source mapping:** `admin.html` chart grid (`section.grid.gap-4.lg:grid-cols-3`), the `h-52` chart wrappers, `canvas#signupChart`, `canvas#tierChart`, and Chart.js setup around those canvases.
- **Action:** Constrain chart grid items/wrappers with `min-width: 0` and ensure Chart.js recalculates canvas width on viewport/orientation changes. Test both a cold mobile load and tablet-to-mobile resizing; the document should remain within `innerWidth` throughout.

### P2 — Keep the authenticated subject header within a 390px viewport

- **Live evidence:** On `/#/subject/physics` at 390×844, the document measured 401px wide. The header's `#helpBtn`, `#adminLink`, and `#signoutBtn` action group ended at x=401. The overflow was not present on sampled home, exams, or profile routes.
- **Source mapping:** `index.html` header controls `#helpBtn`, `#adminLink`, and `#signoutBtn`; `app.js` `show()` makes `#helpBtn` visible on the subject route, and initialization exposes `#adminLink` for admin users.
- **Action:** At narrow widths, collapse secondary header actions into a menu or otherwise let the brand/actions wrap or shrink without clipping. Recheck a signed-in admin on subject routes at 390px and nearby widths; retain keyboard access and clear accessible names.

## Limits

- This review used the existing authenticated browser context and did not ask for or handle credentials. No cookies, tokens, account names, emails, profile values, or Socials user/group content are reproduced here.
- Socials chat navigation and the conversation list were inspected, but no chat was opened. Source inspection shows opening/refreshing active conversation state can update read status; avoiding that request honored the read-only constraint.
- Search was a GET with an unmatched term; no search result personal data was inspected or recorded. Search results and empty states were checked only for their generic category/status.
- Findings apply to the observed deployment/session and sampled viewport sizes. There was no complete usability study, browser/device matrix, automated accessibility scan, or backend diagnosis.
- Only this supplemental report is intended to change. The existing `docs/ui-ux-research-report.md` is preserved unchanged.
