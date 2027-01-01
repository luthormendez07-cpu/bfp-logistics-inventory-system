/* What only the Super admin has in Settings: accounts, activity log and backup.
   The database checks every request again, so only a Super admin can do these. */
const ACCESS = { user: 'User', admin: 'Admin', superadmin: 'Super admin', waiting: 'Waiting' };
const EASE = 'cubic-bezier(.4,.05,.2,1)';

// Always Philippine time, the same as in Supplies.
const dayOf = date =>
  date.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = date =>
  date.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
function dayName(date) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return dayOf(date) === dayOf(new Date()) ? 'Today' : dayOf(date) === dayOf(yesterday) ? 'Yesterday' : dayOf(date);
}

const openers = {
  about: loadAccounts,
  profile: loadAccounts,
  accounts: loadAccounts, // The others too, so the number of waiting people is right.
  activity: () => loadActivity(),
  backup: () => {
    loadLastBackup();
    loadAutomaticBackup();
  }
};
$('settings-tabs').addEventListener('tabopen', () => {
  say('accounts-message', '');
  say('backup-message', '');
  refresh();
});
/* Loads what the open tab shows. */
function refresh() {
  if (configured && location.hash === '#settings') openers[chosenTab().id.slice(4)]?.();
}
window.addEventListener('hashchange', refresh);

/* Accounts */
const LIMIT = 35; // The database decides this, in private.registration_full().
let accounts = [];

async function loadAccounts() {
  try {
    accounts = await ask('list_accounts');
    showAccounts();
  } catch (error) {
    console.error(error);
    if (accounts.length) say('accounts-message', UNREACHABLE, true);
    else $('accounts-empty').textContent = UNREACHABLE;
  }
}

function accountRow(a) {
  const seen = a.last_sign_in_at && new Date(a.last_sign_in_at);
  const actions = make('div', { className: 'act' });
  const button = (text, className, onclick) => {
    const element = make('button', { type: 'button', className, textContent: text, onclick });
    if (ICONS[text]) drawIcon(element, text);
    element.setAttribute('aria-label', `${text}: ${fullName(a)}`);
    actions.append(element);
  };
  if (a.access === 'waiting') {
    if (a.confirmed) button('Approve', 'yes', event => approve(a, event.target));
    button('Reject', 'del', () => openQuestion('reject', a));
  } else if (a.access !== 'superadmin') {
    if (a.access === 'user') button('Make admin', '', () => openQuestion('admin', a));
    else button('Make user', '', () => openQuestion('user', a));
    button('Edit', '', () => openPerson(a));
    button('Delete', 'del', () => openQuestion('delete', a));
  }
  const row = make(
    'tr',
    {},
    make(
      'td',
      {},
      make('b', { textContent: a.access === 'superadmin' ? a.username : fullName(a) }),
      a.access === 'superadmin' ? '' : make('small', { textContent: a.username }),
      make('small', { textContent: a.email })
    ),
    make('td', { textContent: a.position }),
    make('td', {}, make('span', { className: 'access ' + a.access, textContent: ACCESS[a.access] })),
    make(
      'td',
      {},
      a.access === 'waiting'
        ? a.confirmed
          ? 'Registered ' + dayName(new Date(a.created_at)).replace(/^[TY]/, c => c.toLowerCase())
          : 'Email not confirmed'
        : seen
          ? make('span', { textContent: `${dayName(seen)}, ${timeOf(seen)}` })
          : 'Not yet'
    ),
    make('td', {}, actions)
  );
  row.className = a.access === 'waiting' ? 'waits' : '';
  row.dataset.id = a.id;
  return row;
}

/* Draws the list. Rows that stay glide to their new place, and new rows fade in. */
function showAccounts() {
  const words = $('find').value.trim().toLowerCase();
  const shown = accounts.filter(a => `${fullName(a)} ${a.username} ${a.email}`.toLowerCase().includes(words));
  const before = new Map([...$('accounts').children].map(row => [row.dataset.id, row.offsetTop]));
  $('accounts').replaceChildren(...shown.map(accountRow));
  if (!calm.matches)
    for (const row of $('accounts').children) {
      const from = before.get(row.dataset.id);
      if (from === undefined) row.animate({ opacity: [0, 1] }, { duration: 500, easing: 'ease-out' });
      else if (from !== row.offsetTop)
        row.animate({ transform: [`translateY(${from - row.offsetTop}px)`, 'none'] }, { duration: 500, easing: EASE });
    }
  const waiting = accounts.filter(a => a.access === 'waiting' && a.confirmed).length;
  for (const id of ['menu-count', 'tab-count']) {
    if (waiting) $(id).dataset.n = waiting;
    else delete $(id).dataset.n;
  }
  $('accounts-empty').hidden = shown.length > 0;
  $('accounts-empty').textContent = 'No account matches your search.';
  $('places').textContent = `${accounts.filter(a => a.access !== 'superadmin').length} of ${LIMIT} accounts used`;
}
$('find').addEventListener('input', showAccounts);

/* The box for editing */
const person = $('person'),
  personForm = $('person-form'),
  removeBox = $('remove');
const NOT_SAVED = 'That was not saved. Reload the page and try again.';
let editing = null; // the account being edited
let busy = false;

const typed = id => $(id).value.trim();
const checks = {
  first_name: () => (typed('first_name') ? '' : 'Enter the first name.'),
  surname: () => (typed('surname') ? '' : 'Enter the surname.'),
  position: () => ($('position').value ? '' : 'Choose a position.'),
  email: () => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed('email')) ? '' : 'Enter a full email, like name@example.com.')
};
for (const id in checks)
  $(id).addEventListener('input', () => {
    if ($(id).hasAttribute('aria-invalid')) setError(id, checks[id]());
  });

function openPerson(account) {
  editing = account;
  Object.keys(checks).forEach(id => setError(id, ''));
  showNote('');
  $('person-help').textContent = `Username: ${account.username}. It stays the same.`;
  for (const id of ['first_name', 'middle_name', 'surname', 'position', 'email']) $(id).value = account[id] ?? '';
  person.showModal();
}

/* Changes the email. Says if it worked, and shows what is wrong if not. */
async function changeEmail(email) {
  const { data, error } = await db.functions.invoke('accounts', { body: { action: 'email', id: editing.id, email } });
  if (error && !error.context?.status) throw error;
  if (data?.status === 'ok') return true;
  const problem = {
    email_used: 'An account already uses that email address.',
    email_bad: 'That email is not accepted. Use another.'
  }[data?.status];
  if (problem) {
    setError('email', problem);
    $('email').focus();
  } else {
    console.error(error);
    showNote(NOT_SAVED);
  }
  return false;
}

onSubmit(personForm, 'Saving…', async () => {
  Object.keys(checks).forEach(id => setError(id, checks[id]()));
  const wrong = personForm.querySelector('[aria-invalid]');
  if (wrong) return wrong.focus();
  busy = true;
  try {
    // The email goes first: it is the part that can be refused.
    if (typed('email').toLowerCase() !== editing.email.toLowerCase()) {
      if (!(await changeEmail(typed('email')))) return;
      editing = { ...editing, email: typed('email') };
    }
    const names = { first_name: typed('first_name'), middle_name: typed('middle_name'), surname: typed('surname') };
    const { error } = await db.rpc('update_account', {
      p_id: editing.id,
      p_first: names.first_name,
      p_middle: names.middle_name,
      p_surname: names.surname,
      p_position: $('position').value
    });
    if (error?.code) {
      console.error(error);
      return showNote(error.message === 'not_found' ? 'This account was already deleted.' : NOT_SAVED);
    }
    if (error) throw error;
    person.close();
    await loadAccounts();
    say('accounts-message', `Changes to ${fullName(names)} are saved.`);
  } finally {
    busy = false;
  }
});

/* Approving needs no question: it can be taken back with Delete. The server approves
   the person and emails them. If only the email fails, the approval still counts. */
async function approve(account, button) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  button.textContent = 'Approving…';
  say('accounts-message', '');
  try {
    const { data, error } = await db.functions.invoke('accounts', { body: { action: 'approve', id: account.id } });
    if (error) throw error;
    await loadAccounts();
    if (data.told) say('accounts-message', `${fullName(account)} is approved. We emailed them.`);
    else
      say(
        'accounts-message',
        `${fullName(account)} is approved, but the email was not sent. Please tell them yourself.`,
        true
      );
    focusList();
  } catch (error) {
    console.error(error);
    await loadAccounts(); // The list shows what the database has, whatever went wrong.
    say('accounts-message', error.context?.status ? NOT_SAVED : UNREACHABLE, true);
  }
  busy = false;
}
// The button that was pressed is gone, so the keyboard goes on from the list.
function focusList() {
  $('accounts').closest('.scroll').focus({ preventScroll: true });
}

/* The question before the other changes */
const QUESTIONS = {
  delete: {
    title: 'Delete this account?',
    help: "They can no longer sign in, and this can't be undone. What they did stays in the activity log.",
    yes: 'Delete account',
    done: name => `${name}'s account is deleted.`
  },
  reject: {
    title: 'Reject this registration?',
    help: 'Their registration is removed. They can register again later.',
    yes: 'Reject',
    done: name => `${name}'s registration is rejected.`
  },
  admin: {
    title: 'Make this person an Admin?',
    help: 'The Admin dashboard opens the next time they sign in. You can turn them back into a User.',
    yes: 'Make admin',
    done: name => `${name} is an Admin now.`
  },
  user: {
    title: 'Make this person a User?',
    help: 'They lose Admin access right away. The User dashboard opens the next time they sign in.',
    yes: 'Make user',
    done: name => `${name} is a User now.`
  }
};
let question = null; // { kind, account }
function openQuestion(kind, account) {
  question = { kind, account };
  $('remove-title').textContent = QUESTIONS[kind].title;
  $('remove-who').replaceChildren(make('b', { textContent: fullName(account) }), ` (${account.username})`);
  $('remove-help').textContent = QUESTIONS[kind].help;
  $('remove-yes').textContent = QUESTIONS[kind].yes;
  $('remove-note').hidden = true;
  removeBox.classList.toggle('removes', kind === 'delete' || kind === 'reject');
  removeBox.showModal();
}
$('remove-yes').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  const { kind, account } = question,
    removes = kind === 'delete' || kind === 'reject';
  $('remove-yes').disabled = true;
  $('remove-yes').textContent = 'Please wait…';
  $('remove-note').hidden = true;
  try {
    const { error } = removes
      ? await db.rpc('delete_account', { p_id: account.id })
      : await db.rpc('set_access', { p_id: account.id, p_access: kind });
    if (error && !(removes && error.message === 'not_found')) throw error;
    removeBox.close();
    if (removes) {
      const row = $('accounts').querySelector(`[data-id="${account.id}"]`);
      if (row && !calm.matches)
        await row.animate({ opacity: [1, 0] }, { duration: 350, easing: 'ease-in-out', fill: 'forwards' }).finished;
      accounts = accounts.filter(a => a.id !== account.id);
      showAccounts();
    } else await loadAccounts();
    say('accounts-message', QUESTIONS[kind].done(fullName(account)));
    focusList();
  } catch (error) {
    console.error(error);
    $('remove-note').textContent = error.code ? NOT_SAVED : UNREACHABLE;
    $('remove-note').hidden = false;
  }
  busy = false;
  $('remove-yes').disabled = false;
  $('remove-yes').textContent = QUESTIONS[kind].yes;
});
for (const box of [person, removeBox]) {
  box.querySelector('.no').addEventListener('click', () => {
    if (!busy) box.close();
  });
  box.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });
}

/* Activity log */
const SENTENCES = {
  signed_in: () => ['signed in'],
  locked: () => ['got 5 wrong passwords, so that connection has to wait 15 minutes'],
  registered: () => ['registered an account'],
  password_changed: () => ['set a new password'],
  account_approved: about => ['approved ', about],
  account_rejected: about => ['rejected the registration of ', about],
  made_admin: about => ['made ', about, ' an Admin'],
  made_user: about => ['made ', about, ' a User'],
  account_created: about => ['added an account for ', about],
  account_edited: (about, actor) =>
    about === actor ? ['edited their own profile'] : ['edited the account of ', about],
  account_deleted: about => ['deleted the account of ', about],
  backup: () => ['downloaded a backup'],
  backup_on: () => ['turned on the automatic backup'],
  backup_off: () => ['turned off the automatic backup'],
  backup_failed: () => ['could not send the automatic backup'],
  item_stored: about => ['stored ', about],
  item_edited: about => ['edited ', about],
  item_issued: about => ['issued ', about],
  item_archived: about => ['deleted ', about, ' and moved it to the archive'],
  item_restored: about => ['restored ', about, ' from the archive'],
  issue_edited: about => ['edited the issued item ', about],
  issue_archived: about => ['deleted the issued item ', about, ' and moved it to the archive'],
  issue_restored: about => ['restored the issued item ', about, ' from the archive'],
  damage_stored: about => ['stored the damaged item ', about],
  damage_edited: about => ['edited the damaged item ', about],
  damage_archived: about => ['deleted the damaged item ', about, ' and moved it to the archive'],
  damage_restored: about => ['restored the damaged item ', about, ' from the archive'],
  request_stored: about => ['stored the request for ', about],
  request_edited: about => ['edited the request for ', about],
  request_approved: about => ['approved the request for ', about],
  issue_extended: about => ['extended the return date of the issued item ', about],
  request_extended: about => ['extended the return date of ', about],
  request_declined: about => ['declined the request for ', about],
  request_archived: about => ['deleted the request for ', about, ' and moved it to the archive'],
  request_restored: about => ['restored the request for ', about, ' from the archive'],
  return_stored: about => ['stored the returned item ', about],
  return_edited: about => ['edited the returned item ', about],
  return_archived: about => ['deleted the returned item ', about, ' and moved it to the archive'],
  return_restored: about => ['restored the returned item ', about, ' from the archive'],
  reminder_sent: about => ['emailed a return reminder to ', about],
  thanks_sent: about => ['emailed a thank-you to ', about],
  email_failed: about => ['could not email ', about]
};
let oldest = null,
  asked = 0;

async function loadActivity(older) {
  const turn = ++asked; // Only the newest request may draw.
  try {
    const kinds = $('show').value;
    const list = await ask('list_activity', {
      p_kinds: kinds ? kinds.split(',') : null,
      p_before: older ? oldest : null
    });
    if (turn !== asked) return;
    if (!older) $('activity').replaceChildren();
    let group = $('activity').lastElementChild;
    for (const item of list) {
      const at = new Date(item.at),
        day = dayName(at);
      if (group?.dataset.day !== day) {
        group = make('section', {}, make('h3', { textContent: day }), make('ul'));
        group.dataset.day = day;
        $('activity').append(group);
      }
      const [words, about, ending = ''] = SENTENCES[item.kind](item.about, item.actor);
      const text = make(
        'p',
        {},
        make('b', { textContent: item.actor }),
        ' ' + words,
        about ? make('b', { textContent: about }) : '',
        ending
      );
      if (item.details) text.append(make('small', { textContent: item.details }));
      const row = make(
        'li',
        { className: item.kind === 'locked' ? 'alert' : '' },
        make('time', { dateTime: item.at, textContent: timeOf(at) }),
        text
      );
      if (older && !calm.matches) row.animate({ opacity: [0, 1] }, { duration: 500, easing: 'ease-out' });
      group.lastElementChild.append(row);
    }
    if (list.length) oldest = list.at(-1).id;
    $('older').hidden = list.length < 50;
    $('activity-empty').hidden = $('activity').children.length > 0;
    $('activity-empty').textContent = 'Nothing here yet.';
  } catch (error) {
    console.error(error);
    if (turn !== asked) return;
    $('activity').replaceChildren();
    $('older').hidden = true;
    $('activity-empty').hidden = false;
    $('activity-empty').textContent = UNREACHABLE;
  }
}
$('show').addEventListener('change', () => {
  loadActivity();
  if (!calm.matches) $('activity').animate({ opacity: [0, 1] }, { duration: 500, easing: 'ease-out' });
});
$('older').addEventListener('click', () => loadActivity(true));

/* Backup */
async function loadLastBackup() {
  try {
    const [last] = await ask('list_activity', { p_kinds: ['backup'] });
    $('last-backup').textContent = last
      ? `Last download: ${dayName(new Date(last.at))}, ${timeOf(new Date(last.at))}`
      : 'Not downloaded yet.';
  } catch (error) {
    console.error(error);
  }
}
/* The one that Supabase emails every night (supabase/backups.sql), and its switch (backup-switch.sql). */
const ABOUT_AUTOMATIC = {
  true: $('automatic-about').textContent,
  false: 'Backups are manual now, and nothing is emailed. Use Download backup at least once a week.'
};
async function loadAutomaticBackup() {
  const line = $('automatic-backup');
  try {
    const { on, sent_at, late } = await ask('automatic_backup');
    const at = sent_at && new Date(sent_at);
    const last = at && `${dayName(at)}, ${timeOf(at)}`;
    $('automatic-switch').setAttribute('aria-checked', on);
    $('automatic-switch').disabled = false;
    $('automatic-about').textContent = ABOUT_AUTOMATIC[on];
    line.classList.toggle('bad', late);
    line.classList.toggle('off', !on);
    line.textContent = late
      ? `${last ? `Nothing has been sent since ${last}.` : 'No automatic backup has been sent yet.'} Download one for now, and check that the station's Gmail still works.`
      : last
        ? `Last sent: ${last}`
        : on
          ? 'The first one goes out at 10:00 PM.'
          : '';
  } catch (error) {
    console.error(error);
    line.classList.add('bad');
    line.textContent = error.code ? 'The automatic backup could not be read. Reload the page.' : UNREACHABLE;
  }
}
$('automatic-switch').addEventListener('click', async () => {
  const button = $('automatic-switch'),
    on = button.getAttribute('aria-checked') !== 'true';
  if (button.ariaBusy === 'true') return;
  button.ariaBusy = 'true'; // Not disabled, so the keyboard stays on it.
  try {
    await ask('set_automatic_backup', { p_on: on });
    await loadAutomaticBackup();
  } catch (error) {
    console.error(error);
    $('automatic-backup').classList.add('bad');
    $('automatic-backup').textContent = error.code ? NOT_SAVED : UNREACHABLE;
  }
  button.ariaBusy = 'false';
});
$('backup').addEventListener('click', async () => {
  $('backup').disabled = true;
  $('backup').textContent = 'Preparing…';
  say('backup-message', '');
  try {
    const file = excelFile(await ask('make_backup'));
    const now = new Date(),
      two = n => String(n).padStart(2, '0');
    const link = make('a', {
      href: URL.createObjectURL(file),
      download: `BFP Logistics backup ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}.xlsx`
    });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    say('backup-message', 'The backup is in your Downloads folder.');
    loadLastBackup();
  } catch (error) {
    console.error(error);
    say('backup-message', error.code ? 'The backup was not made. Reload the page and try again.' : UNREACHABLE, true);
  }
  $('backup').disabled = false;
  $('backup').textContent = 'Download backup';
});

refresh();
// On the other sections too, so the number of waiting people shows in the menu.
if (configured && location.hash !== '#settings')
  db.auth.getSession().then(({ data }) => {
    if (data.session) loadAccounts();
  });
