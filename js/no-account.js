/* Request an item without an account: who is asking, what they need, then the code from their email.
   Nothing is stored before the code is right. The database makes and checks the code, has the limits
   and checks every field again (supabase/no-account-requests.sql). This page can't read any record. */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
{
  const {
    typed,
    number,
    day,
    amount,
    amountProblem,
    watch,
    watchQuantity,
    checks,
    neaten,
    nameCase,
    itemCase,
    sentenceCase,
    suggestUnits,
    emailProblem,
    contactProblem,
    contactField,
    dateProblem,
    dateLimits
  } = records;
  const STATION = '0917 555 0199';
  const STEPS = {
    1: ['first', 'surname', 'contact', 'email'],
    2: ['item', 'date', 'quantity', 'unit', 'purpose'],
    3: ['code']
  };
  const GUIDANCE = {
    1: 'Step 1 of 3: about you',
    2: 'Step 2 of 3: what you need',
    3: 'Step 3 of 3: enter the code we emailed you'
  };
  const SENDING = {
    email_bad: 'That email address is not accepted. Use another.',
    too_soon: 'We just sent a code there. Wait a minute, then try again.',
    too_many: 'That address got 5 codes today. Try again tomorrow, or use another.'
  };
  let step = 1,
    ticket = null,
    ticketEmail = '';

  const nameLength = () => ['first', 'middle', 'surname'].map(typed).filter(Boolean).join(' ').length;
  watch({
    first: () => (typed('first') ? '' : 'Enter your first name.'),
    surname: () =>
      !typed('surname')
        ? 'Enter your surname.'
        : nameLength() > 120
          ? 'Your whole name can have 120 letters at most.'
          : '',
    contact: () => contactProblem('contact'),
    email: () => emailProblem('email'),
    item: () => (typed('item') ? '' : 'Enter the item name.'),
    date: () => dateProblem('date'),
    quantity: () => amountProblem('quantity'),
    unit: () => (typed('unit') ? '' : 'Enter the unit.'),
    purpose: () => (typed('purpose') ? '' : 'Enter what it is for.'),
    code: () => (/^\d{6}$/.test($('code').value) ? '' : 'Enter all 6 digits from the email.')
  });
  watchQuantity('quantity');
  suggestUnits('unit', () => []);
  for (const id of ['first', 'middle', 'surname']) neaten(id, nameCase);
  neaten('item', itemCase);
  neaten('purpose', sentenceCase);
  contactField('contact');
  dateLimits('date');

  /* Marks how far the person is on the way to the station. */
  function onTheWay(place) {
    [...$('way-there').children].forEach((one, i) => {
      one.classList.toggle('past', i < place);
      if (i === place) one.setAttribute('aria-current', 'step');
      else one.removeAttribute('aria-current');
    });
  }

  function showStep(next, focus) {
    const forward = next > step;
    step = next;
    showNote('');
    for (const n in STEPS) $('step-' + n).hidden = step !== Number(n);
    $('step').textContent = GUIDANCE[step];
    onTheWay(step === 3 ? 1 : 0);
    $(focus || STEPS[step].find(id => $(id).hasAttribute('aria-invalid')) || STEPS[step][0]).focus({
      preventScroll: true
    });
    if (!calm.matches)
      $('step-' + step).animate(
        { opacity: [0, 1], transform: [`translateX(${forward ? 24 : -24}px)`, 'none'] },
        { duration: 420, easing: 'cubic-bezier(.25,.6,.3,1)' }
      );
  }
  function checkStep(n) {
    STEPS[n].forEach(id => setError(id, checks[id]()));
    const wrong = STEPS[n].find(id => $(id).hasAttribute('aria-invalid'));
    if (wrong && step === n) $(wrong).focus();
    return !wrong;
  }
  const busy = () => Boolean(document.querySelector('#request-form .go:disabled, #new-code:disabled'));
  document.querySelectorAll('[data-back]').forEach(button =>
    button.addEventListener('click', () => {
      if (!busy()) showStep(step - 1);
    })
  );
  $('fix-email').addEventListener('click', () => {
    if (!busy()) showStep(1, 'email');
  });

  /* The program on Supabase's server. A refusal comes back as a status, not as an error. */
  async function send(body) {
    const { data, error } = await db.functions.invoke('requests', { body });
    if (error?.context?.status === 400) return { status: 'bad_details' };
    if (error) throw error;
    return data;
  }
  async function sendCode() {
    const email = typed('email');
    const { status, ticket: made } = await send({ visitor: 'code', email });
    if (status !== 'ok') {
      showNote(
        SENDING[status] ??
          (status === 'busy'
            ? `Too many requests right now. Try later, or call ${STATION}.`
            : `The code was not sent. Check your email address, or call ${STATION}.`)
      );
      return false;
    }
    ticket = made;
    ticketEmail = email.toLowerCase();
    $('sent-to').textContent = email;
    $('code').value = '';
    $('code').dispatchEvent(new Event('input'));
    setError('code', '');
    return true;
  }
  $('new-code').addEventListener('click', async () => {
    if (busy()) return;
    $('new-code').disabled = true;
    showNote('');
    try {
      if (await sendCode()) {
        showNote('A new code is on its way. The old one no longer works here.', 'good');
        $('code').focus();
      }
    } catch (error) {
      console.error(error);
      showNote(UNREACHABLE);
    }
    $('new-code').disabled = false;
  });

  onSubmit($('request-form'), 'Please wait…', async () => {
    if (!checkStep(step)) return;
    if (step === 1) return showStep(2);
    if (step === 2) {
      if (!checkStep(1)) return showStep(1);
      // Someone who only went back to correct a detail still has a code that works.
      if (ticket && ticketEmail === typed('email').toLowerCase()) return showStep(3);
      if (await sendCode()) showStep(3);
      return;
    }
    if (ticketEmail !== typed('email').toLowerCase()) return showStep(2);
    const { status, request, told } = await send({
      visitor: 'request',
      ticket,
      code: $('code').value,
      first: typed('first'),
      middle: typed('middle'),
      surname: typed('surname'),
      contact: typed('contact'),
      item: typed('item'),
      quantity: amount('quantity'),
      unit: typed('unit'),
      purpose: typed('purpose'),
      return_date: $('date').value
    });
    if (status === 'ok') return showSent(request, told);
    if (status === 'code_wrong') return refuseCode('code', 'That code is wrong. Check the newest email.');
    if (status === 'code_old') return refuseCode('code', 'That code no longer works. Email a new one below.');
    if (status === 'bad_date') {
      showStep(2, 'date');
      return setError('date', 'Choose today or a later day.');
    }
    showNote('That was not accepted. Go back and check what you typed.');
  });

  /* told: true once the copy is emailed, false when that failed. */
  function showSent(request, told) {
    const details = [
      ['Item', request.item_name],
      ['Quantity', `${number(request.quantity)} ${request.unit}`],
      ['Return date', day(request.return_date)],
      ['Contact number', request.contact_number],
      ['Requestor', request.requestor],
      ['Purpose', request.purpose]
    ];
    $('sent-news').textContent =
      told === false
        ? `Your request is waiting for approval, but we could not email your copy. Write down the ID below, or call ${STATION}.`
        : `We emailed a copy to ${request.email}. Wait for our next email before you go to the station.`;
    $('sent-news').classList.toggle('bad', told === false);
    $('sent-code').textContent = request.code;
    $('sent-details').replaceChildren(
      ...details.map(([name, value]) =>
        make(
          'div',
          { className: value.length > 58 ? 'long' : value.length > 36 ? 'mid' : '' },
          make('dt', { textContent: name }),
          make('dd', { textContent: value })
        )
      )
    );
    $('asking').hidden = true;
    $('sent').hidden = false;
    onTheWay(2);
    $('sent-title').focus({ preventScroll: true });
    ticket = null;
  }
  /* The next request keeps who is asking, and needs a new code. */
  $('another').addEventListener('click', () => {
    for (const id of STEPS[2]) {
      $(id).value = '';
      setError(id, '');
    }
    $('sent').hidden = true;
    $('asking').hidden = false;
    showStep(2);
  });
}
