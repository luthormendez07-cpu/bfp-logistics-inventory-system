/* Change password: a box that opens over the dashboard, the same on all three.
   Every button with data-change-password opens it. */
const passwordBox = document.createElement('dialog');
passwordBox.className = 'password-box';
passwordBox.setAttribute('aria-labelledby', 'password-title');
const passwordField = (id, label, autocomplete, hint = '') => `
  <div><label for="${id}">${label}</label>
    <div class="pw"><input id="${id}" type="password" autocomplete="${autocomplete}" required aria-describedby="${hint && id + '-h '}${id}-e"><button type="button" aria-label="Show ${label.toLowerCase()}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 20L20 4"/></svg></button></div>
    ${hint && `<p class="hint" id="${id}-h">${hint}</p>`}<p class="err" id="${id}-e"></p></div>`;
passwordBox.innerHTML = `
  <form class="change" method="post" novalidate>
    <h2 id="password-title">Change password</h2>
    <p class="help">Your other devices will be signed out.</p>
    <input type="text" name="username" autocomplete="username" hidden>
    ${passwordField('current', 'Current password', 'current-password')}
    ${passwordField('password', 'New password', 'new-password', 'At least 10 characters, with a capital letter, a small letter, a number and a symbol')}
    ${passwordField('confirm', 'Confirm new password', 'new-password')}
    <p class="problem" role="alert"></p>
    <div class="two"><button type="button" class="no">Cancel</button><button class="yes">Save password</button></div>
  </form>
  <div class="changed" inert>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>
    <h2>Password changed</h2>
    <p role="status"></p>
    <button type="button" class="yes">Done</button>
  </div>`;
document.body.append(passwordBox);
passwordBox.querySelectorAll('.pw button').forEach(addEye);

const changeForm = passwordBox.querySelector('form'),
  changed = passwordBox.querySelector('.changed');
const saveButton = changeForm.querySelector('.yes'),
  changeProblem = changeForm.querySelector('.problem');
const changeFields = ['current', 'password', 'confirm'];
let savingPassword = false;

document.querySelectorAll('[data-change-password]').forEach(button =>
  button.addEventListener('click', () => {
    passwordBox.classList.remove('done');
    changeForm.inert = false;
    changed.inert = true;
    changed.querySelector('p').textContent = '';
    passwordBox.showModal();
    $('current').focus();
  })
);

/* Nothing typed stays behind after the box closes. */
passwordBox.addEventListener('close', () => {
  changeForm.reset();
  changeProblem.textContent = '';
  changeFields.forEach(id => {
    setError(id, '');
    if ($(id).type === 'text') $(id).nextElementSibling.click();
  });
});
changeFields.forEach(id => $(id).addEventListener('input', () => setError(id, '')));
changeForm.querySelector('.no').addEventListener('click', () => {
  if (!savingPassword) passwordBox.close();
});
changed.querySelector('button').addEventListener('click', () => passwordBox.close());
passwordBox.addEventListener('cancel', event => {
  if (savingPassword) event.preventDefault();
});

/* Marks a field and moves to it. */
function refuse(id, text) {
  setError(id, text);
  $(id).focus();
}

async function changePassword() {
  const current = $('current').value,
    password = $('password').value;
  const profile = await currentProfile();
  if (!profile) {
    changeProblem.textContent = 'You are signed out. Sign in again first.';
    return;
  }
  changeForm.elements.username.value = profile.username;
  setError('current', current ? '' : 'Enter your current password.');
  setError(
    'password',
    password && password === current ? 'Choose a different password.' : passwordProblem(password, profile.username)
  );
  setError('confirm', confirmProblem());
  const invalid = changeForm.querySelector('[aria-invalid]');
  if (invalid) return invalid.focus();

  // The same check as signing in, with the same limit of five wrong tries.
  const { data: check, error } = await db.rpc('check_sign_in', { p_username: profile.username, p_password: current });
  if (error) throw error;
  if (check.status === 'locked') {
    changeProblem.textContent = 'Too many wrong tries. Wait 15 minutes, then try again.';
    return;
  }
  if (check.status !== 'ok') return refuse('current', 'That is not your current password.');

  const problem = await saveNewPassword(password, current);
  if (problem) return refuse('password', problem);
  // The message takes the place of the form, so the box keeps its size.
  passwordBox.classList.add('done');
  changeForm.inert = true;
  changed.inert = false;
  changed.querySelector('p').textContent = 'Use your new password the next time you sign in.';
  changed.querySelector('button').focus();
}

changeForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (savingPassword) return;
  savingPassword = true;
  changeProblem.textContent = '';
  saveButton.disabled = true;
  saveButton.textContent = 'Saving…';
  try {
    await changePassword();
  } catch (error) {
    console.error(error);
    changeProblem.textContent = UNREACHABLE;
  }
  savingPassword = false;
  saveButton.disabled = false;
  saveButton.textContent = 'Save password';
});
