/* Settings > Profile: everyone edits their own details here, on every dashboard.
   The database only changes the account of the person who is signed in (supabase/profile.sql). */
const MY_FIELDS = {
  'my-first': 'first_name',
  'my-middle': 'middle_name',
  'my-surname': 'surname',
  'my-contact': 'contact_number',
  'my-position': 'position'
};
const myChecks = {
  'my-first': () => ($('my-first').value.trim() ? '' : 'Enter your first name.'),
  'my-surname': () => ($('my-surname').value.trim() ? '' : 'Enter your surname.'),
  'my-contact': () => contactProblem('my-contact'),
  'my-position': () => ($('my-position').value ? '' : 'Choose your position.')
};
let me = null; // the details as the database has them
let savingProfile = false;

const profileChanged = () =>
  Boolean(me) && Object.keys(MY_FIELDS).some(id => $(id).value.trim() !== (me[MY_FIELDS[id]] ?? ''));

/* Shows the person's details everywhere on the page. */
function showProfile() {
  $('my-name').textContent = fullName(me);
  $('my-rank').textContent = me.position;
  $('my-username').textContent = me.username;
  $('greeting').textContent = $('greeting').title = `Welcome, ${me.first_name} ${me.surname}`;
}
async function loadProfile() {
  try {
    const [profile, { data, error }] = await Promise.all([currentProfile(), db.auth.getUser()]);
    if (error) throw error;
    if (!profile) return location.replace('login.html');
    const typing = profileChanged() || savingProfile; // What someone is typing is never replaced.
    me = { ...profile, email: data.user.email };
    showProfile();
    $('my-email').textContent = me.email;
    if (!typing) for (const id in MY_FIELDS) $(id).value = me[MY_FIELDS[id]] ?? '';
  } catch (error) {
    console.error(error);
    say('my-message', UNREACHABLE, true);
  }
}
function openProfile() {
  if (!configured || location.hash !== '#settings' || chosenTab().id !== 'tab-profile') return;
  if (!savingProfile) say('my-message', '');
  loadProfile();
}
$('settings-tabs').addEventListener('tabopen', openProfile);
window.addEventListener('hashchange', openProfile);
openProfile();

contactField('my-contact');
for (const id in MY_FIELDS)
  $(id).addEventListener('input', () => {
    say('my-message', '');
    if ($(id).hasAttribute('aria-invalid')) setError(id, myChecks[id]?.() ?? '');
  });
$('my-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (savingProfile) return;
  for (const id in myChecks) setError(id, myChecks[id]());
  const wrong = $('my-form').querySelector('[aria-invalid]');
  if (wrong) return wrong.focus();
  savingProfile = true;
  $('my-save').disabled = true;
  $('my-save').textContent = 'Saving…';
  say('my-message', '');
  try {
    const { error } = await db.rpc('update_my_profile', {
      p_first: $('my-first').value,
      p_middle: $('my-middle').value,
      p_surname: $('my-surname').value,
      p_position: $('my-position').value,
      p_contact: $('my-contact').value
    });
    if (error) throw error;
    me = await currentProfile();
    for (const id in MY_FIELDS) $(id).value = me[MY_FIELDS[id]] ?? '';
    showProfile();
    say('my-message', 'Your details are saved.');
  } catch (error) {
    console.error(error);
    say('my-message', error.code ? 'That was not saved. Reload the page and try again.' : UNREACHABLE, true);
  }
  savingProfile = false;
  $('my-save').disabled = false;
  $('my-save').textContent = 'Save changes';
});

/* Changing the email: the new address and the password first, then the code that was sent there.
   It looks like the Change password box. */
const emailBox = document.createElement('dialog');
emailBox.className = 'password-box email-box';
emailBox.setAttribute('aria-labelledby', 'email-title');
emailBox.innerHTML = `
  <form class="change" method="post" novalidate>
    <h2 id="email-title">Change email</h2>
    <div class="email-steps">
      <div id="email-step-1">
        <p class="help">We send a code to the new address. Your current email stays until you enter that code.</p>
        <div><label for="new-email">New email address</label>
          <div class="pw"><input id="new-email" type="email" autocomplete="off" maxlength="190" required aria-describedby="new-email-e"></div>
          <p class="err" id="new-email-e"></p></div>
        ${passwordField('email-password', 'Your password', 'current-password')}
      </div>
      <div id="email-step-2" hidden>
        <p class="help">We sent a code to <b id="email-to"></b>. It works for one hour.</p>
        <div><label for="email-code">6-digit code from the email</label>
          <div class="code">
            <input id="email-code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required aria-describedby="email-code-e">
            <span aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
          </div>
          <p class="err" id="email-code-e"></p></div>
        <p class="help">Can't find it? Look in Spam, or <button type="button" class="again" id="email-again">send a new code</button>.</p>
      </div>
    </div>
    <p class="problem" role="alert"></p>
    <div class="two"><button type="button" class="no">Cancel</button><button class="yes">Send code</button></div>
  </form>
  <div class="changed" inert>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>
    <h2>Email changed</h2>
    <p role="status"></p>
    <button type="button" class="yes">Done</button>
  </div>`;
document.body.append(emailBox);
emailBox.querySelectorAll('.pw button').forEach(addEye);
drawCode(emailBox.querySelector('.code'));

const emailForm = emailBox.querySelector('form'),
  emailDone = emailBox.querySelector('.changed');
const emailNo = emailForm.querySelector('.no'),
  emailYes = emailForm.querySelector('.yes'),
  emailProblem = emailForm.querySelector('.problem');
let emailStep = 1,
  sendingEmail = false;

function tellEmail(text, good) {
  emailProblem.textContent = text;
  emailProblem.classList.toggle('good', Boolean(good));
}
function showEmailStep(number) {
  emailStep = number;
  tellEmail('');
  for (const n of [1, 2]) $('email-step-' + n).hidden = n !== number;
  emailNo.textContent = number === 1 ? 'Cancel' : 'Back';
  emailYes.textContent = number === 1 ? 'Send code' : 'Confirm email';
  if (number === 2) {
    $('email-to').textContent = $('new-email').value.trim();
    $('email-code').value = '';
    $('email-code').dispatchEvent(new Event('input'));
  }
  if (!calm.matches && emailBox.open)
    $('email-step-' + number).animate(
      { opacity: [0, 1], transform: [`translateX(${number === 2 ? 24 : -24}px)`, 'none'] },
      { duration: 550, easing: 'cubic-bezier(.25,.6,.3,1)' }
    );
  $(number === 1 ? 'new-email' : 'email-code').focus({ preventScroll: true });
}
function refuseEmail(id, text) {
  setError(id, text);
  $(id).focus();
}

$('my-email-open').addEventListener('click', () => {
  emailBox.classList.remove('done');
  emailForm.inert = false;
  emailDone.inert = true;
  emailBox.showModal();
  showEmailStep(1);
});
/* Nothing typed stays behind after the box closes. */
emailBox.addEventListener('close', () => {
  emailForm.reset();
  for (const id of ['new-email', 'email-password', 'email-code']) setError(id, '');
  if ($('email-password').type === 'text') $('email-password').nextElementSibling.click();
});
emailBox.addEventListener('cancel', event => {
  if (sendingEmail) event.preventDefault();
});
emailNo.addEventListener('click', () => {
  if (sendingEmail) return;
  if (emailStep === 1) emailBox.close();
  else showEmailStep(1);
});
emailDone.querySelector('button').addEventListener('click', () => emailBox.close());
for (const id of ['new-email', 'email-password', 'email-code']) $(id).addEventListener('input', () => setError(id, ''));

async function askServer(body) {
  const { data, error } = await db.functions.invoke('accounts', { body });
  if (error && !error.context?.status) throw error; // The internet, not an answer.
  if (error) console.error(error);
  return data?.status ?? 'failed';
}
/* Says if a code is on its way, and shows what is wrong if not. */
async function sendEmailCode() {
  const email = $('new-email').value.trim(),
    password = $('email-password').value;
  setError('new-email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Enter a full email, like name@example.com.');
  setError('email-password', password ? '' : 'Enter your password.');
  const wrong = $('email-step-1').querySelector('[aria-invalid]');
  if (wrong) {
    wrong.focus();
    return false;
  }
  const status = await askServer({ action: 'my_email', email, password });
  if (status === 'ok') return true;
  const about = {
    same: ['new-email', 'This is already your email address.'],
    email_used: ['new-email', 'An account already uses that email address.'],
    email_bad: ['new-email', 'That email is not accepted. Use another.'],
    wrong_password: ['email-password', 'That is not your password.']
  }[status];
  if (about) {
    if (emailStep === 2) showEmailStep(1);
    refuseEmail(...about);
  } else
    tellEmail(
      {
        locked: 'Too many wrong passwords. Wait 15 minutes, then try again.',
        too_soon: 'Wait a minute, then try again.',
        too_many: 'Too many codes were sent. Try again tomorrow.',
        not_sent: 'The email was not sent. Check the address, then try again in a minute.'
      }[status] ?? 'That did not work. Reload the page and try again.'
    );
  return false;
}
async function confirmEmailCode() {
  const code = $('email-code').value;
  if (!/^\d{6}$/.test(code)) return refuseEmail('email-code', 'Enter all 6 digits from the email.');
  const status = await askServer({ action: 'my_email_code', code });
  if (status === 'code_wrong') return refuseCode('email-code', 'That code is wrong. Check it and try again.');
  if (status === 'code_old') return refuseCode('email-code', 'That code no longer works. Send a new one.');
  if (status === 'email_used') {
    showEmailStep(1);
    return refuseEmail('new-email', 'An account already uses that email address.');
  }
  if (status !== 'ok') return tellEmail('That did not work. Reload the page and try again.');
  // The message takes the place of the form, so the box keeps its size.
  emailBox.classList.add('done');
  emailForm.inert = true;
  emailDone.inert = false;
  emailDone.querySelector('p').textContent = `Your account now uses ${$('email-to').textContent}.`;
  emailDone.querySelector('button').focus();
  loadProfile();
}
/* Runs one thing at a time and shows that it is busy. */
async function whileSending(busyText, work) {
  if (sendingEmail) return;
  sendingEmail = true;
  tellEmail('');
  emailYes.disabled = $('email-again').disabled = true;
  const idleText = emailYes.textContent;
  emailYes.textContent = busyText;
  let next;
  try {
    next = await work();
  } catch (error) {
    console.error(error);
    tellEmail(UNREACHABLE);
  }
  sendingEmail = false;
  emailYes.disabled = $('email-again').disabled = false;
  emailYes.textContent = emailStep === 1 ? 'Send code' : idleText;
  if (next) next();
}
emailForm.addEventListener('submit', event => {
  event.preventDefault();
  if (emailStep === 1) whileSending('Sending…', async () => (await sendEmailCode()) && (() => showEmailStep(2)));
  else
    whileSending('Checking…', async () => {
      await confirmEmailCode();
    });
});
$('email-again').addEventListener('click', () =>
  whileSending(
    'Please wait…',
    async () =>
      (await sendEmailCode()) &&
      (() => {
        $('email-code').value = '';
        $('email-code').dispatchEvent(new Event('input'));
        $('email-code').focus();
        tellEmail('A new code is on its way.', true);
      })
  )
);
