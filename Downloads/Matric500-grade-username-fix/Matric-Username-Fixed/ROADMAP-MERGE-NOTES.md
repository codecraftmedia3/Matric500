# Roadmap reconstruction merge

## Files changed

- `roadmap-data.json` — compact merged tree used by the existing API. It starts with the Matric500 hierarchy and retains the original chapter/topic IDs and titles. Reconstructed topic nodes are attached to old topic/subtopic nodes when a reliable title match is available. Unmatched reconstructed headings are appended under the mapped old chapter. Each node carries a `content_available` marker rather than the full lesson text.
- `roadmap.js` — loads the separate content store, exposes content counts, and adds an authenticated `/api/content/:id` endpoint that checks the user's visible stream before returning a lesson body.
- `app.js` — fetches a topic's content only when the user opens it, caches it in the browser session, and renders explanations, definitions, examples, activities, questions, tables and learning outcomes inside the existing topic modal.
- `index.html` — expands the topic modal so larger reconstructed content can be read and scrolled.
- `roadmap-content.json` — separate content store keyed by the preserved or generated roadmap node IDs. Keeping it separate prevents the initial `/api/roadmap` response from transferring the full textbook content to every user.
- `roadmap-data.original.json` — untouched backup of the original Matric500 `roadmap-data.json`.
- `roadmap-match-report.json` — detailed unit/topic heading match and placement report.
- `roadmap-merge-summary.json` — counts and unit-to-chapter placement details.

## How the hierarchy was handled

- Biology Grades 9–11 and Chemistry Grades 9–12 had an old Matric500 tree. Those old chapter containers and IDs were retained. New content was attached to matched old topics/subtopics; unmatched reconstructed headings were added as extra topics under the chapter that best fits their unit.
- Biology Grade 12 was absent from the old tree, so its reconstructed units were added as new chapters.
- English was absent from the old tree, so English Grades 9–12 were added as new subjects/grades using the reconstructed unit structure. English is marked `stream: "both"`, so it is visible to both natural and social-stream users.
- Mathematics and Physics are unchanged.
- `roadmap-social.json` is unchanged.

## Content display

The topic modal fetches reconstructed `content_blocks` on demand and falls back to the old `explanation` field for nodes without reconstructed content. The data archive supplied reconstructed JSON files but did not include the referenced image assets. Figure blocks therefore show their asset path as a reference note rather than a broken image. The tree file is about 1 MB; the separate content store is about 15 MB.

## Important matching note

A reconstructed unit heading that is not textually identical to an old chapter heading may still be deliberately placed under an old chapter when its topic headings or the explicit mapping indicate the correct parent. The report distinguishes whether a heading itself exists in the old tree from where its content was placed. Unmatched headings were not discarded.

## Validation performed

- JSON parsing and global chapter/topic/subtopic ID uniqueness checks.
- `node --check app.js` and `node --check roadmap.js` passed.
- `npm test` could not run because the extracted project did not have its dependencies installed (`express` was missing). Run `npm install` or `npm ci` in the project before running the test suite.
