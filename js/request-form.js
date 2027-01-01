/* The box with the form that asks for an item. The Super admin and the Admins open it from their list in
   js/requests.js, for anyone who asks. Users open it for themselves in js/request-item.js (own):
   then it has one step, because the database takes their name, email address and contact number from their account.
   Only an account without a contact number is asked for it, once.
   The database checks everything here again, in supabase/user-requests.sql and contact-number.sql.
   used: the requests that are there, for the units. load: loads the list again. added: what to do once a new one is stored.
   exportSlip: downloads a request as a PDF. Only the Admins have it. */
function requestForm({ own = false, used = () => [], load = async () => {}, added = async () => {}, exportSlip } = {}) {
  const {
    number,
    typed,
    cell,
    day,
    field,
    sheet,
    amount,
    amountProblem,
    watch,
    watchQuantity,
    refuse,
    open,
    note,
    works,
    done,
    slip,
    suggestUnits,
    neaten,
    nameCase,
    itemCase,
    sentenceCase,
    emailProblem,
    contactProblem,
    contactField,
    dateProblem,
    dateLimits,
    request
  } = records;
  const SEND = own ? 'Send request' : 'Store request';

  /* What the slip shows, and the row in the list of the Admins. */
  const requestCells = record => [
    cell('Item name', 'title', make('b', { textContent: record.item_name })),
    cell('Quantity', '', number(record.quantity)),
    cell('Unit', '', record.unit),
    ...(own ? [] : [cell('Requestor', '', record.requestor)]),
    cell('Purpose', 'remarks', record.purpose),
    cell('Return date', 'day', day(record.return_date)),
    ...(own
      ? []
      : [
          cell('Contact number', 'day', record.contact_number),
          cell('Email address', 'mail', record.email.split('@')[0], '@', make('wbr'), record.email.split('@')[1])
        ])
  ];

  /* The box with the form, in two steps: who is asking, then what they need. Users only have the second. */
  const third = own ? 'third' : 'half';
  const contact = `<div class="${third}">${field('request-contact', 'Contact number', '', 'inputmode="numeric" required placeholder="09xx-xxx-xxxx"')}</div>`;
  const box = sheet(
    'request-box',
    'Request an item',
    `${
      own
        ? ''
        : `
    <div class="fields" id="request-step-1">
      <div class="half">${field('request-first', 'First name', '', 'maxlength="60" required')}</div>
      <div class="half">${field('request-middle', 'Middle name (optional)', '', 'maxlength="60"')}</div>
      <div class="half">${field('request-surname', 'Surname', '', 'maxlength="60" required')}</div>
      ${contact}
      <div>${field('request-email', 'Email address', '', 'inputmode="email" maxlength="190" required spellcheck="false"')}</div>
    </div>`
    }
    <div class="fields" id="request-step-2"${own ? '' : ' hidden'}>
      <div class="half">${field('request-name', 'Item name', '', 'maxlength="120" required')}</div>
      <div class="half">${field('request-date', 'Return date', '', 'required')}</div>
      <div class="${third}">${field('request-quantity', 'Quantity', '', 'inputmode="numeric" maxlength="9" required')}</div>
      <div class="${third}">${field('request-unit', 'Unit', '', 'maxlength="30" required placeholder="Such as pcs"')}</div>
      ${own ? contact : ''}
      <div>${field('request-purpose', 'Purpose', '', 'maxlength="200" required')}</div>
    </div>`,
    own ? SEND : 'Next'
  );
  box.querySelector('.fields').className = 'steps';
  $('request-date').type = 'date';
  const back = make('button', { type: 'button', className: 'quiet back', textContent: 'Back', hidden: true });
  box.querySelector('.choices').prepend(back);
  const form = box.querySelector('form'),
    go = form.querySelector('.go');

  const nameLength = () =>
    ['first', 'middle', 'surname']
      .map(id => typed('request-' + id))
      .filter(Boolean)
      .join(' ').length;
  let editing = null,
    asksContact = true,
    step = own ? 2 : 1;
  if (!own)
    watch({
      'request-first': () => (typed('request-first') ? '' : 'Enter the first name.'),
      'request-surname': () =>
        !typed('request-surname')
          ? 'Enter the surname.'
          : nameLength() > 120
            ? 'The whole name can have 120 letters at most.'
            : '',
      'request-email': () => emailProblem('request-email')
    });
  watch({
    'request-name': () => (typed('request-name') ? '' : 'Enter the item name.'),
    'request-quantity': () => amountProblem('request-quantity'),
    'request-unit': () => (typed('request-unit') ? '' : 'Enter the unit.'),
    'request-purpose': () => (typed('request-purpose') ? '' : 'Enter what it is for.'),
    'request-date': () => dateProblem('request-date', editing?.return_date),
    'request-contact': () => (asksContact ? contactProblem('request-contact') : '')
  });
  watchQuantity('request-quantity');
  suggestUnits('request-unit', used);

  if (!own) for (const id of ['first', 'middle', 'surname']) neaten('request-' + id, nameCase);
  neaten('request-name', itemCase);
  neaten('request-purpose', sentenceCase);
  contactField('request-contact');
  const STEP_1 = ['request-first', 'request-surname', 'request-contact', 'request-email'];

  function showStep(next, focus = true) {
    const forward = next > step;
    step = next;
    for (const n of [1, 2]) $('request-step-' + n).hidden = n !== step;
    back.hidden = step === 1;
    go.textContent = step === 1 ? 'Next' : editing ? 'Save changes' : SEND;
    $('request-box-help').textContent =
      (editing ? editing.code + ', step ' : 'Step ') +
      (step === 1 ? '1 of 2: who is asking' : '2 of 2: what they need');
    note(box, '');
    if (!focus) return;
    $(step === 1 ? 'request-first' : 'request-name').focus({ preventScroll: true });
    if (!calm.matches)
      $('request-step-' + step).animate(
        { opacity: [0, 1], transform: [`translateX(${forward ? 24 : -24}px)`, 'none'] },
        { duration: 420, easing: 'cubic-bezier(.25,.6,.3,1)' }
      );
  }
  back.addEventListener('click', () => {
    if (!go.disabled) showStep(1);
  });
  // On the first step the button, or Enter, only goes on to the second. This runs before the saving below.
  form.addEventListener('submit', event => {
    if (step === 2) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    STEP_1.forEach(id => setError(id, records.checks[id]()));
    const wrong = STEP_1.find(id => $(id).hasAttribute('aria-invalid'));
    if (wrong) $(wrong).focus();
    else showStep(2);
  });
  const stored = slip(box, own ? 'Request sent' : 'Request stored', 'requests', exportSlip);

  /* record: the request to correct. known: what is filled in already in a new one. */
  function openRequest(record, known = {}) {
    editing = record ?? null;
    stored.hide();
    $('request-box-title').textContent = record ? 'Edit request' : 'Request an item';
    const values = record
      ? {
          first: record.first_name,
          middle: record.middle_name,
          surname: record.surname,
          contact: record.contact_number,
          email: record.email,
          name: record.item_name,
          quantity: record.quantity,
          unit: record.unit,
          purpose: record.purpose,
          date: record.return_date
        }
      : known;
    for (const id of ['first', 'middle', 'surname', 'contact', 'email', 'name', 'quantity', 'unit', 'purpose', 'date'])
      if ($('request-' + id)) $('request-' + id).value = values[id] ?? '';
    dateLimits('request-date', record?.return_date);
    say('requests-message', '');
    if (own) {
      asksContact = !known.hasContact;
      $('request-contact').parentElement.hidden = !asksContact;
      for (const id of ['request-quantity', 'request-unit', 'request-contact'])
        $(id).parentElement.className = asksContact ? 'third' : 'half';
      $('request-box-help').textContent = asksContact
        ? 'Enter your contact number this one time. It is saved to your account.'
        : 'Your name, email address and contact number come from your account.';
    } else showStep(1, false);
    open(box);
  }

  /* Emails the requestor a copy. The request is stored already, so the slip does not wait for it. */
  async function sendCopy({ id, code, email, contact_number }) {
    let told = false;
    try {
      const { data, error } = await db.functions.invoke('requests', { body: { id, copy: true } });
      if (error) throw error;
      told = data.told === true;
    } catch (error) {
      console.error(error);
    }
    const text = told
      ? `It is waiting for approval. We emailed a copy to ${email}.`
      : `It is waiting for approval, but the copy was not emailed to ${email}.`;
    // When the slip was closed meanwhile, the page says it. Only a problem still matters then.
    if (!stored.tell(id, text, !told) && !told)
      say(
        'requests-message',
        `${code} is ${own ? 'sent' : 'stored'}, but its copy was not emailed.${own ? '' : ` Please tell them: ${contact_number}.`}`,
        true
      );
  }

  works(box, async () => {
    const values = {
      // The database takes these from the account of a User.
      ...(own
        ? { p_first: null, p_middle: null, p_surname: null, p_email: null }
        : {
            p_first: typed('request-first'),
            p_middle: typed('request-middle'),
            p_surname: typed('request-surname'),
            p_email: typed('request-email')
          }),
      p_contact: asksContact ? typed('request-contact') : null,
      p_item: typed('request-name'),
      p_quantity: amount('request-quantity'),
      p_unit: typed('request-unit'),
      p_purpose: typed('request-purpose'),
      p_return_date: $('request-date').value
    };
    const result = editing
      ? await ask('edit_request', { p_id: editing.id, ...values })
      : await ask('store_request', { p_request: request(), ...values });
    if (result.status === 'bad_date') return refuse('request-date', 'Choose today or a later day.');
    if (result.status === 'no_contact')
      return note(box, 'Add your contact number in Settings, under Profile. Then try again.');
    if (result.status === 'too_many')
      return note(box, 'You sent 20 requests in the last 24 hours, which is the most. Try again later.');
    if (result.status === 'decided') {
      load();
      return note(box, requestForm.DECIDED[result.decision]);
    }
    if (editing) return done(box, load, 'requests', result.id, `Changes to ${result.code} are saved.`);
    stored.show(result, `It is waiting for approval. Emailing a copy to ${result.email}…`, requestCells(result));
    sendCopy(result);
    await added();
  });

  return { openRequest, requestCells };
}
requestForm.DECIDED = { approved: 'Someone already approved it.', declined: 'Someone already declined it.' };
requestForm.STATUS = { waiting: 'Waiting', approved: 'Approved', declined: 'Declined', issued: 'Issued' };
