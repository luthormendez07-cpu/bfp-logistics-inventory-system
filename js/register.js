/* Create an account. New accounts wait for the Super admin's approval;
   the position chosen here is only a record. */
const value = id => $(id).value.trim();
const rules = {
  first_name: () => (value('first_name') ? '' : 'Enter your first name.'),
  surname: () => (value('surname') ? '' : 'Enter your surname.'),
  contact_number: () => contactProblem('contact_number'),
  position: () => (value('position') ? '' : 'Choose your position.'),
  password: () => passwordProblem($('password').value, value('username')),
  confirm: confirmProblem,
  email: () => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email')) ? '' : 'Enter a full email, like name@example.com.'),
  code: () => (/^\d{6}$/.test(code()) ? '' : 'Enter all 6 digits from the email.')
};
const code = () => $('code').value;
const EMAIL_USED = 'An account already uses that email address.';

for (const id in rules) {
  $(id).addEventListener('change', () => {
    if (id === 'code') return; // A wrong code stays red while the person looks at the email again.
    setError(id, rules[id]());
    if (id === 'password' && $('confirm').value) setError('confirm', rules.confirm());
  });
  $(id).addEventListener('input', () => {
    if ($(id).hasAttribute('aria-invalid')) setError(id, rules[id]());
  });
}

contactField('contact_number');

function fail(id, text) {
  setError(id, text);
  $(id).focus();
}

/* Shows the username the database will give this person: "tfs", the first letter of
   each of their names, and a number if that is taken. The database makes the final one. */
async function showUsername() {
  const { data, error } = await db.rpc('suggest_username', {
    p_first: value('first_name'),
    p_middle: value('middle_name'),
    p_surname: value('surname')
  });
  if (error) {
    console.error(error);
    $('username').value = '';
    return showNote(UNREACHABLE);
  }
  if ($('username').value === data) return;
  $('username').value = data;
  // Fades in, so it does not pop up while the fields are sliding.
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    $('username').animate({ color: ['transparent', 'var(--ink)'] }, { duration: 550, easing: 'ease-out' });
}

/* The database allows a limited number of accounts. */
async function registrationFull() {
  const { data, error } = await db.rpc('registration_open');
  if (error) throw error;
  if (data) return false;
  showNote('Registration is full. Ask the Super admin for help.');
  return true;
}
if (configured)
  registrationFull()
    .then(full => {
      if (!full) return;
      $('next').disabled = true;
      $('next').style.visibility = 'hidden';
    })
    .catch(console.error);

/* The form has two steps, and a third for the emailed code when Supabase asks
   people to confirm their email. The browser's Back button returns to step 1. */
const STEPS = {
  1: ['first_name', 'surname', 'contact_number', 'position'],
  2: ['password', 'confirm', 'email'],
  3: ['code']
};
const GUIDANCE = {
  1: 'Step 1 of 2: about you',
  2: 'Step 2 of 2: your sign-in details',
  3: 'Last step: enter the code we emailed you.'
};
let step = 1;

async function showStep(number) {
  if (number === step) return;
  const leaving = $('step-' + step),
    arriving = $('step-' + number),
    forward = number > step;
  step = number;
  showNote('');
  if (step === 2) showUsername();
  // The old fields slide out and the new ones slide in, the other way round for Back.
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const exit = leaving.animate(
      { opacity: 0, transform: `translateX(${forward ? -24 : 24}px)` },
      { duration: 280, easing: 'ease-in-out', fill: 'forwards' }
    );
    await exit.finished;
    leaving.hidden = true;
    exit.cancel();
    if (step !== number) return;
    arriving.animate(
      { opacity: [0, 1], transform: [`translateX(${forward ? 24 : -24}px)`, 'none'] },
      { duration: 550, easing: 'cubic-bezier(.25,.6,.3,1)' }
    );
    $('step').animate({ opacity: [0, 1] }, { duration: 550, easing: 'ease-out' });
  }
  for (const n in STEPS) $('step-' + n).hidden = step !== Number(n);
  $('step').textContent = GUIDANCE[step];
  $(STEPS[step].find(id => $(id).hasAttribute('aria-invalid')) || STEPS[step][0]).focus({ preventScroll: true });
}
/* Marks what is missing in a step, moves to the first problem, and says if it is complete. */
function checkStep(number) {
  STEPS[number].forEach(id => setError(id, rules[id]()));
  const first = STEPS[number].find(id => $(id).hasAttribute('aria-invalid'));
  if (first) $(first).focus();
  return !first;
}
$('next').addEventListener('click', () => $('register-form').requestSubmit());
$('back').addEventListener('click', () => history.back());
addEventListener('popstate', event => {
  if (event.state?.step === 2 && checkStep(1)) showStep(2);
  else showStep(1);
});
if (history.state) history.replaceState(null, '');

let pending = null; // the new account that still needs its emailed code
let codeAccepted = false;

function askForCode() {
  $('code').value = '';
  history.replaceState({ step: 3 }, '');
  return showStep(3);
}
async function sendNewCode() {
  const { error } = await db.auth.resend({ type: 'signup', email: pending.email });
  if (error?.status === 429) {
    showNote('Wait a minute, then try again.');
    return false;
  }
  if (error) throw error;
  return true;
}
$('new-code').addEventListener('click', async () => {
  $('new-code').disabled = true;
  try {
    if (await sendNewCode()) showNote('A new code is on its way.', 'good');
  } catch (error) {
    console.error(error);
    showNote(UNREACHABLE);
  }
  $('new-code').disabled = false;
});

async function confirmEmail() {
  if (!checkStep(3)) return;
  // A code works once. Remember that it was right, in case the next part fails.
  if (!codeAccepted) {
    const { error } = await db.auth.verifyOtp({ email: pending.email, token: code(), type: 'email' });
    if (error?.status === 429) return showNote('Too many tries. Wait a few minutes, then try again.');
    if (error?.code) return refuseCode('code', 'That code is wrong or too old. Get a new one.');
    if (error) throw error;
    codeAccepted = true;
  }
  // Someone else may have started an account with this email. Only the person who
  // has the code reaches this line, so their password is the one that counts.
  await saveNewPassword($('password').value);
  return finish();
}

/* Goes to the sign-in page, which shows the person their username. */
async function finish() {
  const profile = await currentProfile();
  await db.auth.signOut({ scope: 'local' });
  sessionStorage.setItem(
    'account_created',
    JSON.stringify({ username: profile.username, waiting: profile.access === 'waiting' })
  );
  location.replace('login.html');
}

/* Says why Supabase did not make the account. */
async function explainRefusal(error) {
  if (['user_already_exists', 'email_exists'].includes(error.code)) return fail('email', EMAIL_USED);
  if (error.code === 'weak_password') return fail('password', 'Choose a stronger password.');
  if (['email_address_invalid', 'email_address_not_authorized', 'validation_failed'].includes(error.code))
    return fail('email', 'That email is not accepted. Use another.');
  if (error.code === 'over_email_send_rate_limit' || error.status === 429)
    return showNote('Too many accounts were created just now. Wait a while, then try again.');
  // Someone else may have taken the last place a moment ago.
  if (await registrationFull()) return;
  if (error.code) {
    console.error(error);
    return showNote('The account could not be created. Ask the Super admin for help.');
  }
  throw error;
}

onSubmit($('register-form'), 'Please wait…', async () => {
  if (step > 1 && $('step-' + step).hidden) return; // a double click, while the fields are still moving
  if (step === 3) return confirmEmail();
  if (step === 1) {
    if (checkStep(1)) {
      history.pushState({ step: 2 }, '');
      showStep(2);
    }
    return;
  }
  if (!checkStep(1)) return showStep(1);
  if (!checkStep(2)) return;
  // The same person went back and pressed Create account again.
  const details = {
    first_name: value('first_name'),
    middle_name: value('middle_name'),
    surname: value('surname'),
    contact_number: value('contact_number')
  };
  const sameDetails = other => Object.keys(details).every(key => details[key] === (other?.[key] ?? ''));
  if (pending && pending.email === value('email') && sameDetails(pending)) {
    if (await sendNewCode()) await askForCode();
    return;
  }
  if (await registrationFull()) return;

  const { data, error } = await db.auth.signUp({
    email: value('email'),
    password: $('password').value,
    options: {
      data: { ...details, position: value('position') }
    }
  });
  if (error) return explainRefusal(error);
  // With email confirmation on, Supabase reports a used email this way.
  if (data.user && data.user.identities?.length === 0) return fail('email', EMAIL_USED);

  if (!data.session) {
    // An unfinished registration keeps its first details for up to an hour.
    if (!sameDetails(data.user.user_metadata))
      return fail('email', 'This email was just used to register. Try again in an hour.');
    pending = { email: value('email'), ...details };
    return askForCode();
  }

  return finish();
});
