# Matric500 Research Summary

**Reviewed:** 2026-12-24

## Full reports

- [UI, responsiveness, accessibility, and visual-style research](./ui-ux-research-report.md)
- [Authenticated UI/UX live audit follow-up](./ui-ux-authenticated-research-report.md)
- [Backend architecture, API, performance, security, and hosting research](./backend-research-report.md)

## Executive summary

The guest entry and sign-in experience is visually consistent and showed no horizontal overflow at the inspected desktop, tablet, and mobile sizes. The most direct UI defect is that keyboard focus escapes the sign-in gate into the background page despite the gate being marked as a modal. Production pages also emit Tailwind CDN warnings, the favicon request returns 404, and the Google sign-in button renders in a language that does not match the English page. The authenticated follow-up reached app, Socials, and admin views; it found Socials feed requests returning HTTP 500, admin chart canvases causing page overflow after tablet-to-mobile resize, and a narrow subject header overflowing by 11px.

The highest-impact backend issue is an incomplete profile/relationship feature: `profile-routes.js` is not mounted, and its referenced profile fields and relationship tables are absent from `schema.sql`. Separately, the server can start accepting traffic after database initialization fails, without a readiness endpoint. These should be addressed before relying on profile features or scaling the deployment.

Authenticated routes were accessible in the follow-up audit. Socials chat-thread interactions and exhaustive accessibility testing remain unverified; see the report limits. The backend audit ran the test suite: **10 passed, 4 failed**. Three failures indicate missing profile-related schema/UI expectations; one auth test appears stale against the current implementation.

## Highest-priority actions

1. **Resolve profile feature completeness.** If the feature is intended to ship, add versioned migrations for the required profile and relationship schema, mount the profile routes behind the correct authentication/authorization middleware, and add PostgreSQL-backed integration tests. If it is not intended to ship, remove stale route/test expectations. See the [backend report](./backend-research-report.md).
2. **Make database readiness explicit.** Add liveness/readiness endpoints and configure Render's health check. Do not mark the service ready when database/schema setup failed; either fail startup or explicitly isolate a documented static-only mode.
3. **Contain keyboard focus in the sign-in gate.** Use a native modal dialog or inert the complete background app shell while the gate is open. Remove hidden-but-focusable controls from keyboard and accessibility navigation, and test Tab/Shift+Tab.
4. **Stabilize limits and realtime state before horizontal scaling.** Current rate-limit buckets, chat state, and Socket.IO coordination are process-local. Keep deployment single-instance until Redis-backed limits and a Socket.IO adapter are in place.
5. **Clear quick production issues.** Serve compiled Tailwind locally, add a real favicon, align the Google sign-in locale with the page, and give the admin disclosure a larger touch target with visible keyboard focus.
6. **Fix authenticated responsive/UI failures.** Diagnose `/api/socials/posts` HTTP 500 and show a retryable feed error; constrain chart canvases and remeasure on viewport changes; keep the admin subject header within 390px. Validate the fixes on cold mobile loads and tablet-to-mobile resize.
7. **Close reliability gaps.** Add timeouts/cancellation to outbound AI calls, move toward versioned migrations instead of applying schema/backfills at every startup, and evaluate slow search/conversation queries with `EXPLAIN (ANALYZE, BUFFERS)` as data grows.
8. **Repair validation signal.** Triage the four existing test failures and rerun tests after the profile/schema decision. The dependency audit reported two moderate, fixable transitive `uuid`/`gaxios` findings; rerun the audit after updating dependencies.

## Scope and limitations

- Playwright inspection covered the guest/sign-in flow and an authenticated, read-only follow-up on app, Socials, and admin views. The follow-up avoided data-changing admin actions and is limited to the routes and viewports described in its report.
- No application source code was changed. The requested Markdown reports are the deliverables.
- The backend report's test and dependency-audit results are repository checks, not a live PostgreSQL or Render deployment validation.
