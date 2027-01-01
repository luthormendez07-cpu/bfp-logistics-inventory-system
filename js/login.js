/* Sign in with a username, then open the dashboard for that person's access. */
const username = $('username'),
  password = $('password');

currentProfile()
  .then(p => {
    if (p) return openDashboard(p);
  })
  .catch(console.error);

const created = JSON.parse(sessionStorage.getItem('account_created') || 'null');
if (created) {
  sessionStorage.removeItem('account_created');
  username.value = created.username;
  showNote(
    created.waiting
      ? `Your username is ${created.username}. We will email you when the Super admin approves your account.`
      : `Account created. Your username is ${created.username}`,
    'good'
  );
  password.focus();
}

if (sessionStorage.getItem('waiting')) {
  sessionStorage.removeItem('waiting');
  showNote(WAITING, 'wait');
}

if (sessionStorage.getItem('idle')) {
  sessionStorage.removeItem('idle');
  showNote(`You were logged out after ${IDLE_MINUTES} minutes without activity. Sign in again.`, 'wait');
}

// "Remember my username" keeps only the username on this computer, never the
// password or the sign-in itself, because station computers are shared.
const remember = $('remember'),
  REMEMBERED = 'bfp_username';
if (localStorage.getItem(REMEMBERED)) {
  remember.checked = true;
  if (!username.value) username.value = localStorage.getItem(REMEMBERED);
}
remember.addEventListener('change', () => {
  if (!remember.checked) localStorage.removeItem(REMEMBERED);
});

[username, password].forEach(i => i.addEventListener('input', () => setError(i.id, '')));

function tryAgain(message) {
  showNote(message);
  password.value = '';
  username.focus();
  username.select();
}

/* The same loading screen as logging out. It shows only once the sign-in is accepted. */
async function showLoading() {
  const box = document.createElement('dialog');
  box.className = 'logout loading alone';
  box.setAttribute('closedby', 'none');
  box.setAttribute('aria-label', 'Signing in');
  box.innerHTML =
    '<div class="busy"><img class="mark" src="assets/img/emblem.svg" alt="" width="108" height="108"><p role="status">Signing in…</p></div>';
  box.addEventListener('cancel', event => event.preventDefault());
  document.body.append(box);
  box.showModal();
  document.body.classList.add('leaving');
  await wait(LOADING_TIME);
  box.close();
  await wait(350);
}

onSubmit($('login-form'), 'Signing in…', async () => {
  setError('username', username.value.trim() ? '' : 'Enter your username.');
  setError('password', password.value ? '' : 'Enter your password.');
  const invalid = document.querySelector('[aria-invalid]');
  if (invalid) return invalid.focus();

  // Supabase signs people in by email. The database gives the email back
  // only when the username and password are both right.
  const { data: check, error } = await db.rpc('check_sign_in', {
    p_username: username.value.trim(),
    p_password: password.value
  });
  if (error) throw error;
  if (check.status === 'locked') return tryAgain('Too many failed tries. Wait 15 minutes, then try again.');
  if (check.status === 'waiting') {
    password.value = '';
    return showNote(WAITING, 'wait');
  }
  if (check.status !== 'ok') return tryAgain('Incorrect username or password. Try again.');

  const { error: signInError } = await db.auth.signInWithPassword({ email: check.email, password: password.value });
  if (signInError?.code === 'email_not_confirmed')
    return showNote('Confirm your email first. Press Forgot password to get a code.');
  if (signInError) throw signInError;

  if (remember.checked) localStorage.setItem(REMEMBERED, username.value.trim());

  await startActive();
  const profile = await currentProfile();
  if (DASHBOARDS[profile.access]) await showLoading();
  await openDashboard(profile);
});
