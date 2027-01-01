/* Shared by every page: the Supabase connection and the form helpers. */

// Never show inside another website's frame, where a person could be tricked into clicking.
if (window.top !== window.self) document.documentElement.hidden = true;

const configured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
const db =
  configured &&
  supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    // Closing the tab signs the person out, which is safer on shared station computers.
    auth: { storage: sessionStorage }
  });

const DASHBOARDS = {
  user: 'dashboard-user.html',
  admin: 'dashboard-admin.html',
  superadmin: 'dashboard-superadmin.html'
};
const WAITING = 'Your account is waiting for the Super admin to approve it.';
const UNREACHABLE = "Can't reach the database. Check your internet, then try again.";

// How long the signing in and logging out screens show at least, in milliseconds.
const LOADING_TIME = 1800;
const wait = time => new Promise(done => setTimeout(done, time));

/* A dashboard nobody uses logs itself out (js/idle.js). Change the minutes here, nowhere else. */
const IDLE_MINUTES = 15;
const IDLE_WARNING = 60; // seconds before that, when the warning shows

/* When a person last used the website on this computer. All their tabs share it, so it is in
   localStorage. It holds only a time, never the sign-in itself. */
const activeKey = id => 'bfp_active_' + id;
const markActive = id => localStorage.setItem(activeKey(id), Date.now());
/* Every new sign-in starts the time again. */
async function startActive() {
  const { data } = await db.auth.getSession();
  if (data.session) markActive(data.session.user.id);
}

const $ = id => document.getElementById(id);

/* Makes an element. Text always goes in as text, never as HTML. */
function make(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}
async function ask(name, values) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw error;
  return data;
}
/* Shows a short message in the page. */
function say(id, text, bad) {
  $(id).textContent = text;
  $(id).classList.toggle('bad', Boolean(bad));
}

/* The name a person registered with. Show it with textContent, never as HTML. */
const fullName = person => [person.first_name, person.middle_name, person.surname].filter(Boolean).join(' ');

/* The signed-in person's profile, or null. */
async function currentProfile() {
  if (!db) return null;
  const {
    data: { session }
  } = await db.auth.getSession();
  if (!session) return null;
  const { data, error } = await db
    .from('profiles')
    .select('username, first_name, middle_name, surname, position, contact_number, access')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/* Opens the person's dashboard. Someone who is not approved yet is signed out and
   sent to the sign-in page, which tells them to wait. */
async function openDashboard(profile) {
  if (DASHBOARDS[profile.access]) return location.replace(DASHBOARDS[profile.access]);
  await db.auth.signOut({ scope: 'local' });
  sessionStorage.setItem('waiting', 'yes');
  location.replace('login.html');
}

/* What a new password needs. Supabase asks for the same (SETUP.md), and refuses it otherwise. */
const PASSWORD_NEEDS = [
  [/[A-Z]/, 'a capital letter'],
  [/[a-z]/, 'a small letter'],
  [/[0-9]/, 'a number'],
  [/[!@#$%^&*()_+\-=[\]{};'\\:"|<>?,./`~]/, 'a symbol, like ! or ?']
];
/* What is wrong with a new password, or an empty text. */
function passwordProblem(password, username) {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (new TextEncoder().encode(password).length > 72) return 'Use 72 characters or fewer.';
  const missing = PASSWORD_NEEDS.filter(([kind]) => !kind.test(password)).map(([, name]) => name);
  if (missing.length) return `Add ${new Intl.ListFormat('en').format(missing)}.`;
  if (username && password.toLowerCase().includes(username.toLowerCase())) return 'Leave out your username.';
  return '';
}
function confirmProblem() {
  return !$('confirm').value
    ? 'Enter the password again.'
    : $('confirm').value === $('password').value
      ? ''
      : 'The passwords do not match.';
}
/* Saves a new password and signs out this person's other devices.
   Returns what to tell the person, or an empty text when it worked. */
async function saveNewPassword(password, currentPassword) {
  const { error } = await db.auth.updateUser({
    password,
    ...(currentPassword && { current_password: currentPassword })
  });
  if (error?.code === 'same_password') return 'Use a password you have not used.';
  if (error?.code === 'weak_password') return 'Choose a stronger password.';
  if (error) throw error;
  const { error: signOutError } = await db.auth.signOut({ scope: 'others' });
  if (signOutError) console.error(signOutError);
  return '';
}

function showNote(text, kind = 'bad') {
  $('note').textContent = text;
  $('note').className = 'note ' + kind;
  $('note').hidden = !text;
}
function setError(id, text) {
  $(id + '-e').textContent = text;
  if (text) $(id).setAttribute('aria-invalid', 'true');
  else $(id).removeAttribute('aria-invalid');
}

/* Runs a form's work once at a time and shows that it is busy. */
function onSubmit(form, busyText, work) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector(':scope > .go, :scope > :not([hidden]) .go'),
      idleText = button.textContent;
    if (button.disabled) return;
    showNote('');
    if (!configured) return showNote('Supabase is not connected yet. Fill in js/config.js.');
    button.disabled = true;
    button.textContent = busyText;
    try {
      await work();
    } catch (error) {
      console.error(error);
      showNote(UNREACHABLE);
    } finally {
      button.disabled = false;
      button.textContent = idleText;
    }
  });
}

/* A quick shake for something that was refused. */
function shakeNow(element) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  element.animate(
    { transform: [0, -7, 7, -5, 5, -3, 0].map(x => `translateX(${x}px)`) },
    { duration: 340, easing: 'ease-in-out' }
  );
}

/* The emailed code: one real field, with its digits drawn in six boxes. The sixth digit sends the form. */
function drawCode(place) {
  const input = place.querySelector('input'),
    boxes = [...place.querySelectorAll('i')];
  let before = '', // the digits before the last change
    waiting;
  const digits = text => text.replace(/\D/g, '').slice(0, boxes.length);
  function draw() {
    const active = document.activeElement === input ? Math.min(input.selectionStart, boxes.length - 1) : -1;
    boxes.forEach((box, i) => {
      box.textContent = input.value[i] ?? '';
      box.classList.toggle('active', i === active);
    });
  }
  /* Goes to a box. A digit that is already there is replaced by the next one typed. */
  function goTo(i) {
    const from = Math.min(i, input.value.length);
    input.setSelectionRange(from, Math.min(from + 1, input.value.length));
    draw();
  }
  input.addEventListener('input', event => {
    setError(input.id, ''); // Red goes away as soon as the code is changed.
    const at = digits(input.value.slice(0, input.selectionStart)).length;
    if (/\D/.test(input.value)) {
      input.value = digits(input.value);
      input.setSelectionRange(at, at);
    }
    if (event.inputType === 'insertText' && at < input.value.length) goTo(at);
    else draw();
    sendWhenFull(event.inputType === 'insertFromPaste');
  });
  /* A code has only a few tries. So correcting a digit of a full code waits a moment, in case
     another digit follows, and the same code is not sent twice unless it is pasted again. */
  function sendWhenFull(pasted) {
    const code = input.value,
      filled = pasted || before.length < boxes.length,
      changed = code !== before;
    before = code;
    clearTimeout(waiting);
    if (code.length === boxes.length && (filled || changed))
      waiting = setTimeout(() => input.form.requestSubmit(), filled ? 0 : 700);
  }
  input.form.addEventListener('submit', () => clearTimeout(waiting));
  input.form.addEventListener('reset', () => clearTimeout(waiting));
  input.addEventListener('focus', () => (before = input.value)); // It may have been emptied by the page.
  // Codes are often copied with spaces, which would not fit in six places.
  input.addEventListener('paste', event => {
    event.preventDefault();
    const code = digits(event.clipboardData.getData('text'));
    if (!code) return;
    input.value = code;
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
  });
  input.addEventListener('click', event => {
    goTo(
      Math.max(
        0,
        boxes.findLastIndex(box => event.clientX >= box.getBoundingClientRect().left)
      )
    );
  });
  input.addEventListener('keydown', event => {
    const next = {
      ArrowLeft: input.selectionStart - 1,
      ArrowRight: input.selectionStart + 1,
      Home: 0,
      End: input.value.length
    }[event.key];
    if (next === undefined || event.shiftKey) return;
    event.preventDefault();
    goTo(Math.max(0, next));
  });
  for (const change of ['focus', 'blur']) input.addEventListener(change, draw);
  document.addEventListener('selectionchange', draw);
}
document.querySelectorAll('.code').forEach(drawCode);

/* A refused code: red boxes, a quick shake, and the next digit typed starts a new code. */
function refuseCode(id, text) {
  setError(id, text);
  $(id).focus();
  $(id).select();
  shakeNow($(id).nextElementSibling);
}

/* Contact numbers, wherever one is typed. The database checks them again. */
const contactProblem = id => {
  const number = $(id).value.trim();
  if (!number) return 'Enter the contact number.';
  if (!number.startsWith('09')) return 'Start with 09.';
  return number.length < 13 ? 'Enter all 11 digits.' : '';
};
/* 09171234567 becomes 0917-123-4567 while it is typed. Letters, and digits after the eleventh, are left out.
   problem: gives what is wrong with the field, or an empty text. */
function contactField(id, problem = () => contactProblem(id)) {
  const contact = $(id);
  contact.addEventListener('input', () => {
    const digitsOf = text => text.replace(/\D/g, '').replace(/^639/, '09'); // A pasted +63 917 is 0917.
    const before = digitsOf(contact.value.slice(0, contact.selectionStart)).length;
    const digits = digitsOf(contact.value).slice(0, 11);
    contact.value = [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7)].filter(Boolean).join('-');
    const place = Math.min(before + (before > 4) + (before > 7), contact.value.length);
    contact.setSelectionRange(place, place); // The cursor stays after the same digit.
    if (digits && !'09'.startsWith(digits.slice(0, 2))) setError(id, 'Start with 09.');
    else if (contact.hasAttribute('aria-invalid')) setError(id, problem());
  });
}

/* The eye button that shows or hides a password. */
function addEye(button) {
  const input = button.previousElementSibling;
  const name = button.getAttribute('aria-label').replace('Show ', '');
  button.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.classList.toggle('on', show);
    button.setAttribute('aria-label', (show ? 'Hide ' : 'Show ') + name);
  });
}
document.querySelectorAll('.pw button').forEach(addEye);
