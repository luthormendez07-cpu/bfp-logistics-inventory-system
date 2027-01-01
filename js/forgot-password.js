/* Forgot password: email a code, then use the code to set a new password. */
const form = $('forgot-form');
let step = 1;
let codeUsed = false; // the code was right
let verified = null; // then, the person's profile

async function showStep(number) {
  const leaving = $('step-' + step),
    arriving = $('step-' + number),
    forward = number > step;
  step = number;
  const moving = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The old fields slide out first, then the new ones slide in, as in registration.
  if (moving) {
    const exit = leaving.animate(
      { opacity: 0, transform: `translateX(${forward ? -24 : 24}px)` },
      { duration: 280, easing: 'ease-in-out', fill: 'forwards' }
    );
    await exit.finished;
    leaving.hidden = true;
    exit.cancel();
  }
  leaving.hidden = true;
  arriving.hidden = false;
  $('step').textContent =
    step === 1 ? 'Enter the email address of your account.' : 'If an account uses that email, a code is on its way.';
  if (moving) {
    $('step').animate({ opacity: [0, 1] }, { duration: 550, easing: 'ease-out' });
    arriving.animate(
      { opacity: [0, 1], transform: [`translateX(${forward ? 24 : -24}px)`, 'none'] },
      { duration: 550, easing: 'cubic-bezier(.25,.6,.3,1)' }
    );
  }
  $(step === 1 ? 'email' : 'code').focus({ preventScroll: true });
}

['email', 'code', 'password', 'confirm'].forEach(id => $(id).addEventListener('input', () => setError(id, '')));
$('back').addEventListener('click', () => {
  if (step === 2 && !$('step-2').hidden && !form.querySelector('.go:disabled')) {
    showNote('');
    leave();
    showStep(1);
  }
});

function forgetCode() {
  codeUsed = $('code').readOnly = false;
  verified = null;
  $('code').value = '';
  setError('code', '');
}

/* A right code signs the person in. Someone who leaves without a new password is signed out again. */
async function leave() {
  const signedIn = codeUsed;
  forgetCode();
  if (signedIn) await db.auth.signOut({ scope: 'local' }).catch(console.error);
}
document.querySelector('.swap a').addEventListener('click', async event => {
  if (!codeUsed) return;
  event.preventDefault();
  await leave();
  location.href = 'login.html';
});

/* Shows the problems, moves to the first one, and says if there were none. */
function check(problems) {
  for (const id in problems) setError(id, problems[id]);
  const first = Object.keys(problems).find(id => problems[id]);
  if (first) $(first).focus();
  return !first;
}

async function sendCode() {
  const email = $('email').value.trim();
  if (!check({ email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Enter a full email, like name@example.com.' }))
    return;

  const { error } = await db.auth.resetPasswordForEmail(email);
  if (error?.status === 429) return showNote('Wait a minute, then try again.');
  if (error?.code === 'email_address_invalid') return check({ email: 'That email is not accepted.' });
  if (error?.code) {
    console.error(error);
    return showNote('The email could not be sent. Ask the Super admin for help.');
  }
  if (error) throw error;
  forgetCode();
  await showStep(2);
}

/* The code is checked on its own, as soon as it is complete. Then the new password is next. */
async function changePassword() {
  const code = $('code').value;
  const password = $('password').value;
  if (!codeUsed) {
    if (!/^\d{6}$/.test(code))
      return check({
        code: 'Enter all 6 digits from the email.',
        password: passwordProblem(password),
        confirm: confirmProblem()
      });
    const { error } = await db.auth.verifyOtp({ email: $('email').value.trim(), token: code, type: 'recovery' });
    if (error?.status === 429) return showNote('Too many tries. Wait a few minutes, then try again.');
    if (error?.code) return refuseCode('code', 'That code is wrong or too old. Go back for a new one.');
    if (error) throw error;
    // A code works once. Remember that it was right, in case the next part fails.
    codeUsed = $('code').readOnly = true;
    $('step').textContent = 'The code is right. Now choose a new password.';
    if (!$('password').value) return $('password').focus();
  }
  verified ??= await currentProfile();
  if (!check({ password: passwordProblem(password, verified?.username), confirm: confirmProblem() })) return;

  const problem = await saveNewPassword(password);
  if (problem) return check({ password: problem });
  await startActive();
  await openDashboard(verified);
}

onSubmit(form, 'Please wait…', () => ($('step-' + step).hidden ? null : step === 1 ? sendCode() : changePassword()));
