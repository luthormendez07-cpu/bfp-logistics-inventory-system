/* The Requested page of the Users: the button that opens the form, and the requests they sent.
   The database gives them only their own (supabase/user-requests.sql), whatever this page asks for.
   It also takes their name, email address and contact number from their account (supabase/contact-number.sql). */
{
  const { number, allRows, tally, cell, when, day } = records;
  const button = $('request-open'),
    SHOWN = 100; // Rows drawn at a time.
  let requests = [],
    given = new Map(),
    loaded = false,
    limit = SHOWN,
    turn = 0;

  async function loadRequests() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [newRequests, issues] = await Promise.all([
        allRows(
          'requests',
          'id, code, item_name, quantity, unit, purpose, requested_at, return_date, contact_number, status, decided_by'
        ),
        allRows('issues', 'id, request_id, issued_by, archived_at')
      ]);
      if (mine !== turn) return;
      requests = newRequests;
      given = new Map(issues.filter(i => i.request_id && !i.archived_at).map(i => [i.request_id, i.issued_by]));
      loaded = true;
      showRequests();
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      if (loaded) say('requests-message', UNREACHABLE, true);
      else {
        $('requests-empty').textContent = UNREACHABLE;
        $('requests-panel').classList.remove('loading');
      }
    }
  }
  function requestRow(record) {
    const state = given.has(record.id) ? 'issued' : record.status,
      by = given.get(record.id) ?? record.decided_by;
    const row = make(
      'tr',
      {},
      cell('ID', 'code', record.code),
      cell('Item name', 'title', make('b', { textContent: record.item_name })),
      cell('Quantity', '', number(record.quantity)),
      cell('Unit', '', record.unit),
      cell('Purpose', 'remarks', record.purpose),
      when('Requested date', record.requested_at),
      cell('Return date', 'day', day(record.return_date)),
      cell(
        'Status',
        'state ' + state,
        make('b', { textContent: requestForm.STATUS[state] }),
        ...(by ? [make('small', { textContent: by })] : [])
      )
    );
    row.dataset.id = record.id;
    return row;
  }
  function showRequests() {
    $('requests').replaceChildren(...requests.slice(0, limit).map(requestRow));
    $('requests-more').hidden = requests.length <= limit;
    tally('requests', requests.length, requests.length, 'request');
    $('requests-table').hidden = !requests.length;
    $('requests-empty').hidden = requests.length > 0;
    $('requests-empty').textContent = 'You have no requests yet.';
    // The button is in the center until there is a list to be above.
    $('requests-panel').classList.remove('loading');
    $('requests-panel').classList.toggle('first', !requests.length);
  }
  $('requests-more').addEventListener('click', () => {
    limit += SHOWN;
    showRequests();
  });

  const refresh = () => {
    if (configured && location.hash === '#request-items') loadRequests();
  };
  window.addEventListener('hashchange', () => {
    say('requests-message', '');
    refresh();
  });
  // Coming back to this window shows what was approved meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });

  const { openRequest } = requestForm({ own: true, load: loadRequests, added: loadRequests });
  // An account from before the contact number was asked has none. The one in their newest request is filled in then.
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    say('requests-message', '');
    try {
      const profile = await currentProfile();
      if (!profile) return location.replace('login.html');
      openRequest(null, { hasContact: Boolean(profile.contact_number), contact: requests[0]?.contact_number });
    } catch (error) {
      console.error(error);
      say('requests-message', UNREACHABLE, true);
    } finally {
      button.disabled = false;
    }
  });
  refresh();
}
