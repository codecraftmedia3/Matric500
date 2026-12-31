'use strict';
/* Matric500 — app shell. Data comes from window.ROADMAP_DATA (set by index.html after sign-in).
   Routes (hash): #/home  #/roadmap  #/subject/<key>  #/exams  #/profile */
const SUBJECTS = window.ROADMAP_DATA.subjects;
const ME = window.ROADMAP_DATA.user;
const IS_ADMIN = !!(ME && ME.role === 'admin');

/* Grade tiers: lime (G9) -> deep green (G12). c = lines/borders, t = accent text, f/k = badge fill/ink */
const TIERS = {
  9:  { c:'#7FA61F', t:'#4F6B0A', f:'#C8F25A', k:'#0F2A23', n:'Foundation' },
  10: { c:'#2F9E7A', t:'#12634A', f:'#8EDCC0', k:'#0F2A23', n:'Building' },
  11: { c:'#E0643F', t:'#B2391A', f:'#FFB59E', k:'#0F2A23', n:'Advancing' },
  12: { c:'#0F2A23', t:'#0F2A23', f:'#0F2A23', k:'#C8F25A', n:'Mastery' },
};

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

let progress = (ME && ME.progress) || {};
let profile = (ME && ME.profile) ? { ...ME.profile, username: ME.username || '' } : { username: ME && ME.username || '' };
let schoolOptions = [];
let profileSaved = !!(ME && ME.profileComplete);
let editingProfile = !profileSaved;
let toured = store.get('m500_tour_done', false);
let current = null;                 // subject key on the subject view
let lastReaderTopicId = null;
const openChapters = new Set();

const status = (id) => progress[id] || '';
const cls = (id) => ({ done:'is-done', challenging:'is-hard' }[status(id)] || '');

/* Flat index of every node so click handlers only need an id */
const INDEX = {};
const contentCache = new Map();
const indexContentNode = (item, kind, grade, subject, key) => ({
  title: kind === 'Subtopic' ? item.subtopic_title : item.topic_title,
  exp: item.explanation,
  contentText: item.content_text || '',
  blocks: [],
  learningCompetencies: [],
  hasContent: !!item.content_available,
  kind, grade, subject, key,
});
for (const [key, s] of Object.entries(SUBJECTS)) for (const g of s.grades || []) for (const c of g.chapters || []) for (const t of c.topics || []) {
  INDEX[t.topic_id] = indexContentNode(t, 'Topic', g.grade, s.name, key);
  for (const sub of t.subtopics || []) INDEX[sub.subtopic_id] = indexContentNode(sub, 'Subtopic', g.grade, s.name, key);
}
const idsOf = (key, grade) => Object.keys(INDEX).filter((i) => INDEX[i].key === key && (grade == null || INDEX[i].grade === grade));
const count = (ids) => ({ total: ids.length, done: ids.filter((i) => status(i) === 'done').length });
const pct = ({ total, done }) => (total ? Math.round((done / total) * 100) : 0);
const chapterCount = (s) => (s.grades || []).reduce((m, g) => m + (g.chapter_count ?? (g.chapters || []).length), 0);

const API_HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
let syncTimer;
function syncProgress() {           // debounce-save to the server
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => fetch('/api/progress', { method: 'PUT', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ progress }) }).catch(() => {}), 600);
}

function bar(p, color, h = 'h-2', track = 'bg-bg') {
  return `<div class="${h} overflow-hidden rounded-full ${track}"><div class="${h} rounded-full" style="width:${p}%;background:${color}"></div></div>`;
}
const ARROW = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>';
const TILES = [
  { bg:'#E4F5B8', fg:'#0F2A23', track:'rgba(15,42,35,.18)', fill:'#0F2A23', ring:'' },
  { bg:'#0F2A23', fg:'#FFFFFF', track:'#2B4F44', fill:'#C8F25A', ring:'' },
  { bg:'#FFD9CE', fg:'#0F2A23', track:'rgba(15,42,35,.18)', fill:'#0F2A23', ring:'' },
  { bg:'#FFFFFF', fg:'#0F2A23', track:'#DDE2D8', fill:'#1F6B4F', ring:'border:1px solid #DDE2D8;' },
];
const firstName = () => String(profile.name || (ME && ME.name) || '').trim().split(/\s+/)[0];
const hardIds = () => Object.keys(INDEX).filter((i) => status(i) === 'challenging');

/* ---------- router ---------- */
const VIEWS = ['home', 'roadmap', 'subject', 'exams', 'profile', 'reader', 'exam', 'ai'];
function show(view, tab, title) {
  for (const v of VIEWS) $('view-' + v).classList.toggle('hidden', v !== view);
  document.querySelectorAll('[data-tab]').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('helpBtn').classList.toggle('hidden', view !== 'subject');
  document.title = title ? `${title} · Matric500` : 'Matric500';
  window.scrollTo({ top: 0 });
}
function route() {
  const [name, arg] = (location.hash || '#/home').replace(/^#\/?/, '').split('/');
  if (name === 'subject' && arg && SUBJECTS[decodeURIComponent(arg)]) {
    current = decodeURIComponent(arg);
    for (const g of SUBJECTS[current].grades || []) { const c = (g.chapters || [])[0]; if (c) openChapters.add(c.chapter_id); }
    renderSubject(); show('subject', 'roadmap', SUBJECTS[current].name);
    if (!toured) startTour();
  } else if (name === 'roadmap') { renderRoadmap(); show('roadmap', 'roadmap', 'Roadmap'); }
  else if (name === 'exams')     { renderExams();   show('exams', 'exams', 'Exams'); }
  else if (name === 'exam' && arg) { show('exam', 'exams', 'Exam'); renderExamRunner(decodeURIComponent(arg)); }
  else if (name === 'reader' && arg) { renderReader(decodeURIComponent(arg)); }
  else if (name === 'ai') { show('ai', 'ai', 'AI Study Tutor'); const root=$('view-ai'); if(window.M500AITutor) window.M500AITutor.render(root,window.M500?window.M500.context():{}); else root.innerHTML='<div class="m500-empty">Loading AI Study Tutor…</div>'; }
  else if (name === 'profile')   { renderProfile(); show('profile', 'profile', 'Profile'); }
  else                           { renderHome();    show('home', 'home'); }
}
window.addEventListener('hashchange', route);
const goto = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

/* ---------- home study hub ---------- */
function renderHome() {
  const all = count(Object.keys(INDEX));
  const readiness = pct(all);
  const hard = hardIds();
  const keys = Object.keys(SUBJECTS);
  const nextId = Object.keys(INDEX).find((id) => status(id) !== 'done');
  const next = nextId ? INDEX[nextId] : null;
  const school = profile.school || (ME && ME.school) || 'School not set';
  const grade = profile.grade || (ME && ME.grade) || null;
  const stream = profile.stream === 'natural' ? 'Natural Science' : profile.stream === 'social' ? 'Social Science' : 'Stream not set';
  const gradeNineToEleven = Object.keys(INDEX).filter((id) => INDEX[id].grade < 12);
  const lowerCount = count(gradeNineToEleven);
  const subjectCards = keys.map((key, index) => {
    const subject = SUBJECTS[key], ids = idsOf(key), stats = count(ids), progressPct = pct(stats);
    const subjectHard = ids.filter((id) => status(id) === 'challenging').length;
    const nextSubjectId = ids.find((id) => status(id) !== 'done');
    const backgrounds = ['#E9EFE1','#FFFFFF','#FBE6DE','#E6F1E8'];
    return `<a href="#/subject/${esc(encodeURIComponent(key))}" class="group flex min-h-[205px] flex-col justify-between rounded-[22px] border border-line p-5 transition hover:-translate-y-1 hover:shadow-lg" style="background:${backgrounds[index%backgrounds.length]}">
      <div class="flex items-start justify-between gap-3"><span class="grid h-11 w-11 place-items-center rounded-2xl bg-ink font-display font-extrabold text-volt">${esc(subject.name.slice(0,2).toUpperCase())}</span>${subjectHard ? `<span class="m500-chip warn">${subjectHard} challenging</span>` : `<span class="m500-chip">${progressPct===100?'Completed':'In progress'}</span>`}</div>
      <div><h2 class="mt-4 font-display text-xl font-extrabold tracking-tight">${esc(subject.name)}</h2><p class="mt-1 line-clamp-2 min-h-[34px] text-xs text-muted">${esc(subject.description || 'Continue through your subject roadmap.')}</p>
      <div class="mt-4 flex items-center justify-between text-xs font-bold text-muted"><span>${stats.done} / ${stats.total} topics</span><span class="text-ink">${progressPct}%</span></div><div class="m500-progress mt-2"><span style="width:${progressPct}%"></span></div></div>
    </a>`;
  }).join('');
  const continueAction = next ? `<button data-reader="${esc(nextId)}" class="m500-btn m500-btn-volt mt-5">Continue ${esc(next.subject)} <span aria-hidden="true">→</span></button>` : `<a href="#/exams" class="m500-btn m500-btn-volt mt-5">Explore practice exams →</a>`;
  const challengingList = hard.slice(0,4).map(id => `<li class="flex items-center justify-between gap-3 border-b border-line py-3 last:border-0"><button data-reader="${esc(id)}" class="min-w-0 truncate text-left text-sm font-bold hover:underline">${esc(INDEX[id].title)}</button><span class="m500-chip warn shrink-0">G${INDEX[id].grade}</span></li>`).join('') || '<li class="py-3 text-sm text-muted">No challenging topics yet. Mark a difficult topic from the roadmap and it will appear here.</li>';
  const firstGrade = grade ? `GRADE ${grade}` : 'GRADE 9–12';
  $('view-home').innerHTML = `
    <div class="mb-7 flex flex-wrap items-center justify-between gap-3"><div><div class="flex flex-wrap items-center gap-2"><span class="m500-chip">${firstGrade} · ${esc(stream)}</span><span class="text-xs text-muted">${esc(school)}</span></div><h1 class="mt-3 max-w-3xl font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">Selam${firstName() ? ', '+esc(firstName()) : ''}. Ready for today's study block?</h1><p class="mt-2 text-sm text-muted">Your learning hub, progress and next steps in one place.</p></div><a href="#/profile" class="m500-btn m500-btn-outline">View profile <span aria-hidden="true">↗</span></a></div>
    <div class="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(280px,.8fr)]">
      <section class="m500-card p-6 sm:p-7"><div class="flex flex-wrap items-start justify-between gap-3"><div><p class="m500-eyebrow">Continue where you left off</p><h2 class="mt-2 font-display text-2xl font-extrabold tracking-tight">${next ? esc(next.subject+' · '+next.title) : 'Your roadmap is complete'}</h2><p class="mt-2 text-sm text-muted">${next ? `Grade ${next.grade} · ${all.done} of ${all.total} roadmap items completed` : `${all.total} roadmap items completed`}</p></div>${next ? '<span class="m500-chip">Next lesson</span>' : '<span class="m500-chip">100% complete</span>'}</div>
        <div class="mt-5 m500-progress"><span style="width:${readiness}%"></span></div><div class="mt-2 flex items-center justify-between text-xs font-bold text-muted"><span>${all.done} completed</span><span class="tabular-nums">${readiness}% overall</span></div>${continueAction}
      </section>
      <section class="rounded-[24px] bg-ink p-6 text-white"><div class="flex items-start justify-between gap-3"><div><p class="text-[11px] font-extrabold uppercase tracking-[.12em] text-volt">MATRIC readiness</p><p class="mt-2 font-display text-4xl font-extrabold tabular-nums">${readiness}%</p></div><span class="rounded-full bg-white/10 px-3 py-1 text-xs font-bold">${all.total} items</span></div>
        <div class="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-white/10 p-4"><div><p class="text-xs text-white/70">Grades 9–11</p><strong class="mt-1 block text-xl">${pct(lowerCount)}%</strong></div><div><p class="text-xs text-white/70">Challenging</p><strong class="mt-1 block text-xl text-[#FF9B82]">${hard.length} flagged</strong></div></div>
        <a href="#/roadmap" class="mt-5 inline-flex min-h-[42px] items-center rounded-full bg-volt px-5 text-sm font-extrabold text-ink">Open roadmap</a>
      </section>
    </div>
    <section class="mt-9"><div class="m500-section-head"><div><h2 class="text-2xl sm:text-3xl">Study roadmap by subject</h2><p>Select a subject to track progress across its grades and units.</p></div><a href="#/roadmap" class="m500-btn m500-btn-outline">All subjects</a></div><div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">${subjectCards}</div></section>
    <div class="mt-9 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,.8fr)]">
      <section class="m500-card p-5 sm:p-6"><div class="flex items-center justify-between gap-3"><div><p class="m500-eyebrow">Review queue</p><h2 class="mt-1 font-display text-xl font-extrabold">Challenging topics</h2></div><span class="m500-chip warn">${hard.length} to revisit</span></div><ul class="mt-3 divide-y divide-line">${challengingList}</ul></section>
      <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-1"><a href="#/exams" class="m500-card flex items-center justify-between gap-4 p-5 hover:border-ink"><div><p class="m500-eyebrow">Test your progress</p><h2 class="mt-1 font-display text-lg font-extrabold">Practice exams</h2><p class="mt-1 text-xs text-muted">Past papers and timed practice.</p></div><span class="grid h-12 w-12 place-items-center rounded-2xl bg-volt text-xl">↗</span></a><a href="#/ai" class="m500-card flex items-center justify-between gap-4 p-5 hover:border-ink"><div><p class="m500-eyebrow">Study companion</p><h2 class="mt-1 font-display text-lg font-extrabold">AI Study Tutor</h2><p class="mt-1 text-xs text-muted">Ask questions about your lessons.</p></div><span class="grid h-12 w-12 place-items-center rounded-2xl bg-sage text-xl" style="background:#E9EFE1">✳</span></a><a href="/socials" class="m500-card flex items-center justify-between gap-4 p-5 hover:border-ink sm:col-span-2 lg:col-span-1"><div><p class="m500-eyebrow">Learn together</p><h2 class="mt-1 font-display text-lg font-extrabold">Student community</h2><p class="mt-1 text-xs text-muted">Join study groups and school leagues.</p></div><span class="grid h-12 w-12 place-items-center rounded-2xl bg-ink text-xl text-volt">◎</span></a></section>
    </div>
    <section class="mt-9 m500-card p-5 sm:p-6"><div class="flex items-center justify-between"><div><p class="m500-eyebrow">Your learning timeline</p><h2 class="mt-1 font-display text-xl font-extrabold">Recent activity</h2></div><a href="#/profile" class="text-xs font-extrabold text-green underline">View profile</a></div><div id="homeRecentActivity" class="mt-4 text-sm text-muted">Loading your recent activity…</div></section>`;
  fetch('/api/learning/activity?limit=5',{credentials:'same-origin'}).then(r=>r.ok?r.json():Promise.reject()).then(data=>{
    const target=$('homeRecentActivity'); if(!target)return;
    const rows=data.activity||[];
    target.innerHTML=rows.length?`<div class="grid gap-2 sm:grid-cols-2">${rows.map(a=>`<div class="rounded-xl bg-bg p-3"><p class="font-bold text-ink">${esc(({topic_opened:'Opened a lesson',topic_completed:'Completed a topic',topic_challenging:'Flagged a challenging topic',note_saved:'Saved a note',exam_started:'Started an exam',exam_submitted:'Submitted an exam',ai_chat:'Used AI Tutor'})[a.type]||'Learning activity')}</p><p class="mt-1 text-xs text-muted">${new Date(a.createdAt).toLocaleString()}</p></div>`).join('')}</div>`:'No activity recorded yet. Open a lesson to start your learning history.';
  }).catch(()=>{const target=$('homeRecentActivity');if(target)target.textContent='Your learning activity will appear here.';});
}

/* ---------- roadmap (subject picker) ---------- */
function renderRoadmap() {
  const tierKey = Object.entries(TIERS).map(([g, t]) => `<span class="rounded-full px-3.5 py-1.5 text-xs font-bold" style="background:${t.f};color:${t.k}">Grade ${g} · ${t.n}</span>`).join('');
  const tiles = Object.entries(SUBJECTS).map(([key, s], n) => {
    const T = TILES[n % TILES.length];
    const p = pct(count(idsOf(key)));
    const segs = (s.grades || []).map((g) => `<span class="h-1.5 flex-1 rounded-full" style="background:${T.fg};opacity:${0.35 + 0.2 * (g.grade - 9)}" title="Grade ${g.grade}"></span>`).join('');
    const first = s.grades && s.grades[0] ? s.grades[0].grade : '';
    const last = s.grades && s.grades.length ? s.grades[s.grades.length - 1].grade : '';
    return `<a href="#/subject/${esc(encodeURIComponent(key))}" class="group flex min-h-[290px] flex-col justify-between rounded-[28px] p-6 text-left transition hover:-translate-y-1 hover:shadow-xl hover:shadow-black/10" style="background:${T.bg};color:${T.fg};${T.ring}">
      <div class="flex items-start justify-between"><span class="grid h-14 w-14 place-items-center rounded-2xl font-display text-xl font-extrabold" style="background:${T.fg};color:${T.bg}" aria-hidden="true">${esc(s.name.slice(0, 2))}</span>${ARROW}</div>
      <div class="space-y-3">
        <h2 class="font-display text-3xl font-extrabold leading-tight tracking-tight">${esc(s.name)}</h2>
        <p class="text-sm leading-snug" style="opacity:.85">${esc(s.description || '')}</p>
        <div class="flex gap-1.5" aria-label="Grades covered">${segs}</div>
        <div class="flex items-center gap-3"><div class="h-2 flex-1 overflow-hidden rounded-full" style="background:${T.track}"><div class="h-2 rounded-full" style="width:${p}%;background:${T.fill}"></div></div><span class="text-xs font-bold">${p}%</span></div>
        <p class="text-xs font-bold uppercase tracking-widest" style="opacity:.8">Grades ${first}–${last} · ${chapterCount(s)} chapters</p>
      </div></a>`;
  }).join('');
  $('view-roadmap').innerHTML = `
    <h1 class="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Your roadmap</h1>
    <p class="mt-2 max-w-xl text-muted">Pick a subject to follow it grade by grade, chapter by chapter.</p>
    <div class="mt-4 flex flex-wrap gap-2" aria-label="Grade colour key">${tierKey}</div>
    <div class="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">${tiles || '<p class="text-muted">No subjects are available for your stream yet.</p>'}</div>`;
}

/* ---------- subject tree ---------- */
function node(id, title, kind, tier, extra = '') {
  return `<div class="tree-item" style="--c:${tier.c};--k:${tier.k}">
    <div class="flex items-center gap-3 rounded-xl border-2 border-[color:var(--c)] bg-surface px-3 py-2.5 shadow-md shadow-black/10 transition hover:-translate-y-0.5 ${cls(id)}">
      <button data-check="${esc(id)}" aria-label="Toggle done: ${esc(title)}" class="chk grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 border-[color:var(--c)] text-xs font-bold"></button>
      <button data-open="${esc(id)}" class="min-w-0 flex-1 text-left">
        <span class="block text-[10px] font-bold uppercase tracking-widest" style="color:${tier.t}">${kind}</span>
        <span class="ttl block text-sm font-semibold leading-snug text-ink">${esc(title)}</span>
      </button>
    </div>${extra}</div>`;
}
function renderSubject() {
  const s = SUBJECTS[current];
  if (!s) return;
  const all = count(idsOf(current));
  const grades = (s.grades || []).map((g) => {
    const tier = TIERS[g.grade] || TIERS[9];
    const gc = count(idsOf(current, g.grade));
    const chapters = (g.chapters || []).map((c, i) => {
      const ids = c.topics.flatMap((t) => [t.topic_id, ...(t.subtopics || []).map((x) => x.subtopic_id)]);
      const cc = count(ids), open = openChapters.has(c.chapter_id);
      const topics = c.topics.map((t) => node(t.topic_id, t.topic_title, 'Topic', tier,
        t.subtopics && t.subtopics.length ? `<div class="branch">${t.subtopics.map((x) => node(x.subtopic_id, x.subtopic_title, 'Subtopic', tier)).join('')}</div>` : '')).join('');
      return `<div class="tree-item" style="--c:${tier.c};--k:${tier.k}">
        <button data-chapter="${esc(c.chapter_id)}" aria-expanded="${open}" class="flex w-full items-center gap-3 rounded-xl border-2 border-[color:var(--c)] bg-line px-3 py-3 text-left shadow-lg shadow-black/10">
          <span class="chev text-sm" style="color:${tier.t}">▶</span>
          <span class="min-w-0 flex-1"><span class="block text-[10px] font-bold uppercase tracking-widest" style="color:${tier.t}">Chapter ${i + 1}</span><span class="block font-display text-sm font-bold leading-snug text-ink">${esc(c.chapter_title)}</span></span>
          <span class="shrink-0 rounded-full bg-bg px-2 py-0.5 text-[11px] font-bold" style="color:${tier.t}">${cc.done}/${cc.total}</span>
        </button>
        <div class="branch ${open ? '' : 'hidden'}">${topics}</div></div>`;
    }).join('');
    return `<div class="tree-item" style="--c:${tier.c};--k:${tier.k}">
      <div class="rounded-2xl border-2 border-[color:var(--c)] p-4 shadow-xl shadow-black/10" style="background:${tier.f}">
        <p class="text-[10px] font-bold uppercase tracking-widest" style="color:${tier.k}">${tier.n}</p>
        <div class="flex items-center justify-between gap-3"><h2 class="font-display text-2xl font-extrabold" style="color:${tier.k}">Grade ${g.grade}</h2><span class="text-xs font-bold" style="color:${tier.k}">${gc.done}/${gc.total} · ${pct(gc)}%</span></div>
      </div>
      <div class="branch">${chapters}</div></div>`;
  }).join('');

  $('view-subject').innerHTML = `
    <div class="mx-auto max-w-3xl">
      <a href="#/roadmap" class="mb-4 inline-flex min-h-[40px] items-center gap-1 text-sm font-bold text-ink hover:underline">← All subjects</a>
      <div class="rounded-2xl border-2 border-ink bg-surface p-5 text-center shadow-xl shadow-black/10">
        <h1 class="font-display text-3xl font-extrabold text-ink">${esc(s.name)}</h1>
        <p class="mx-auto mt-2 max-w-md text-sm text-muted">${esc(s.description || '')}</p>
        <div class="mx-auto mt-4 flex max-w-sm items-center gap-3"><div class="flex-1">${bar(pct(all), '#0F2A23')}</div><span class="text-xs font-bold text-muted">${all.done}/${all.total} · ${pct(all)}%</span></div>
        <div class="mt-4 flex flex-wrap justify-center gap-3 text-[11px] text-muted">
          <span>○ Not started</span><span>✓ Done</span><span class="text-magenta">⚑ Challenging</span>
          <button id="toggleAll" class="font-bold text-cyan underline">Expand / collapse all</button>
        </div>
      </div>
      <div class="branch" style="margin-left:0">${grades}</div>
    </div>`;
}

/* ---------- exams library ---------- */
let examFilters = { grade:'', subject:'', year:'' };
let examRenderSequence = 0;
async function renderExams() {
  const sequence = ++examRenderSequence;
  const subjectOptions = Object.entries(SUBJECTS).map(([key, value]) => `<option value="${esc(key)}" ${examFilters.subject===key?'selected':''}>${esc(value.name)}</option>`).join('');
  $('view-exams').innerHTML = `<div class="m500-section-head"><div><p class="m500-eyebrow">Practice and assessment</p><h1>Examination hub</h1><p>Choose a published practice set and work through it at your own pace.</p></div><span class="m500-chip">Server-scored attempts</span></div><form id="examFilterForm" class="m500-card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"><label class="text-xs font-bold text-muted">Grade<select id="examGradeFilter" class="m500-field mt-1 w-full"><option value="">All grades</option>${[9,10,11,12].map(g=>`<option value="${g}" ${String(examFilters.grade)===String(g)?'selected':''}>Grade ${g}</option>`).join('')}</select></label><label class="text-xs font-bold text-muted">Subject<select id="examSubjectFilter" class="m500-field mt-1 w-full"><option value="">All subjects</option>${subjectOptions}</select></label><label class="text-xs font-bold text-muted">Examination year<input id="examYearFilter" class="m500-field mt-1 w-full" type="number" min="1990" max="2100" inputmode="numeric" placeholder="Any year" value="${esc(examFilters.year)}"></label><div class="flex items-end gap-2"><button class="m500-btn m500-btn-primary flex-1" type="submit">Apply filters</button><button class="m500-btn m500-btn-outline" id="examFilterReset" type="button">Reset</button></div></form><div id="examLibrary" class="m500-empty">Loading available exams…</div><section class="mt-8 m500-card p-5"><div class="flex flex-wrap items-center justify-between gap-3"><div><p class="m500-eyebrow">Your history</p><h2 class="mt-1 font-display text-xl font-extrabold">Recent attempts</h2></div></div><div id="examHistory" class="mt-4 text-sm text-muted">Loading your attempts…</div></section>`;
  const library=$('examLibrary'), history=$('examHistory');
  try{
    const params = new URLSearchParams();
    if (examFilters.grade) params.set('grade', examFilters.grade);
    if (examFilters.subject) params.set('subject', examFilters.subject);
    if (examFilters.year) params.set('year', examFilters.year);
    const queryString = params.toString();
    const [examResponse,historyResponse]=await Promise.all([
      fetch('/api/exams'+(queryString?'?'+queryString:''),{credentials:'same-origin'}),fetch('/api/exam-attempts',{credentials:'same-origin'})
    ]);
    if (sequence !== examRenderSequence) return;
    if(!examResponse.ok)throw new Error('Could not load exams');
    const data=await examResponse.json(), exams=data.exams||[];
    library.className=exams.length?'grid gap-4 sm:grid-cols-2 xl:grid-cols-3':'m500-empty';
    library.innerHTML=exams.length?exams.map(exam=>`<article class="m500-card flex min-h-[230px] flex-col justify-between p-5"><div><div class="flex flex-wrap items-center gap-2"><span class="m500-chip">${esc(exam.subjectName||'General')}</span>${exam.grade?`<span class="m500-chip">Grade ${exam.grade}</span>`:''}${exam.year?`<span class="text-xs text-muted">${exam.year}</span>`:''}</div><h2 class="mt-4 font-display text-xl font-extrabold">${esc(exam.title)}</h2><p class="mt-2 text-sm text-muted">${esc(exam.description||'Practice questions to help check your understanding.')}</p></div><div class="mt-5 flex items-center justify-between gap-3"><span class="text-xs font-bold text-muted">${exam.questionCount} questions · ${exam.durationMinutes} min</span><button data-start-exam="${esc(exam.id)}" class="m500-btn m500-btn-primary">Start exam →</button></div></article>`).join(''):'<div class="m500-empty sm:col-span-2 xl:col-span-3"><div class="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-volt text-2xl">✓</div><h2 class="mt-4 font-display text-2xl font-extrabold">Your exam library is being prepared</h2><p class="mx-auto mt-2 max-w-lg text-sm text-muted">No exams have been published yet. Once an administrator adds a question set and publishes it, it will appear here.</p><a href="#/roadmap" class="m500-btn m500-btn-primary mt-5">Continue studying</a></div>';
    if(historyResponse.ok){const h=await historyResponse.json();const attempts=h.attempts||[];history.innerHTML=attempts.length?`<div class="divide-y divide-line">${attempts.map(a=>`<div class="flex flex-wrap items-center justify-between gap-3 py-3"><div><strong>${esc(a.title)}</strong><p class="mt-1 text-xs text-muted">${esc(a.subjectName||'Exam')} · ${a.submittedAt?new Date(a.submittedAt).toLocaleDateString():'In progress'}</p></div><span class="m500-chip ${a.status==='in_progress'?'warn':''}">${a.status==='submitted'?`${Number(a.score||0)}/${Number(a.maxScore||0)} points`:a.status.replace('_',' ')}</span></div>`).join('')}</div>`:'No exam attempts yet.';}
    else history.textContent='Attempt history is temporarily unavailable.';
  }catch(err){library.className='m500-empty';library.textContent='Could not load the exam library. Check your connection and try again.';history.textContent='Attempt history is unavailable.';}
}

let activeExam = null;
let examTimer = null;
let examIndex = 0;
let examFlags = new Set();
let pendingExamSaves = new Set();
let examSaveFailures = new Set();
async function renderExamRunner(examId) {
  clearInterval(examTimer); $('view-exam').innerHTML='<div class="m500-empty">Preparing your exam…</div>';
  try{
    const startResponse=await fetch(`/api/exams/${encodeURIComponent(examId)}/attempts`,{method:'POST',credentials:'same-origin',headers:API_HEADERS,body:'{}'});
    const startData=await startResponse.json(); if(!startResponse.ok)throw new Error(startData.error||'Unable to start exam');
    const attemptId=startData.attempt.id;
    const response=await fetch(`/api/exam-attempts/${encodeURIComponent(attemptId)}`,{credentials:'same-origin'});
    const data=await response.json(); if(!response.ok)throw new Error(data.error||'Unable to load exam');
    activeExam={...data.attempt,attemptId}; examIndex=0; examFlags=new Set(); pendingExamSaves=new Set(); examSaveFailures=new Set();
    if(activeExam.status!=='in_progress')return renderExamResult(activeExam);
    renderExamQuestion();
    examTimer=setInterval(()=>{
      const remaining=Math.max(0,Math.floor((new Date(activeExam.endsAt).getTime()-Date.now())/1000));
      const clock=$('examTimer');if(clock)clock.textContent=`${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')}`;
      if(remaining<=0){clearInterval(examTimer);submitActiveExam(true);}
    },1000);
  }catch(err){$('view-exam').innerHTML=`<div class="m500-empty"><h1 class="font-display text-2xl font-extrabold">Unable to start exam</h1><p class="mt-2 text-sm text-muted">${esc(err.message)}</p><a href="#/exams" class="m500-btn m500-btn-primary mt-5">Back to exams</a></div>`;}
}
function renderExamQuestion(){
  const a=activeExam;if(!a)return;const q=a.questions[examIndex];if(!q)return renderExamResult(a);
  const answered=a.questions.filter(x=>x.answer).length, remaining=Math.max(0,Math.floor((new Date(a.endsAt).getTime()-Date.now())/1000));
  $('view-exam').innerHTML=`<div class="mb-5 flex flex-wrap items-center justify-between gap-3"><div><a href="#/exams" class="text-sm font-bold text-green underline">← Exit exam</a><p class="m500-eyebrow mt-4">Timed assessment</p><h1 class="mt-1 font-display text-2xl font-extrabold">${esc(a.exam.title)}</h1></div><div class="rounded-2xl bg-ink px-5 py-3 text-right text-white"><span class="block text-[10px] font-bold uppercase tracking-widest text-volt">Time remaining</span><strong id="examTimer" class="mt-1 block font-mono text-2xl tabular-nums">${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')}</strong></div></div>
  <div class="exam-shell"><section class="m500-card p-5 sm:p-7"><div class="flex flex-wrap items-center justify-between gap-2"><span class="m500-eyebrow">Question ${examIndex+1} of ${a.questions.length}</span><span class="m500-chip">${answered} answered</span></div><div class="m500-progress mt-3"><span style="width:${((examIndex+1)/a.questions.length)*100}%"></span></div><h2 class="mt-7 font-display text-xl font-extrabold leading-snug sm:text-2xl">${esc(q.prompt||'Question')}</h2><div class="mt-6 grid gap-3">${(q.options||[]).map((option,i)=>`<button type="button" data-exam-answer="${i}" aria-checked="${q.answer===option?'true':'false'}" role="radio" class="exam-option"><span class="exam-number">${String.fromCharCode(65+i)}</span><span class="text-sm font-semibold leading-relaxed">${esc(option)}</span></button>`).join('')}</div><div class="mt-7 flex flex-wrap items-center justify-between gap-3"><button id="examPrevious" class="m500-btn m500-btn-outline" ${examIndex===0?'disabled':''}>Previous</button><div class="flex gap-2"><button id="examFlag" class="m500-btn m500-btn-outline">${examFlags.has(q.id)?'Unflag':'Flag'} question</button><button id="examNext" class="m500-btn m500-btn-primary">${examIndex===a.questions.length-1?'Review answers':'Next question'}</button></div></div></section>
  <aside class="m500-card exam-navigator p-5" style="position:sticky;top:90px"><div class="flex items-center justify-between"><h2 class="font-display text-lg font-extrabold">Question navigator</h2><span class="text-xs text-muted">${answered}/${a.questions.length}</span></div><div class="mt-4 grid grid-cols-5 gap-2">${a.questions.map((item,i)=>`<button data-exam-jump="${i}" title="Question ${i+1}${examFlags.has(item.id)?' · flagged for review':''}" class="exam-number ${i===examIndex?'active':''}" style="width:100%;height:40px;background:${examFlags.has(item.id)?'#FFE1D9':(item.answer?'#DDEEDB':(i===examIndex?'#0F2A23':'#EDF1E8'))};color:${i===examIndex?'#C8F25A':'#0F2A23'}">${i+1}${examFlags.has(item.id)?'⚑':''}</button>`).join('')}</div><div class="mt-5 space-y-2 text-xs text-muted"><p>● Answered</p><p>○ Not answered</p><p>⚑ Flagged for review</p></div><button id="examSubmit" class="m500-btn m500-btn-volt mt-6 w-full">Submit exam</button><p class="mt-2 text-[11px] text-muted">Answers are saved to your account as you work.</p></aside></div>`;
}
async function saveExamAnswer(question,answer){
  if(!activeExam||!question)return;question.answer=answer;
  const pending=(async()=>{
    const r=await fetch(`/api/exam-attempts/${activeExam.attemptId}/answers`,{method:'PUT',credentials:'same-origin',headers:API_HEADERS,body:JSON.stringify({questionId:question.id,answer})});
    if(!r.ok)throw new Error('answer_not_saved');
  })();
  pendingExamSaves.add(pending);
  try{await pending;examSaveFailures.delete(question.id);}catch{examSaveFailures.add(question.id);const note=document.querySelector('#view-exam .text-muted');if(note)note.textContent='Connection interrupted. Your latest answer may not have saved yet. Reselect it after reconnecting.';}
  finally{pendingExamSaves.delete(pending);}
}
async function submitActiveExam(auto=false){
  if(!activeExam)return;
  if(!auto&&!confirm('Submit this exam? You cannot change answers after submission.'))return;
  clearInterval(examTimer);
  try{
    await Promise.all([...pendingExamSaves]);
    if(examSaveFailures.size && !auto) throw new Error('answers_not_saved');
    const r=await fetch(`/api/exam-attempts/${activeExam.attemptId}/submit`,{method:'POST',credentials:'same-origin',headers:API_HEADERS,body:'{}'});
    const data=await r.json();if(!r.ok)throw new Error(data.error||'Submit failed');activeExam.result=data.result;activeExam.status=data.result.status;activeExam.score=data.result.score;activeExam.maxScore=data.result.maxScore;renderExamResult(activeExam);
  } catch(error){renderExamQuestion();alert(error.message==='answers_not_saved'?'Some answers have not been saved. Reconnect and reselect those answers before submitting.':'The exam could not be submitted. Check your connection and try again.');}
}
function renderExamResult(a){
  clearInterval(examTimer);const r=a.result||{};const score=Number(a.score??r.score??0),max=Number(a.maxScore??r.maxScore??0),pctScore=max?Math.round(score/max*100):0;
  $('view-exam').innerHTML=`<div class="mx-auto max-w-2xl m500-card p-7 text-center sm:p-10"><span class="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-volt text-3xl">✓</span><p class="m500-eyebrow mt-5">Assessment completed</p><h1 class="mt-2 font-display text-3xl font-extrabold">${esc(a.exam.title)}</h1><p class="mt-5 font-display text-5xl font-extrabold tabular-nums">${score} <span class="text-2xl text-muted">/ ${max}</span></p><p class="mt-2 text-sm text-muted">${pctScore}% score · ${a.status==='expired'?'Time expired':'Submitted successfully'}</p><div class="m500-progress mt-6"><span style="width:${pctScore}%"></span></div><div class="mt-7 flex flex-wrap justify-center gap-3"><a href="#/exams" class="m500-btn m500-btn-primary">Back to exams</a><a href="#/roadmap" class="m500-btn m500-btn-outline">Continue learning</a></div></div>`;
}

/* ---------- profile ---------- */
function renderProfile() {
  const streamName = profile.stream === 'natural' ? 'Natural Science' : profile.stream === 'social' ? 'Social Science' : '-';
  const all = count(Object.keys(INDEX));
  const hard = hardIds();
  const field = 'mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-base text-ink outline-none focus:border-ink';
  const selectedSchool = schoolOptions.find((school) => school.id === profile.schoolId) ||
    schoolOptions.find((school) => school.name.toLowerCase() === String(profile.school || '').trim().toLowerCase());
  const schoolChoice = selectedSchool ? selectedSchool.id : (profile.school ? '__missing__' : '');
  const schoolOptionsHtml = `<option value="">Choose school</option>${schoolOptions.map((school) =>
    `<option value="${esc(school.id)}" ${selectedSchool && selectedSchool.id === school.id ? 'selected' : ''}>${esc(school.name)}</option>`
  ).join('')}<option value="__missing__" ${schoolChoice === '__missing__' ? 'selected' : ''}>My school isn't listed</option>`;
  const identity = editingProfile ? `
    <div class="mt-4 space-y-4">
      <label class="block text-sm font-bold">Name<input id="nameInput" maxlength="80" autocomplete="name" value="${esc(profile.name || (ME && ME.name) || '')}" class="${field}"></label>
      <label class="block text-sm font-bold">Username<input id="usernameInput" maxlength="30" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(profile.username || '')}" placeholder="your_username" class="${field}"><span class="text-xs font-normal text-muted">Lowercase letters, numbers, and underscores. Changes are limited to once every 30 days.</span></label>
      <label class="block text-sm font-bold">Grade
        <select id="gradeInput" class="${field}"><option value="">Choose…</option>${[9, 10, 11, 12].map((g) => `<option value="${g}" ${Number(profile.grade) === g ? 'selected' : ''}>Grade ${g}</option>`).join('')}</select></label>
      <label class="block text-sm font-bold">School<select id="schoolInput" class="${field}">${schoolOptionsHtml}</select>
        <input id="schoolNameInput" maxlength="120" value="${schoolChoice === '__missing__' ? esc(profile.school || '') : ''}" placeholder="Enter your school name" class="${field} ${schoolChoice === '__missing__' ? '' : 'hidden'}" aria-label="School name not listed"></label>
      <fieldset><legend class="text-sm font-bold">Field</legend><div class="mt-1 flex flex-wrap gap-4 text-sm">
        <label class="inline-flex items-center gap-2"><input type="radio" name="streamInput" value="natural" id="streamNatural" ${profile.stream === 'natural' ? 'checked' : ''}> Natural Science</label>
        <label class="inline-flex items-center gap-2"><input type="radio" name="streamInput" value="social" id="streamSocial" ${profile.stream === 'social' ? 'checked' : ''}> Social Science</label></div></fieldset>
      <div class="flex flex-wrap items-center gap-3">
        <button id="profileSaveBtn" type="button" class="min-h-[44px] rounded-full bg-ink px-6 text-sm font-bold text-white hover:bg-cyan disabled:opacity-50">Save</button>
        ${profileSaved ? '<button id="profileCancelBtn" type="button" class="min-h-[44px] rounded-full border-2 border-ink px-5 text-sm font-bold hover:bg-ink hover:text-white">Cancel</button>' : ''}
        <span id="saveNote" class="text-sm text-muted" role="status"></span>
      </div></div>` : `
    <dl class="mt-4 grid grid-cols-2 gap-4 text-sm">
      <div><dt class="text-xs font-bold uppercase tracking-widest text-muted">Name</dt><dd class="mt-0.5 font-semibold">${esc(profile.name || (ME && ME.name) || '-')}</dd></div>
      <div><dt class="text-xs font-bold uppercase tracking-widest text-muted">Username</dt><dd class="mt-0.5 font-semibold">@${esc(profile.username || '-')}</dd></div>
      <div><dt class="text-xs font-bold uppercase tracking-widest text-muted">Grade</dt><dd class="mt-0.5 font-semibold">${esc(profile.grade ?? '-')}</dd></div>
      <div><dt class="text-xs font-bold uppercase tracking-widest text-muted">School</dt><dd class="mt-0.5 font-semibold">${esc(profile.school || '-')}</dd></div>
      <div><dt class="text-xs font-bold uppercase tracking-widest text-muted">Field</dt><dd class="mt-0.5 font-semibold">${streamName}</dd></div>
    </dl>
    <div class="mt-4 flex items-center gap-3"><button id="profileEditBtn" type="button" class="min-h-[44px] rounded-full border-2 border-ink px-5 text-sm font-bold hover:bg-ink hover:text-white">Edit</button><span id="saveNote" class="text-sm text-muted" role="status"></span></div>`;

  const gradeStats = Object.entries(SUBJECTS).flatMap(([key, s]) => (s.grades || []).map((g) => {
    const c = count(idsOf(key, g.grade)), t = TIERS[g.grade] || TIERS[9];
    return `<div><div class="mb-1 flex justify-between text-xs"><span class="font-bold" style="color:${t.t}">${esc(s.name)} · G${g.grade}</span><span class="text-muted">${c.done}/${c.total}</span></div>${bar(pct(c), t.c)}</div>`;
  })).join('');
  const hardList = hard.length
    ? hard.map((i) => `<li class="flex items-center justify-between gap-3 py-2 text-sm"><button data-goto="${esc(i)}" class="text-left hover:underline">${esc(INDEX[i].title)}</button><span class="shrink-0 rounded px-2 py-0.5 text-[10px] font-bold" style="background:${TIERS[INDEX[i].grade].f};color:${TIERS[INDEX[i].grade].k}">${esc(INDEX[i].subject)} · G${INDEX[i].grade}</span></li>`).join('')
    : '<li class="py-2 text-sm text-muted">Nothing marked challenging yet.</li>';

  $('view-profile').innerHTML = `
    <h1 class="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Profile</h1>
    <div class="mt-6 grid gap-6 lg:grid-cols-2">
      <section class="m500-card p-5" aria-labelledby="pInfo"><h2 id="pInfo" class="font-display text-xl font-extrabold">About you</h2>${identity}
        <p class="mt-4 text-xs text-muted">${esc((ME && ME.email) || '')}</p></section>
      <section class="m500-card p-5" aria-labelledby="pProg"><h2 id="pProg" class="font-display text-xl font-extrabold">Academic progress</h2>
        <div class="mt-3 mb-1 flex justify-between text-xs text-muted"><span>${all.done}/${all.total} topics</span><span>${pct(all)}%</span></div>${bar(pct(all), '#1F6B4F', 'h-3')}
        <div class="mt-5 space-y-3">${gradeStats}</div></section>
      <section id="profileActivity" class="m500-card p-5 lg:col-span-2" aria-labelledby="pActivity"><h2 id="pActivity" class="font-display text-xl font-extrabold">Learning activity</h2><p class="mt-2 text-sm text-muted">Loading your recent activity…</p></section>
      <section id="profileSocialSettings" class="m500-card p-5 lg:col-span-2" aria-labelledby="pSocial"><h2 id="pSocial" class="font-display text-xl font-extrabold">Student profile settings</h2><p class="mt-2 text-sm text-muted">Loading your profile settings…</p></section>
      <section class="m500-card p-5 lg:col-span-2" aria-labelledby="pHard"><h2 id="pHard" class="font-display text-xl font-extrabold">Challenging topics</h2><ul class="mt-2 divide-y divide-line">${hardList}</ul></section>
    </div>`;
  loadProfileDetails();
}


async function loadProfileDetails() {
  const activityTarget = $('profileActivity');
  const socialTarget = $('profileSocialSettings');
  try {
    const [profileResponse, activityResponse] = await Promise.all([
      fetch('/api/socials/me', { credentials: 'same-origin' }),
      fetch('/api/learning/overview', { credentials: 'same-origin' })
    ]);
    if (socialTarget && profileResponse.ok) {
      const payload = await profileResponse.json();
      const p = payload.profile || {};
      const avatar = typeof p.avatarUrl === 'string' && /^https:\/\//i.test(p.avatarUrl) ? p.avatarUrl : '';
      const cover = typeof p.coverUrl === 'string' && /^https:\/\//i.test(p.coverUrl) ? p.coverUrl : '';
      socialTarget.innerHTML = `<div class="mt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(260px,.8fr)]">
        <div>${cover ? `<div class="mb-4 h-24 overflow-hidden rounded-xl bg-bg"><img src="${esc(cover)}" alt="Profile cover" class="h-full w-full object-cover"></div>` : ''}
          <div class="flex flex-wrap items-center gap-4"><div class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-ink font-display text-2xl font-extrabold text-volt">${avatar ? `<img src="${esc(avatar)}" alt="Profile avatar" class="h-full w-full object-cover">` : esc(String(p.name || 'M').charAt(0).toUpperCase())}</div><div><h3 class="font-display text-lg font-extrabold">${esc(p.name || 'Student')}</h3><p class="text-xs text-muted">@${esc(p.username || '')} · ${esc(p.visibility || 'public')} profile</p></div></div>
          <div class="mt-5 grid grid-cols-3 gap-2"><div class="rounded-xl bg-bg p-3"><strong class="block font-display text-2xl">${Number(p.followers || 0)}</strong><span class="text-[11px] text-muted">Followers</span></div><div class="rounded-xl bg-bg p-3"><strong class="block font-display text-2xl">${Number(p.following || 0)}</strong><span class="text-[11px] text-muted">Following</span></div><div class="rounded-xl bg-bg p-3"><strong class="block font-display text-2xl">${Number(p.friends || 0)}</strong><span class="text-[11px] text-muted">Friends</span></div></div>
          <p class="mt-4 text-sm text-muted">${esc(p.bio || 'Add a short bio to introduce yourself to the MATRIC500 community.')}</p></div>
        <form id="profileSocialForm" class="space-y-3"><label class="block text-xs font-bold">Short bio<textarea id="profileBio" class="m500-field mt-1" rows="3" maxlength="300" placeholder="A short introduction…">${esc(p.bio || '')}</textarea></label>
          <label class="block text-xs font-bold">Avatar image URL<input id="profileAvatarUrl" class="m500-field mt-1" type="url" maxlength="2048" value="${esc(avatar)}" placeholder="https://…"></label>
          <label class="block text-xs font-bold">Cover image URL<input id="profileCoverUrl" class="m500-field mt-1" type="url" maxlength="2048" value="${esc(cover)}" placeholder="https://…"></label>
          <label class="block text-xs font-bold">Profile visibility<select id="profileVisibility" class="m500-field mt-1"><option value="public" ${p.visibility === 'public' ? 'selected' : ''}>Public</option><option value="private" ${p.visibility === 'private' ? 'selected' : ''}>Private</option></select></label>
          <div class="flex flex-wrap items-center gap-3"><button class="m500-btn m500-btn-primary" type="submit">Save profile settings</button><span id="profileSocialStatus" class="text-xs text-muted" role="status"></span></div><p class="text-[10px] text-muted">Image URLs must use HTTPS. Use an image host you trust.</p></form></div>`;
    } else if (socialTarget) {
      socialTarget.innerHTML = '<p class="mt-2 text-sm text-muted">Profile settings are unavailable right now.</p>';
    }
    if (activityTarget && activityResponse.ok) {
      const data = await activityResponse.json();
      const counts = new Map((data.activity || []).map(item => [item.day, Number(item.events || 0)]));
      const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const today = Object.fromEntries(todayParts.map(part => [part.type, part.value]));
      const latest = new Date(`${today.year}-${today.month}-${today.day}T12:00:00Z`);
      const days = Array.from({ length: 90 }, (_, i) => { const d = new Date(latest); d.setDate(latest.getDate() - (89 - i)); return d.toISOString().slice(0, 10); });
      const fills = ['#EDF1E8', '#D7E9AC', '#A9D46A', '#5E9E68', '#0F2A23'];
      const cells = days.map(day => { const n = counts.get(day) || 0; const level = n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4; return `<span title="${day}: ${n} recorded activities" aria-label="${day}: ${n} activities" class="h-3.5 rounded-[3px]" style="background:${fills[level]}"></span>`; }).join('');
      const stats = data.stats || {};
      activityTarget.innerHTML = `<div class="mt-4 grid gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(210px,.7fr)]"><div><div class="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5">${cells}</div><div class="mt-3 flex items-center justify-between text-[10px] text-muted"><span>Past 90 days</span><span>More activity → darker</span></div></div><div class="grid grid-cols-3 gap-2 md:grid-cols-1"><div class="rounded-xl bg-bg p-3"><strong class="font-display text-2xl">${Number(stats.topics_completed || 0)}</strong><p class="text-[11px] text-muted">Topics completed</p></div><div class="rounded-xl bg-bg p-3"><strong class="font-display text-2xl">${Number(stats.exams_submitted || 0)}</strong><p class="text-[11px] text-muted">Exams submitted</p></div><div class="rounded-xl bg-bg p-3"><strong class="font-display text-2xl">${Number(stats.notes_saved || 0)}</strong><p class="text-[11px] text-muted">Notes saved</p></div></div></div>`;
    } else if (activityTarget) {
      activityTarget.innerHTML = '<p class="mt-2 text-sm text-muted">Learning activity is unavailable right now.</p>';
    }
  } catch (error) {
    if (activityTarget) activityTarget.innerHTML = '<p class="mt-2 text-sm text-muted">Learning activity is unavailable right now.</p>';
    if (socialTarget) socialTarget.innerHTML = '<p class="mt-2 text-sm text-muted">Profile settings are unavailable right now.</p>';
  }
}

async function saveSocialProfile(event) {
  event.preventDefault();
  const status = $('profileSocialStatus');
  if (status) status.textContent = 'Saving…';
  try {
    const response = await fetch('/api/socials/me', {
      method: 'PUT', credentials: 'same-origin', headers: API_HEADERS,
      body: JSON.stringify({ bio: $('profileBio').value.trim(), avatarUrl: $('profileAvatarUrl').value.trim(), coverUrl: $('profileCoverUrl').value.trim(), visibility: $('profileVisibility').value })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'save_failed');
    if (status) status.textContent = 'Profile settings saved.';
    loadProfileDetails();
  } catch (error) {
    if (status) status.textContent = error.message === 'bad_request' ? 'Check the image URLs and bio (HTTPS image URLs only).' : 'Could not save profile settings.';
  }
}

async function saveProfile() {
  const name = $('nameInput').value.trim();
  const username = $('usernameInput').value.trim().toLowerCase();
  const gradeValue = $('gradeInput').value;
  const schoolChoice = $('schoolInput').value;
  const schoolName = $('schoolNameInput').value.trim();
  const stream = document.querySelector('input[name="streamInput"]:checked')?.value || null;
  const grade = gradeValue ? Number(gradeValue) : null;
  const btn = $('profileSaveBtn');
  if (name.length < 1 || name.length > 80 || !/^[a-z0-9_]{3,30}$/.test(username) || !schoolChoice || (grade !== null && ![9, 10, 11, 12].includes(grade)) ||
      (schoolChoice === '__missing__' && (schoolName.length < 1 || schoolName.length > 120))) {
    $('saveNote').textContent = 'Check your name, username, grade, and school.';
    return;
  }
  btn.disabled = true;
  $('saveNote').textContent = '';
  try {
    const school = schoolOptions.find((item) => item.id === schoolChoice);
    const profileData = {
      name, username, grade, stream,
      schoolId: schoolChoice === '__missing__' ? null : schoolChoice || null,
      schoolName: schoolChoice === '__missing__' ? schoolName : '',
    };
    const r = await fetch('/api/profile', { method: 'PUT', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify(profileData) });
    if (!r.ok) {
      const result = await r.json().catch(() => ({}));
      throw new Error(result.error || 'save_failed');
    }
    profile = { name, username, grade, school: school ? school.name : schoolChoice === '__missing__' ? '' : '', schoolId: school ? school.id : null, stream };
    profileSaved = true; editingProfile = false;
    renderProfile();
    $('saveNote').textContent = 'Saved';
  } catch (error) {
    btn.disabled = false;
    const saveMessages = {
      username_taken: 'That username is unavailable. Try another one.',
      username_cooldown: 'You can change your username once every 30 days.',
      bad_username: 'Use 3–30 lowercase letters, numbers, or underscores.',
      school_not_found: 'That school is no longer available. Choose it again.',
      database_unavailable: 'The database is temporarily unavailable. Please try again shortly.',
      bad_request: 'Check the profile fields and try again.',
    };
    $('saveNote').textContent = saveMessages[error.message] || 'Could not save. Try again.';
  }
}

/* ---------- node modal and reconstructed content ---------- */
let activeId = null;
function toggleModal(id, on) {
  const el = $(id);
  el.classList.toggle('hidden', !on);
  el.classList.toggle('flex', on);
  document.body.style.overflow = on ? 'hidden' : '';
}
function renderContentValue(value) {
  if (value === null || value === undefined || value === '') return '';
  if (Array.isArray(value)) return value.map(renderContentValue).join('');
  if (typeof value === 'object') {
    const text = value.text || value.content || value.label || value.name || '';
    return text ? `<li>${esc(text)}</li>` : '';
  }
  return `<li>${esc(value)}</li>`;
}
function renderQuestion(item, index) {
  if (typeof item === 'string') return `<li>${esc(item)}</li>`;
  if (!item || typeof item !== 'object') return '';
  const number = item.number ? `<span class="mr-1 font-bold">${esc(item.number)}.</span>` : '';
  const text = item.text || item.prompt || item.content || '';
  const options = Array.isArray(item.options) && item.options.length
    ? `<ul class="mt-1 list-[lower-alpha] pl-5 text-sm">${item.options.map((option) => `<li>${esc(typeof option === 'string' ? option : option.text || option.label || '')}</li>`).join('')}</ul>` : '';
  return `<li>${number}${esc(text || `Item ${index + 1}`)}${options}</li>`;
}
function renderContentBlock(block, index) {
  if (!block || typeof block !== 'object') return '';
  const type = String(block.type || 'content').replace(/[_-]+/g, ' ');
  const label = block.label || block.term || block.caption || type;
  const text = block.text || block.prompt || block.instructions || block.definition || block.content || '';
  const sourceText = !text && Array.isArray(block.resolved_source_items)
    ? block.resolved_source_items.map((item) => item && item.content).filter(Boolean).join(' ') : '';
  const body = text || sourceText;
  const questions = Array.isArray(block.questions) ? block.questions : (Array.isArray(block.items) ? block.items : []);
  const table = Array.isArray(block.rows) ? `<div class="mt-3 overflow-x-auto"><table class="min-w-full border-collapse text-left text-xs"><thead>${Array.isArray(block.headers) && block.headers.length ? `<tr>${block.headers.map((cell) => `<th class="border border-line bg-bg px-2 py-2">${esc(cell)}</th>`).join('')}</tr>` : ''}</thead><tbody>${block.rows.map((row) => `<tr>${(Array.isArray(row) ? row : [row]).map((cell) => `<td class="border border-line px-2 py-2">${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  const questionList = questions.length ? `<ol class="mt-2 list-decimal space-y-1 pl-5 text-sm">${questions.map(renderQuestion).join('')}</ol>` : '';
  const assetNote = block.asset ? `<p class="mt-2 text-xs text-muted">Illustration reference: ${esc(block.asset.path || block.asset.name || 'image asset')}. The reconstructed archive did not include the image file.</p>` : '';
  const extraItems = !questions.length && Array.isArray(block.list_items) && block.list_items.length
    ? `<ul class="mt-2 list-disc space-y-1 pl-5 text-sm">${renderContentValue(block.list_items)}</ul>` : '';
  if (!body && !table && !questionList && !assetNote && !extraItems) return '';
  return `<section class="mb-3 rounded-xl border border-line bg-surface p-3">
    <p class="text-[10px] font-extrabold uppercase tracking-widest text-cyan">${esc(label)}</p>
    ${body ? `<p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">${esc(body)}</p>` : ''}
    ${questionList}${extraItems}${table}${assetNote}
  </section>`;
}
function renderNodeContent(n) {
  const blocks = Array.isArray(n.blocks) ? n.blocks : [];
  const competencies = Array.isArray(n.learningCompetencies) ? n.learningCompetencies.filter(Boolean) : [];
  const renderedBlocks = blocks.map(renderContentBlock).filter(Boolean).join('');
  const outcomes = competencies.length ? `<section class="mb-3 rounded-xl border border-line bg-bg p-3"><p class="text-[10px] font-extrabold uppercase tracking-widest text-cyan">Learning outcomes</p><ul class="mt-2 list-disc space-y-1 pl-5 text-sm">${competencies.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></section>` : '';
  const summary = n.contentText || (!blocks.length ? n.exp : '');
  const summaryHtml = summary ? `<p class="mb-3 whitespace-pre-wrap text-sm leading-relaxed text-ink">${esc(summary)}</p>` : '';
  const content = summaryHtml + outcomes + renderedBlocks;
  return content || '<p class="text-sm leading-relaxed text-muted">No reconstructed explanation is available for this item yet.</p>';
}
async function openNode(id) {
  const n = INDEX[id]; if (!n) return;
  const t = TIERS[n.grade] || TIERS[9];
  activeId = id;
  $('nmBox').style.borderColor = t.c;
  Object.assign($('nmKind').style, { background: t.f, color: t.k });
  $('nmKind').textContent = `${n.kind} · Grade ${n.grade}`;
  $('nmTitle').textContent = n.title;
  toggleModal('nodeModal', true);

  const cached = contentCache.get(id);
  if (cached) {
    $('nmText').innerHTML = renderNodeContent({ ...n, ...cached, blocks: cached.content_blocks || [], contentText: cached.content_text || '', learningCompetencies: cached.learning_competencies || [] });
    return;
  }
  if (!n.hasContent) {
    $('nmText').innerHTML = renderNodeContent(n);
    return;
  }
  $('nmText').innerHTML = '<p class="text-sm text-muted">Loading lesson content…</p>';
  try {
    const response = await fetch(`/api/content/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Content request failed (${response.status})`);
    const content = await response.json();
    contentCache.set(id, content);
    if (activeId !== id || $('nodeModal').classList.contains('hidden')) return;
    $('nmText').innerHTML = renderNodeContent({ ...n, ...content, blocks: content.content_blocks || [], contentText: content.content_text || '', learningCompetencies: content.learning_competencies || [] });
  } catch (err) {
    if (activeId === id) $('nmText').innerHTML = '<p class="text-sm text-muted">Could not load this lesson content. Check your connection and try opening the topic again.</p>';
  }
}
function setStatus(id, value) {
  const previous = status(id);
  if (value) progress[id] = value; else delete progress[id];
  if (value && value !== previous && (value === 'done' || value === 'challenging')) {
    fetch('/api/learning/activity', { method:'POST', credentials:'same-origin', headers:API_HEADERS, body:JSON.stringify({ type:value === 'done' ? 'topic_completed' : 'topic_challenging', contentId:id }) }).catch(() => {});
  }
  syncProgress();
  if (!$('view-subject').classList.contains('hidden')) renderSubject();
}

/* ---------- dedicated lesson reader and notes ---------- */
async function renderReader(id) {
  lastReaderTopicId = id;
  const n=INDEX[id]; if(!n){goto('#/roadmap');return;}
  show('reader','roadmap',n.title); $('view-reader').innerHTML='<div class="m500-empty">Loading lesson…</div>';
  let content=contentCache.get(id);
  try{
    if(!content&&n.hasContent){const r=await fetch(`/api/content/${encodeURIComponent(id)}`,{credentials:'same-origin'});if(r.ok){content=await r.json();contentCache.set(id,content);}}
    const notesResponse=await fetch(`/api/learning/notes?contentId=${encodeURIComponent(id)}`,{credentials:'same-origin'});
    const notesData=notesResponse.ok?await notesResponse.json():{notes:[]};
    const nodes=Object.keys(INDEX).filter(x=>INDEX[x].key===n.key);const at=nodes.indexOf(id),previous=nodes[at-1],next=nodes[at+1];
    const lesson=renderNodeContent({...n,...content,blocks:content?.content_blocks||[],contentText:content?.content_text||n.contentText||'',learningCompetencies:content?.learning_competencies||[]});
    $('view-reader').innerHTML=`<div class="mb-5 flex flex-wrap items-center justify-between gap-3"><div><a href="#/subject/${esc(encodeURIComponent(n.key))}" class="text-sm font-bold text-green underline">← ${esc(n.subject)} roadmap</a><p class="m500-eyebrow mt-4">Grade ${n.grade} · ${esc(n.kind)}</p><h1 class="mt-1 font-display text-3xl font-extrabold">${esc(n.title)}</h1></div><div class="flex flex-wrap gap-2"><button data-ask-ai="${esc(id)}" class="m500-btn m500-btn-outline">Ask AI Tutor</button><button data-reader-status="challenging" class="m500-btn m500-btn-outline">⚑ Challenging</button><button data-reader-status="done" class="m500-btn m500-btn-volt">✓ Mark as done</button></div></div>
      <div class="reader-layout"><aside class="reader-pane reader-toc"><p class="m500-eyebrow">Lesson navigation</p><h2 class="mt-2 font-display text-lg font-extrabold">${esc(n.subject)}</h2><p class="mt-1 text-xs text-muted">Grade ${n.grade}</p><div class="mt-4 space-y-2">${previous?`<button data-reader="${esc(previous)}" class="w-full rounded-xl bg-bg p-3 text-left text-xs font-bold">← ${esc(INDEX[previous].title)}</button>`:''}<div class="rounded-xl border border-green bg-sage p-3 text-xs font-extrabold" style="background:#E9EFE1">${esc(n.title)}</div>${next?`<button data-reader="${esc(next)}" class="w-full rounded-xl bg-bg p-3 text-left text-xs font-bold">${esc(INDEX[next].title)} →</button>`:''}</div><a href="#/roadmap" class="mt-5 inline-block text-xs font-bold text-green underline">All subjects</a></aside>
      <article class="reader-pane reader-content-pane"><div class="reader-content"><div class="mb-5 flex items-center justify-between"><span class="m500-chip">Learning material</span><span class="text-xs text-muted">MATRIC500</span></div>${lesson}<div class="mt-8 flex justify-between gap-3">${previous?`<button data-reader="${esc(previous)}" class="m500-btn m500-btn-outline">Previous</button>`:'<span></span>'}${next?`<button data-reader="${esc(next)}" class="m500-btn m500-btn-primary">Next topic →</button>`:''}</div></div></article>
      <aside class="reader-pane reader-notes-pane"><p class="m500-eyebrow">Your notes</p><h2 class="mt-1 font-display text-xl font-extrabold">Capture an idea</h2><form id="readerNoteForm" class="mt-4 space-y-3"><label class="block text-xs font-bold">Note title<input id="readerNoteTitle" class="m500-field mt-1" maxlength="160" placeholder="Key idea"></label><label class="block text-xs font-bold">Note<textarea id="readerNoteBody" class="m500-field mt-1" rows="5" maxlength="5000" placeholder="Write your own summary or question…" required></textarea></label><button class="m500-btn m500-btn-primary w-full" type="submit">Save note</button><p id="readerNoteStatus" class="text-xs text-muted" role="status"></p></form><div class="mt-6"><h3 class="font-display text-base font-extrabold">Saved notes</h3><div class="notes-grid mt-3 space-y-2">${(notesData.notes||[]).map(note=>`<div class="reader-note"><div class="flex items-start justify-between gap-2"><strong class="text-sm">${esc(note.title||'Note')}</strong><button data-delete-note="${note.id}" class="text-xs font-bold text-danger underline">Delete</button></div><p class="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">${esc(note.body)}</p></div>`).join('')||'<p class="text-xs text-muted">Your saved notes will appear here.</p>'}</div></div></aside></div>`;
    fetch('/api/learning/activity',{method:'POST',credentials:'same-origin',headers:API_HEADERS,body:JSON.stringify({type:'topic_opened',contentId:id})}).catch(()=>{});
  }catch(err){$('view-reader').innerHTML='<div class="m500-empty">This lesson could not be loaded. Return to the roadmap and try again.</div>';}
}
async function saveReaderNote(event){
  event.preventDefault();const title=$('readerNoteTitle').value.trim(),body=$('readerNoteBody').value.trim(),id=(location.hash.split('/')[2]||'');
  if(!body)return;const statusEl=$('readerNoteStatus');statusEl.textContent='Saving…';
  try{const r=await fetch('/api/learning/notes',{method:'POST',credentials:'same-origin',headers:API_HEADERS,body:JSON.stringify({contentId:decodeURIComponent(id),title,body})});const data=await r.json();if(!r.ok)throw new Error(data.error||'save_failed');renderReader(decodeURIComponent(id));}
  catch{statusEl.textContent='Could not save this note. Try again.';}
}

/* ---------- onboarding tour ---------- */
const ICON = (p) => '<span class="grid h-14 w-14 place-items-center rounded-2xl bg-volt"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0F2A23" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg></span>';
const STEPS = [
  { i: ICON('<path d="M12 21V11M12 11 7 6M12 11l5-5M5 21h14"/>'), t:'Follow the tree', d:'Your subject is the root. Each grade is a branch, each chapter a sub-branch. Tap a chapter card to open or close its topics, or use “Expand / collapse all”.' },
  { i: ICON('<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/>'), t:'Read the colours', d:'Grade 9 is lime, Grade 10 mint, Grade 11 coral and Grade 12 deep green, so you always know which level you are on.' },
  { i: ICON('<path d="m5 12 5 5 9-10"/>'), t:'Track your progress', d:'Tap the circle on any card to mark it done. Open a card to set it as Done, Not started or Challenging. Dashed coral cards are the ones to revisit.' },
  { i: ICON('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/>'), t:'Read milestones', d:'Tap a card’s title to read a short explanation. Counters on each chapter and grade show how far you have come.' },
];
let step = 0;
function startTour() { step = 0; renderStep(); toggleModal('tourModal', true); }
function endTour() { toured = true; store.set('m500_tour_done', true); toggleModal('tourModal', false); }
function renderStep() {
  const s = STEPS[step];
  $('tourStep').textContent = `Step ${step + 1} of ${STEPS.length}`;
  $('tourIcon').innerHTML = s.i; $('tourTitle').textContent = s.t; $('tourText').textContent = s.d;
  $('tourDots').innerHTML = STEPS.map((_, i) => `<span class="h-2 w-2 rounded-full ${i === step ? 'bg-ink' : 'bg-line'}"></span>`).join('');
  $('tourBack').classList.toggle('invisible', step === 0);
  $('tourNext').textContent = step === STEPS.length - 1 ? 'Got it' : 'Next';
}

/* ---------- events (delegated, so re-rendering views never loses handlers) ---------- */
document.addEventListener('click', (e) => {
  const q = (s) => e.target.closest(s);
  if (q('#signoutBtn')) return signOut();
  if (q('#helpBtn')) return startTour();
  if (q('[data-reader]')) return goto('#/reader/' + encodeURIComponent(q('[data-reader]').dataset.reader));
  if (q('#nmReadFull')) { const id=activeId; toggleModal('nodeModal',false); return goto('#/reader/' + encodeURIComponent(id)); }
  if (q('[data-ask-ai]')) { lastReaderTopicId=q('[data-ask-ai]').dataset.askAi; return goto('#/ai'); }
  if (q('[data-reader-status]')) { const value=q('[data-reader-status]').dataset.readerStatus; const readerId=decodeURIComponent(location.hash.split('/')[2]||''); setStatus(readerId,value); return renderReader(readerId); }
  if (q('#examFilterReset')) { e.preventDefault(); examFilters = { grade:'', subject:'', year:'' }; return renderExams(); }
  if (q('[data-start-exam]')) return goto('#/exam/' + encodeURIComponent(q('[data-start-exam]').dataset.startExam));
  if (q('[data-exam-answer]')) { const question=activeExam&&activeExam.questions[examIndex],option=Number(q('[data-exam-answer]').dataset.examAnswer); if(question&&question.options[option]!=null){saveExamAnswer(question,question.options[option]);renderExamQuestion();} return; }
  if (q('[data-exam-jump]')) { examIndex=Number(q('[data-exam-jump]').dataset.examJump); return renderExamQuestion(); }
  if (q('#examPrevious')) { examIndex=Math.max(0,examIndex-1); return renderExamQuestion(); }
  if (q('#examNext')) { examIndex=Math.min(activeExam.questions.length-1,examIndex+1); return renderExamQuestion(); }
  if (q('#examFlag')) { const id=activeExam.questions[examIndex].id; examFlags.has(id)?examFlags.delete(id):examFlags.add(id); return renderExamQuestion(); }
  if (q('#examSubmit')) return submitActiveExam(false);
  if (q('[data-delete-note]')) { const id=q('[data-delete-note]').dataset.deleteNote; if(confirm('Delete this note?')) fetch('/api/learning/notes/'+id,{method:'DELETE',credentials:'same-origin',headers:API_HEADERS}).then(r=>r.ok?renderReader(decodeURIComponent(location.hash.split('/')[2]||'')):alert('Could not delete note.')); return; }
  if (q('[data-check]')) { const id = q('[data-check]').dataset.check; return setStatus(id, status(id) === 'done' ? '' : 'done'); }
  if (q('[data-open]')) return openNode(q('[data-open]').dataset.open);
  if (q('[data-goto]')) {
    const id = q('[data-goto]').dataset.goto, n = INDEX[id]; if (!n) return;
    goto('#/subject/' + encodeURIComponent(n.key)); return openNode(id);
  }
  if (q('[data-chapter]')) {
    const b = q('[data-chapter]'), id = b.dataset.chapter, open = !openChapters.has(id);
    open ? openChapters.add(id) : openChapters.delete(id);
    b.setAttribute('aria-expanded', open); return b.nextElementSibling.classList.toggle('hidden', !open);
  }
  if (q('#toggleAll')) {
    const ids = SUBJECTS[current].grades.flatMap((g) => g.chapters.map((c) => c.chapter_id));
    const anyClosed = ids.some((i) => !openChapters.has(i));
    ids.forEach((i) => (anyClosed ? openChapters.add(i) : openChapters.delete(i)));
    return renderSubject();
  }
  if (q('#nmActions [data-set]')) { setStatus(activeId, q('[data-set]').dataset.set); return toggleModal('nodeModal', false); }
  if (q('[data-close]') || e.target.id === 'nodeModal') return toggleModal('nodeModal', false);
  if (q('#tourNext')) return step === STEPS.length - 1 ? endTour() : (step++, renderStep());
  if (q('#tourBack')) return (step--, renderStep());
  if (q('#tourSkip')) return endTour();
  if (q('#toTop')) return window.scrollTo({ top: 0, behavior: 'smooth' });
  if (q('#profileSaveBtn')) return saveProfile();
  if (q('#profileEditBtn')) { editingProfile = true; renderProfile(); return $('nameInput').focus(); }
  if (q('#profileCancelBtn')) { editingProfile = false; return renderProfile(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleModal('nodeModal', false); });
document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'schoolInput') {
    const custom = $('schoolNameInput');
    custom.classList.toggle('hidden', e.target.value !== '__missing__');
    if (e.target.value === '__missing__') custom.focus();
  }
});
document.addEventListener('submit', (e) => {
  if (e.target && e.target.id === 'readerNoteForm') saveReaderNote(e);
  if (e.target && e.target.id === 'profileSocialForm') saveSocialProfile(e);
  if (e.target && e.target.id === 'examFilterForm') {
    e.preventDefault();
    examFilters = { grade:$('examGradeFilter').value, subject:$('examSubjectFilter').value, year:$('examYearFilter').value.trim() };
    renderExams();
  }
});
document.addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-open]'); if (!b) return;
  e.preventDefault(); const id = b.dataset.open; setStatus(id, status(id) === 'done' ? '' : 'done');
});

/* Back-to-top: appears after 300px of scroll */
function syncToTop() {
  const on = window.scrollY > 300, t = $('toTop');
  if (!t) return;
  t.classList.toggle('opacity-0', !on);
  t.classList.toggle('translate-y-4', !on);
  t.classList.toggle('pointer-events-none', !on);
}
window.addEventListener('scroll', syncToTop, { passive: true });

/* ---------- sign out ---------- */
async function signOut() {
  try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS }); } catch { /* ignore */ }
  location.replace('/');
}

/* ---------- init ---------- */
window.M500 = { context: () => { const parts=(location.hash||'').replace(/^#\/?/,'').split('/'); const topicId=parts[0]==='reader'&&parts[1]?decodeURIComponent(parts[1]):lastReaderTopicId; const node=topicId?INDEX[topicId]:null; return { view:parts[0]||'home', subject:node?.subject||(current&&SUBJECTS[current]?SUBJECTS[current].name:null), topic:node?.title||null, topicId, grade:node?.grade??profile.grade??null }; }, openReader: (id) => goto('#/reader/'+encodeURIComponent(id)) };
if (IS_ADMIN) { $('adminLink').classList.remove('hidden'); $('adminLink').classList.add('inline-flex'); }
route();
syncToTop();
fetch('/api/schools', { credentials: 'same-origin' }).then((response) => {
  if (!response.ok) throw new Error('schools');
  return response.json();
}).then((data) => {
  schoolOptions = Array.isArray(data.schools) ? data.schools : [];
  if (location.hash === '#/profile') renderProfile();
}).catch((error) => console.error('[profile] could not load schools:', error.message));
{ const ai = document.createElement('script'); ai.src = 'assistant.js'; document.body.appendChild(ai); const tutor=document.createElement('script'); tutor.src='/ai-tutor.js'; tutor.onload=()=>{if((location.hash||'').startsWith('#/ai')) route();}; document.body.appendChild(tutor); }