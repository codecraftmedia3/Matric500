'use strict';

(() => {
  if (window.location.pathname === '/login.html') return;
  if (document.getElementById('aiPanel')) return;

  const panel = document.createElement('section');
  panel.id = 'aiPanel';
  panel.className = 'fixed inset-x-4 bottom-20 z-[60] hidden rounded-3xl border border-line bg-bg p-5 shadow-2xl md:inset-x-auto md:bottom-24 md:right-6 md:w-[360px]';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'aiTitle');
  panel.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div>
        <p class="text-[11px] font-extrabold uppercase tracking-[.14em] text-muted">Matric500 learning tools</p>
        <h2 id="aiTitle" class="mt-1 font-display text-xl font-extrabold text-ink">Study assistant</h2>
      </div>
      <button id="aiClose" type="button" aria-label="Close study assistant" class="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line text-muted hover:bg-ink hover:text-white">✕</button>
    </div>
    <div class="mt-4 rounded-2xl border border-line bg-white p-4">
      <p class="text-sm font-bold text-ink">Temporarily unavailable</p>
      <p class="mt-2 text-sm leading-relaxed text-muted">The AI tutor is paused while Matric500 reviews a provider that is appropriate for an education platform used by school students. No personal API key is needed or requested.</p>
    </div>
    <p class="mt-3 text-xs leading-relaxed text-muted">You can continue studying with the textbook roadmap, topic notes, and practice materials.</p>`;

  const fab = document.createElement('button');
  fab.id = 'aiFab';
  fab.type = 'button';
  fab.setAttribute('aria-haspopup', 'dialog');
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'aiPanel');
  fab.setAttribute('aria-label', 'Study assistant status');
  fab.className = 'fixed right-4 z-50 grid h-14 w-14 place-items-center rounded-full border-2 border-ink bg-ink text-volt shadow-xl shadow-black/20 hover:bg-cyan md:bottom-6 md:right-6';
  fab.style.bottom = 'calc(env(safe-area-inset-bottom) + 76px)';
  fab.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';

  function closePanel() {
    panel.classList.add('hidden');
    fab.setAttribute('aria-expanded', 'false');
    fab.focus();
  }
  function togglePanel() {
    const opening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !opening);
    fab.setAttribute('aria-expanded', String(opening));
    if (opening) document.getElementById('aiClose')?.focus();
  }

  fab.addEventListener('click', togglePanel);
  panel.querySelector('#aiClose').addEventListener('click', closePanel);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.classList.contains('hidden')) closePanel();
  });
  document.body.append(panel, fab);
})();
