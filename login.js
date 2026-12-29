'use strict';
const $ = (id) => document.getElementById(id);
const API_HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };

let cfg = null;
let schools = [];

const needsProfile = (u) => u && u.role !== 'admin' && !u.profileComplete;

function showStep(n) {
  $('step1').classList.toggle('hidden', n !== 1);
  $('step2').classList.toggle('hidden', n !== 2);
  $('stepLabel').textContent = `Step ${n} of 2`;
}

function showError(field, message) {
  const el = $('err' + field.charAt(0).toUpperCase() + field.slice(1));
  if (el) el.textContent = message || '';
}

async function loadConfig() {
  try {
    const r = await fetch('/api/config', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('config');
    cfg = await r.json();
    return cfg;
  } catch {
    return null;
  }
}

function initGoogle() {
  if (!cfg || !cfg.googleClientId) {
    $('gsiMsg').textContent = 'Google sign-in is not set up yet.';
    return;
  }
  if (!window.google || !google.accounts) {
    setTimeout(initGoogle, 200);
    return;
  }
  $('gsiMsg').textContent = '';
  google.accounts.id.initialize({
    client_id: cfg.googleClientId,
    callback: async ({ credential } = {}) => {
      if (typeof credential !== 'string' || credential.length < 100) {
        $('gsiMsg').textContent = 'Google did not return a sign-in credential. Check the authorised origin and Referrer-Policy settings, then refresh.';
        console.warn('[Google sign-in] No usable credential was returned by Google.');
        return;
      }
      $('gsiMsg').textContent = 'Signing you in…';
      try {
        const role = document.querySelector('input[name="accountRole"]:checked')?.value || 'student';
        const r = await fetch('/api/auth/google', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ credential, role }) });
        if (r.ok) {
          const nextCfg = await loadConfig();
          if (!nextCfg || !nextCfg.user) {
            $('gsiMsg').textContent = 'Google verified your account, but the profile could not be loaded. Please refresh and try again.';
            return;
          }
          if (needsProfile(nextCfg.user)) {
            populateProfile(nextCfg.user);
            showStep(2);
            $('gsiMsg').textContent = '';
            return;
          }
          location.replace('/');
          return;
        }
        const failure = await r.json().catch(() => ({}));
        // Safe diagnostic only: never log the Google ID token or user details.
        console.warn('[Google sign-in] Backend rejected the credential:', r.status, failure.error || 'unknown_error');
        const messages = {
          google_not_configured: 'Google sign-in is not configured on the server. Add GOOGLE_CLIENT_ID.',
          database_unavailable: 'The account database is unavailable. The site administrator needs to check the database connection and schema migration.',
          invalid_google_token: 'Google returned a credential, but the server could not verify it. Check that GOOGLE_CLIENT_ID matches the Web client ID, then inspect the server log.',
          email_not_verified: 'This Google account does not have a verified email address.',
          email_in_use: 'This email is already linked to another account. Contact support to recover it.',
          account_setup_failed: 'Your account could not be created. Please try again.',
          account_banned: 'This account has been suspended.',
          bad_request: 'The sign-in request was incomplete. Refresh the page and try again.',
        };
        $('gsiMsg').textContent = messages[failure.error] || (r.status === 403 ? 'This account has been suspended.' : 'Google sign-in failed. Please try again.');
      } catch {
        $('gsiMsg').textContent = 'Cannot reach the server. Please try again.';
      }
    },
  });
  google.accounts.id.renderButton($('gsiBtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', width: 300 });
}

function populateProfile(user) {
  const p = user && user.profile ? user.profile : {};
  $('pUsername').value = user && user.username || '';
  $('pName').value = p.name || user?.name || '';
  $('pGrade').value = p.grade ? String(p.grade) : '';
  const schoolSelect = $('pSchool');
  const matched = schools.find((school) => school.id === p.schoolId) ||
    schools.find((school) => school.name.toLowerCase() === String(p.school || '').trim().toLowerCase());
  schoolSelect.value = matched ? matched.id : (p.school ? '__missing__' : '');
  $('pSchoolName').value = schoolSelect.value === '__missing__' ? p.school : '';
  $('pSchoolName').classList.toggle('hidden', schoolSelect.value !== '__missing__');
  const radio = document.querySelector(`input[name="stream"][value="${p.stream || ''}"]`);
  if (radio) radio.checked = true;
}

async function loadSchools() {
  try {
    const response = await fetch('/api/schools', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('schools');
    const result = await response.json();
    schools = result.schools || [];
  } catch {
    schools = [];
  }
  $('pSchool').innerHTML = '<option value="">Choose your school</option>' +
    schools.map((school) => `<option value="${String(school.id).replace(/["&<>]/g, '')}">${String(school.name).replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]))}</option>`).join('') +
    '<option value="__missing__">My school isn’t listed</option>';
}

$('pSchool').addEventListener('change', () => {
  const missing = $('pSchool').value === '__missing__';
  $('pSchoolName').classList.toggle('hidden', !missing);
  if (missing) $('pSchoolName').focus();
});

$('profileForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('pName').value.trim();
  const username = $('pUsername').value.trim().toLowerCase();
  const grade = Number($('pGrade').value) || null;
  const schoolChoice = $('pSchool').value;
  const schoolName = $('pSchoolName').value.trim();
  const stream = document.querySelector('input[name=stream]:checked')?.value || null;

  showError('name', '');
  showError('username', '');
  showError('grade', '');
  showError('school', '');
  showError('stream', '');
  $('profileStatus').textContent = '';

  let invalid = false;
  if (name.length < 1 || name.length > 80) { showError('name', 'Enter a valid full name (1-80 characters).'); invalid = true; }
  if (!/^[a-z0-9_]{3,30}$/.test(username)) { showError('username', 'Use 3–30 lowercase letters, numbers, or underscores.'); invalid = true; }
  if (grade === null || ![9, 10, 11, 12].includes(grade)) { showError('grade', 'Choose a grade from 9 to 12.'); invalid = true; }
  if (!schoolChoice || (schoolChoice === '__missing__' && (schoolName.length < 1 || schoolName.length > 120))) {
    showError('school', 'Choose a school or enter the name if it is not listed.'); invalid = true;
  }
  if (!stream || !['natural', 'social'].includes(stream)) { showError('stream', 'Choose Natural Science or Social Science.'); invalid = true; }
  if (invalid) return;

  const btn = $('saveProfileBtn');
  btn.disabled = true;
  $('profileStatus').textContent = 'Saving…';
  try {
    const profileData = {
      name, username, grade, stream,
      schoolId: schoolChoice === '__missing__' ? null : schoolChoice,
      schoolName: schoolChoice === '__missing__' ? schoolName : '',
    };
    const r = await fetch('/api/profile', { method: 'PUT', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify(profileData) });
    if (!r.ok) {
      const error = await r.json().catch(() => ({}));
      const messages = {
        username_taken: 'That username is unavailable. Try another one.',
        reserved_username: 'That username is reserved. Choose another one.',
        username_rate_limited: 'Too many username attempts. Try again in 15 minutes.',
        bad_username: 'Use 3–30 lowercase letters, numbers, or underscores.',
        school_not_found: 'That school is no longer available. Choose it again.',
        database_unavailable: 'The database is temporarily unavailable. Please try again shortly.',
        bad_request: 'Please check the profile fields and try again.',
      };
      $('profileStatus').textContent = messages[error.error] || 'Could not save. Please try again.';
      return;
    }
    location.replace('/');
  } catch {
    $('profileStatus').textContent = 'Could not save. Please try again.';
  } finally {
    btn.disabled = false;
  }
});

$('adminToggle').addEventListener('click', () => {
  const open = $('adminForm').classList.toggle('hidden') === false;
  $('adminToggle').setAttribute('aria-expanded', String(open));
  if (open) $('adminEmail').focus();
});

$('adminForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('adminErr').textContent = '';
  try {
    const r = await fetch('/api/auth/admin-login', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ email: $('adminEmail').value, password: $('adminPass').value }) });
    if (r.ok) return (location.href = '/admin');
    const failure = await r.json().catch(() => ({}));
    $('adminErr').textContent = failure.error === 'database_unavailable' ? 'The account database is unavailable. The site administrator needs to check the database connection and schema migration.'
      : failure.error === 'account_banned' ? 'This account has been suspended.'
      : failure.error === 'admin_login_not_configured' ? 'Admin login is not configured on the server.'
      : r.status === 401 ? 'Wrong email or password.' : 'Sign-in failed. Please check the server configuration.';
  } catch {
    $('adminErr').textContent = 'Cannot reach the server.';
  }
});

$('signOutBtn').addEventListener('click', async () => {
  try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS }); } catch {}
  location.reload();
});

(async () => {
  const cfgData = await loadConfig();
  if (!cfgData) {
    $('gsiMsg').textContent = 'Sign-in is not available on this site yet (the server is not connected).';
    return;
  }
  await loadSchools();
  if (cfgData.user) {
    if (cfgData.user.role === 'admin') {
      location.replace('/admin');
      return;
    }
    if (needsProfile(cfgData.user)) {
      populateProfile(cfgData.user);
      showStep(2);
      $('signOutBtn').classList.remove('hidden');
      if (cfgData.adminLogin) $('adminBox').classList.remove('hidden');
      return;
    }
    location.replace('/');
    return;
  }
  if (cfgData.adminLogin) $('adminBox').classList.remove('hidden');
  showStep(1);
  initGoogle();
})();
