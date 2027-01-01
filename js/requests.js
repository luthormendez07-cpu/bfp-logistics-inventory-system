/* The Requested page of the Super admin and the Admins, and its part of the Archive in Settings.
   A request is only a request: it never changes the stock, and the item is whatever the requestor
   typed. Once it is approved, someone issues the item in Issuance, and that takes it off the stock.
   Approving goes through the requests function on Supabase's server (supabase/functions/requests),
   because it also emails the requestor. So does the copy they get when a request is stored. Requests hold contact details, so the database gives
   Users only their own. It checks everything here again, in supabase/requests-only.sql, names-and-copies.sql, issue-for-requests.sql, in-person-requests.sql and user-requests.sql.
   The page of the Users is js/request-item.js.
   What is issued in person in Issuance is here too, already approved. */
{
  const { number, allRows, tally, cell, actions, sheet, open, note, works, done, restore, extender } = records;
  const { DECIDED, STATUS } = requestForm;
  const canRestore = document.body.dataset.access === 'superadmin',
    SHOWN = 100; // Rows drawn at a time.
  const amountOf = record => `${number(record.quantity)} ${record.unit}`;
  let requests = [],
    archived = [],
    returned = new Set(),
    given = new Map(),
    loaded = false,
    limit = SHOWN,
    turn = 0;

  /* The list */
  async function loadRequests() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [newRequests, issues] = await Promise.all([
        allRows(
          'requests',
          'id, code, item_name, quantity, unit, first_name, middle_name, surname, requestor, purpose, return_date, contact_number, email, in_person, no_account, requested_at, status, decided_by, decided_at, archived_at, archived_by'
        ),
        allRows('issues', 'id, request_id, quantity, returned, issued_by, archived_at')
      ]);
      if (mine !== turn) return;
      // Those that still wait for an answer come first.
      requests = newRequests
        .filter(i => !i.archived_at)
        .sort((a, b) => (b.status === 'waiting') - (a.status === 'waiting'));
      archived = newRequests.filter(i => i.archived_at).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
      given = new Map(issues.filter(i => i.request_id && !i.archived_at).map(i => [i.request_id, i.issued_by]));
      returned = new Set(
        issues.filter(i => i.request_id && !i.archived_at && i.returned >= i.quantity).map(i => i.request_id)
      );
      loaded = true;
      showRequests();
      showArchive();
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      for (const list of ['requests', 'archive-requests']) {
        if (loaded) say(list + '-message', UNREACHABLE, true);
        else $(list + '-empty').textContent = UNREACHABLE;
      }
    }
  }

  const buttonsFor = (record, ...buttons) => actions({ name: record.item_name, code: record.code }, ...buttons);
  // An approved request is issued once Issuance has an item for it. Deleting that item makes it approved again.
  const stateOf = record => (given.has(record.id) ? 'issued' : record.status);
  function statusCell(record) {
    if (record.status !== 'waiting') {
      return cell(
        'Status',
        'state ' + stateOf(record),
        make('b', { textContent: STATUS[stateOf(record)] }),
        make('small', { textContent: given.get(record.id) ?? record.decided_by })
      );
    }
    const answer = buttonsFor(
      record,
      ['Approve', 'yes', () => openApprove(record)],
      ['Decline', 'del', () => openDecline(record)]
    );
    answer.className = 'state';
    answer.dataset.label = 'Status';
    return answer;
  }
  // How it came in, when it was not stored here in Requested.
  const wayIn = record => (record.in_person ? 'In person' : record.no_account ? 'No account' : '');
  const wayOf = record => (wayIn(record) ? [make('small', { className: 'way', textContent: wayIn(record) })] : []);
  function requestRow(record) {
    const slip = ['Export slip', '', () => exportSlip(record.id)],
      remove = ['Delete', 'del', () => openDelete(record)];
    const cells = requestCells(record);
    // More time can be given until everything is returned.
    if (record.status === 'approved' && !returned.has(record.id)) {
      cells
        .find(one => one.dataset.label === 'Return date')
        .append(
          ...buttonsFor(record, [
            'Extend',
            '',
            () => openExtend({ ...record, borrower: record.requestor, contact: record.contact_number || record.email })
          ]).childNodes
        );
    }
    const row = make(
      'tr',
      {},
      cell('ID', 'code', record.code, ...wayOf(record)),
      ...cells,
      statusCell(record),
      record.status === 'waiting'
        ? buttonsFor(record, slip, ['Edit', '', () => openRequest(record)], remove)
        : buttonsFor(record, slip, remove)
    );
    row.dataset.id = record.id;
    return row;
  }

  function showRequests() {
    const words = $('requests-find').value.trim().toLowerCase();
    const found = requests.filter(i =>
      `${i.code} ${i.item_name} ${i.requestor} ${i.purpose} ${i.contact_number} ${i.email} ${STATUS[stateOf(i)]} ${wayIn(i)}`
        .toLowerCase()
        .includes(words)
    );
    $('requests').replaceChildren(...found.slice(0, limit).map(requestRow));
    $('requests-export').disabled = !requests.length;
    $('requests-more').hidden = found.length <= limit;
    tally('requests', found.length, requests.length, 'request');
    $('requests-table').hidden = !found.length;
    $('requests-empty').hidden = found.length > 0;
    $('requests-empty').textContent = requests.length
      ? 'No request matches your search.'
      : 'No requests yet. Press Request an item to store the first one.';
  }
  $('requests-find').addEventListener('input', () => {
    limit = SHOWN;
    showRequests();
  });
  $('requests-more').addEventListener('click', () => {
    limit += SHOWN;
    showRequests();
  });

  const archiveOpen = () => location.hash === '#settings' && chosenTab().id === 'tab-archive';
  const refresh = () => {
    if (configured && (location.hash === '#request-items' || archiveOpen())) loadRequests();
  };
  window.addEventListener('hashchange', () => {
    say('requests-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });

  /* Downloads the slip of a request. One that was stored just now may still be on its way to the list. */
  const exportSlip = id =>
    pdfs.save('requests-message', async () => {
      if (!requests.some(i => i.id === id)) await loadRequests();
      const record = requests.find(i => i.id === id);
      return papers.requestSlip(record, STATUS[stateOf(record)]);
    });

  const { text, itemOf, many, on, ID } = papers;
  exportAll({
    page: 'requests',
    what: 'Requested items',
    one: 'request',
    about: 'the dates the items were requested',
    nothing: 'Nothing was requested in these dates.',
    key: 'requested_at',
    rows: () => requests,
    columns: [
      ['Date', on('requested_at'), 'date'],
      ID,
      ['Item', i => itemOf(i)[0]],
      ['Quantity', many('quantity'), 'n'],
      ['Requestor', i => [text('b', '', i.requestor), text('small', '', i.contact_number)]],
      ['Purpose', i => i.purpose],
      ['Return date', i => papers.day(i.return_date), 'date'],
      ['Status', i => STATUS[stateOf(i)]]
    ]
  });

  /* The box with the form is in js/request-form.js. */
  const { openRequest, requestCells } = requestForm({
    used: () => requests,
    load: loadRequests,
    exportSlip,
    added: () => {
      $('requests-find').value = ''; // So the new record is in view.
      limit = SHOWN;
      return loadRequests();
    }
  });
  $('request-open').addEventListener('click', () => openRequest());

  /* Approve, decline and delete each ask first. */
  const question = (id, title, button) => {
    const asks = sheet(id, title, '', button);
    asks.classList.add('small');
    asks.querySelector('.fields').remove();
    return asks;
  };
  let about = null;
  const askFirst = (asks, record, ...words) => {
    about = record;
    $(asks.id + '-help').replaceChildren(...words);
    say('requests-message', '');
    open(asks);
  };
  const what = record => make('b', { textContent: `${amountOf(record)} of ${record.item_name}` });

  const approveBox = question('request-approve-box', 'Approve this request?', 'Approve');
  function openApprove(record) {
    askFirst(
      approveBox,
      record,
      what(record),
      ` for ${record.requestor}. We'll email ${record.email} that it is ready for pickup. `,
      'The stock stays the same until you issue the item in Issuance.'
    );
  }
  works(approveBox, async () => {
    const { data, error } = await db.functions.invoke('requests', { body: { id: about.id } });
    if (error) {
      if (!error.context?.status) throw error;
      console.error(error);
      return note(
        approveBox,
        error.context.status === 403 || error.context.status === 401
          ? 'Your access has changed. Sign in again.'
          : 'That was not saved. Reload the page and try again.'
      );
    }
    if (data.status !== 'ok') {
      loadRequests();
      return note(
        approveBox,
        data.status === 'decided' ? DECIDED[data.decision] : 'It is no longer there. Reload the page.'
      );
    }
    const saved = `${about.code} is approved.`,
      next = 'Issue the item in Issuance when they pick it up, and choose this request there.';
    await done(approveBox, loadRequests, 'requests', about.id, `${saved} We emailed ${about.first_name}. ${next}`);
    if (!data.told)
      say('requests-message', `${saved} The email was not sent, so please call ${about.contact_number}. ${next}`, true);
  });

  const declineBox = question('request-decline-box', 'Decline this request?', 'Decline request');
  const openDecline = record =>
    askFirst(
      declineBox,
      record,
      what(record),
      ` for ${record.requestor}. They won't get an email, so please tell them: ${record.contact_number}.`
    );
  works(declineBox, async () => {
    const { status, decision } = await ask('decline_request', { p_id: about.id });
    if (status === 'decided') {
      loadRequests();
      return note(declineBox, DECIDED[decision]);
    }
    await done(declineBox, loadRequests, 'requests', about.id, `${about.code} is declined.`);
  });

  /* More time for the borrower. The reminders follow the new date. */
  const openExtend = extender('request', 'requests', loadRequests);

  /* The record moves to the archive, nothing is erased. */
  const deleteBox = question('request-delete-box', 'Delete this request?', 'Delete request');
  const openDelete = record =>
    askFirst(
      deleteBox,
      record,
      make('b', { textContent: record.code }),
      ` moves to the Archive in Settings. `,
      `${record.in_person ? `So does its record in Issuance, and ${amountOf(record)} go back to the current stock. ` : ''}${canRestore ? 'You' : 'Only the Super admin'} can restore it.${record.status === 'approved' && !record.in_person ? ' While it is there, the requestor gets no reminder or thank-you emails.' : ''}`
    );
  works(deleteBox, async () => {
    const { status, returns } = await ask('archive_request', { p_id: about.id });
    if (status === 'has_returns')
      return note(deleteBox, `Some of it was returned already. Delete ${returns} in Returned first.`);
    await done(deleteBox, loadRequests, 'requests', about.id, `${about.code} is in the archive now.`);
  });

  /* Its part of the Archive */
  function showArchive() {
    const words = $('archive-requests-find').value.trim().toLowerCase();
    const found = archived.filter(i =>
      `${i.code} ${i.item_name} ${i.requestor} ${STATUS[stateOf(i)]} ${i.archived_by}`.toLowerCase().includes(words)
    );
    $('archive-requests').replaceChildren(
      ...found.map(record => {
        const [title, , , requestor, , date] = requestCells(record);
        const row = make(
          'tr',
          {},
          cell('ID', 'code', record.code, ...wayOf(record)),
          title,
          cell('Quantity', '', amountOf(record)),
          requestor,
          date,
          cell('Status', 'state ' + stateOf(record), make('b', { textContent: STATUS[stateOf(record)] })),
          cell('Deleted by', '', record.archived_by),
          records.when('Date deleted', record.archived_at)
        );
        if (canRestore)
          row.append(
            buttonsFor(record, [
              'Restore',
              '',
              event =>
                restore(event.target, loadRequests, 'archive-requests', async () => {
                  const { status, stock } = await ask('restore_request', { p_id: record.id });
                  if (status === 'not_enough')
                    return [`${record.code} needs ${amountOf(record)}, but only ${number(stock)} are in stock.`, true];
                  if (status === 'no_issue')
                    return ['Its item was issued for an online request instead, so it stays here.', true];
                  return [`${record.code} is back in Requested.`];
                })
            ])
          );
        row.dataset.id = record.id;
        return row;
      })
    );
    $('archive-requests-table').hidden = !found.length;
    $('archive-requests-empty').hidden = found.length > 0;
    $('archive-requests-empty').textContent = archived.length
      ? 'No archived record matches your search.'
      : 'No deleted records.';
  }
  $('archive-requests-find').addEventListener('input', showArchive);
  $('settings-tabs').addEventListener('tabopen', () => {
    say('archive-requests-message', '');
    refresh();
  });
  refresh();
}
