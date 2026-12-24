# Matric500 UI/UX research report

**Scope:** frontend files and live site `https://matric500.onrender.com/`
**Reviewed:** 2026-12-24
**Method:** Playwright MCP browser; screenshots and DOM/accessibility snapshots at 1440×900, 1024×768, and 390×844; console/network inspection; read-only review of frontend source. No application source was changed.

## Executive summary

The guest entry and sign-in screens have a coherent visual system, load the intended fonts, and showed no horizontal overflow at the three requested sizes. The highest-priority issue is keyboard access to the sign-in gate: focus escapes the modal to the page header. The sign-in page also shows the Google button in Amharic while the surrounding interface is English, and its “Admin sign in” disclosure has a 20px-high hit area.

Authentication limited live research: `/` displayed its sign-in gate and `/socials` redirected to `/login.html`. I could not reach authenticated roadmap, subject/content, exams, social search/filter, chat, or profile views. Those areas below are identified from source, not claimed as live-tested.

## Observed evidence

### Pages and responsive layout

- At `/` the page title is “Matric500”; the live page showed a centered “Welcome to Matric500” sign-in gate over a dimmed app shell.
- At 1440×900, the gate card measured 384×300px and its CTA 328×48px. At 1024×768, the card remained 384×300px. At 390×844, the gate fit the viewport when inspected before the session moved to sign-in.
- `/socials` redirected to `/login.html`. The sign-in screen showed “Step 1 of 2” and a centered card. At 1440×900 the card measured 448×669px when the admin form was open. At 390×844 it measured 358×653px open and 358×386px closed.
- No horizontal overflow was measured at 1440, 1024, or 390px. At 1024×768, the open sign-in form extended below the viewport and used normal vertical page scrolling.
- Desktop and mobile screenshots were captured with Playwright MCP. The browser and screenshot tools were available.

### Interaction and accessibility

- On the sign-in form, selecting the Teacher option updated the checked radio state. The “Admin sign in” disclosure opened and closed; its `aria-expanded` value tracks the open state and opening it focuses the email field.
- The role choices are large label cards (144×46px on mobile). The admin disclosure button itself measured 301×20px on mobile and 374×20px on desktop. The “Back” link measured 82×40px on mobile; the primary sign-in CTA is 48px high.
- **Keyboard focus escape reproduced on the live gate:** focus starts on `#gateBtn`; pressing Tab moves focus to the “Matric500” link in the page header behind the dialog. The gate has `role="dialog"` and `aria-modal="true"`, but only `<main>` is made inert. The header is not inert. The `#toTop` button also remains in the accessibility tree while visually transparent (`opacity: 0`) and pointer-disabled.
- The sign-in page is marked `lang="en"`, but the embedded Google sign-in button’s visible text and accessible name were Amharic (“በGoogle ይግቡ…”). This is an observed language mismatch; its cause was not established.
- Sampled theme color pairs measured: ink on background 13.80:1; muted text on background 7.36:1; cyan on white 6.41:1; white on ink 15.26:1; ink on lime 11.85:1; magenta on white 5.33:1. These samples exceed 4.5:1 for normal text; this is not a complete WCAG audit of every state or component.
- Figtree and Bricolage Grotesque font resources loaded successfully. The inspected sign-in view contains no raster images; the brand mark is inline SVG and the Google mark is supplied by Google Identity Services.

### Console and network

- One distinct console error was observed: `https://matric500.onrender.com/favicon.ico` returned 404.
- The browser emitted repeated Tailwind production warnings for `cdn.tailwindcss.com/3.4.17`.
- `/api/config`, `/api/schools`, the sign-in JavaScript, the Google Identity client, and the observed Google Fonts resources returned successfully. No failed app API request was observed during the accessible guest/sign-in flow.

## Actionable recommendations

Priorities are based on user impact and the live evidence above. “Before” describes the observed implementation; “after” is a concrete suggested change.

### P0 — Keep keyboard users inside the sign-in gate

- **Evidence:** Tab from the focused gate CTA moves to the underlying header link. `index.html` gives `#gate` modal semantics, but `window.showGate()` only adds `inert` to `<main>`; the header remains focusable. `#toTop` is visually transparent but remains focusable/exposed.
- **Files/components:** `index.html` — `#gate`, `window.showGate()`, the page header, `#bottomNav`, and `#toTop`.
- **Before:** A custom `role="dialog"` overlays the page while header controls remain reachable.
- **After:** Put the gate in a native `<dialog>` opened with `showModal()`, or make the entire background app shell inert while it is open and keep focus contained in the dialog. Hide/deactivate `#toTop` when not visible (for example, `hidden`/`inert`, not opacity alone) and restore focus appropriately when the gate closes. Verify Tab and Shift+Tab cannot reach any background control.

### P1 — Make the Google sign-in language match the page

- **Evidence:** English page copy and `lang="en"` contrast with an Amharic-rendered Google button/accessibility name.
- **Files/components:** `login.html` (`<html lang="en">`); `login.js`, `initGoogle()` and `google.accounts.id.renderButton(...)`.
- **Before:** The third-party button inherits a language that differs from the surrounding page.
- **After:** Set the Google Identity button locale explicitly using its supported render configuration, or otherwise align the Google button language with the selected page language. Recheck both the visible label and accessible name in the deployed browser.

### P2 — Increase the admin disclosure target and expose radio focus

- **Evidence:** `#adminToggle` is only 20px high, despite being the control that reveals the alternate sign-in form. The account-role radios use `sr-only`; the global focus outline is applied to the input rather than its visible label card.
- **Files/components:** `login.html` — `#adminToggle` and the `label` elements wrapping `input[name="accountRole"]`; `login.html`’s `:focus-visible` rule.
- **Before:** The disclosure is a text-sized button; keyboard focus on a clipped radio input may not be apparent on its card.
- **After:** Give `#adminToggle` at least a 44px minimum height with a larger padded hit area. Add a visible focus treatment to the selected/focused role label (for example, a focus-visible outline/ring on the wrapping label) and verify keyboard-only role selection has a clear visible indicator.

### P2 — Remove production CDN warnings and add a favicon

- **Evidence:** Tailwind CDN warnings appear in the live console; the implicit favicon request returns 404.
- **Files/components:** `index.html`, `login.html`, and `admin.html` — Tailwind CDN includes; the HTML entrypoints — no explicit favicon declaration was found.
- **Before:** Production pages load Tailwind from its browser CDN and have no served favicon.
- **After:** Build and serve the Tailwind CSS locally through the project build pipeline, then confirm the console warning is gone. Add a real favicon asset and an explicit `<link rel="icon">` to the relevant HTML entrypoints; confirm `/favicon.ico` (or the declared asset) returns 200.

### P2 — Complete authenticated interaction and content-view validation

- **Evidence:** The live guest session could not access authenticated views: `/` showed the sign-in gate, and `/socials` redirected to login. The following are **source-only references**, not verified live behavior.
- **Files/components to test with an authorized test account:**
  - `index.html`: desktop `nav[aria-label="Sections"]`, mobile `#bottomNav`, and `#view-home`, `#view-roadmap`, `#view-subject`, `#view-exams`, `#view-profile`.
  - `app.js`: hash routes for `#/home`, `#/roadmap`, `#/subject/<key>`, `#/exams`, and `#/profile`; subject/chapter expansion and topic modal interactions.
  - `socials.html`: `#searchForm`, `#discoverQuery`, `#subjectFilter`, `[data-discover-category]`, and `#conversationFilter`.
  - `socials.js`: search submission, subject filtering, category changes, and conversation-list filtering.
- **Before:** Live search/filter/navigation/content behavior is unverified in this review because authentication was unavailable.
- **After:** Repeat the requested viewport and keyboard checks with a non-production test account. Verify route changes, active-tab state, search results and empty states, subject/category filter updates, content expansion, and mobile chat/navigation behavior. Record any defects separately from the source-based expectations above.

## Limits and interpretation

- The browser was available and screenshots were captured. The live session was not authenticated; no credentials or account setup were attempted.
- Findings about the guest gate and sign-in page are live observations. Source references for authenticated roadmap, content, social search, and chat are explicitly not live validation.
- Contrast figures cover selected theme pairs only. No automated accessibility scanner or exhaustive screen-reader audit was run.
- No application source code was edited; this report is the only requested deliverable.
