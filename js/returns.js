/* The Returned page on all three dashboards, and its part of the Archive in Settings. A return
   belongs to an issued item, so only what is still borrowed can be returned. The Super admin and
   Admins store returns, and edit and delete the records. Only the Super admin restores them, and
   Users only see the list. The database checks this again and keeps the current stock right, in
   supabase/requests-only.sql and reminders.sql, so hiding the buttons is only for convenience. */
{
  const {
    number,
    typed,
    allRows,
    tally,
    cell,
    when,
    serial,
    actions,
    field,
    sheet,
    amount,
    watch,
    refuse,
    open,
    note,
    works,
    done,
    restore,
    slip,
    suggest,
    watchQuantity,
    amountProblem,
    day,
    neaten,
    nameCase,
    request
  } = records;
  const canEdit = document.body.dataset.access !== 'user',
    canRestore = document.body.dataset.access === 'superadmin',
    SHOWN = 100; // Rows drawn at a time.
  let returns = [],
    archived = [],
    issues = [],
    requests = [],
    loaded = false,
    limit = SHOWN,
    turn = 0;

  /* The list */
  async function loadReturns() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [newReturns, newIssues, newRequests] = await Promise.all([
        allRows(
          'returns',
          'id, code, serial_number, item_name, quantity, unit, borrower, received_by, returned_by, returned_at, issue_id, item_id, archived_at, archived_by'
        ),
        canEdit
          ? allRows(
              'issues',
              'id, code, serial_number, item_name, quantity, returned, unit, borrower, request_id, archived_at'
            )
          : [],
        canEdit ? allRows('requests', 'id, return_date') : []
      ]);
      if (mine !== turn) return;
      returns = newReturns.filter(i => !i.archived_at);
      archived = newReturns.filter(i => i.archived_at).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
      issues = newIssues.filter(i => !i.archived_at);
      requests = newRequests;
      loaded = true;
      showReturns();
      if (canEdit) {
        issuesChanged();
        showArchive();
      }
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      for (const list of canEdit ? ['returns', 'archive-returns'] : ['returns']) {
        if (loaded) say(list + '-message', UNREACHABLE, true);
        else $(list + '-empty').textContent = UNREACHABLE;
      }
    }
  }

  /* What the row and the slip both show. */
  const returnCells = record => [
    serial(record),
    cell('Item name', 'title', make('b', { textContent: record.item_name })),
    cell('Quantity', '', number(record.quantity)),
    cell('Unit', '', record.unit),
    cell('Name of borrower', '', record.borrower),
    cell('Name of receiver', '', record.received_by),
    cell('Name of returner', '', record.returned_by),
    when('Returned date', record.returned_at)
  ];
  const buttonsFor = (record, ...buttons) => actions({ name: record.item_name, code: record.code }, ...buttons);
  function returnRow(record) {
    const row = make('tr', {}, cell('ID', 'code', record.code), ...returnCells(record));
    if (canEdit)
      row.append(
        buttonsFor(
          record,
          ['Export slip', '', () => exportSlip(record.id)],
          ['Edit', '', () => openReturn(record)],
          ['Delete', 'del', () => openDelete(record)]
        )
      );
    row.dataset.id = record.id;
    return row;
  }

  function showReturns() {
    const words = $('returns-find').value.trim().toLowerCase();
    const found = returns.filter(i =>
      `${i.code} ${i.serial_number} ${i.item_name} ${i.borrower} ${i.received_by} ${i.returned_by}`
        .toLowerCase()
        .includes(words)
    );
    const anyOut = issues.some(i => i.returned < i.quantity);
    $('returns').replaceChildren(...found.slice(0, limit).map(returnRow));
    $('returns-more').hidden = found.length <= limit;
    tally('returns', found.length, returns.length, 'returned item');
    $('returns-table').hidden = !found.length;
    $('returns-empty').hidden = found.length > 0;
    $('returns-empty').textContent = returns.length
      ? 'No returned item matches your search.'
      : !canEdit
        ? 'Nothing has been returned yet.'
        : anyOut
          ? 'Nothing has been returned yet. Press Return an item when a borrower brings something back.'
          : 'Nothing is borrowed right now. Items issued in Issuance can be returned here.';
    if (canEdit) {
      $('return-open').disabled = !anyOut;
      $('returns-export').disabled = !returns.length;
      $('return-open').title = anyOut ? '' : 'Nothing is borrowed right now.';
    }
  }
  $('returns-find').addEventListener('input', () => {
    limit = SHOWN;
    showReturns();
  });
  $('returns-more').addEventListener('click', () => {
    limit += SHOWN;
    showReturns();
  });

  const archiveOpen = () => canEdit && location.hash === '#settings' && chosenTab().id === 'tab-archive';
  const refresh = () => {
    if (configured && (location.hash === '#return-items' || archiveOpen())) loadReturns();
  };
  window.addEventListener('hashchange', () => {
    say('returns-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });
  refresh();

  let exportSlip, issuesChanged, openReturn, openDelete, showArchive;
  if (canEdit) {
    const filled = (id, label, from = 'item') =>
      field(
        'return-' + id,
        label,
        '',
        `class="filled" readonly tabindex="-1" placeholder="Filled in from the ${from}"`
      );
    const box = sheet(
      'return-box',
      'Return an item',
      `
      <div class="with-hint">${field('return-issue', 'Borrowed item', '<p class="hint" id="return-issue-hint" aria-live="polite"></p>', 'class="pick" readonly required placeholder="Choose who borrowed it"')}</div>
      <div class="half">${filled('borrower', 'Name of borrower')}</div>
      <div class="half">${filled('name', 'Item name')}</div>
      <div class="third">${filled('serial', 'Serial number')}</div>
      <div class="third with-hint">${field('return-quantity', 'Quantity', '<p class="hint" id="return-hint" aria-live="polite"></p>', 'inputmode="numeric" maxlength="9" required')}</div>
      <div class="third">${filled('unit', 'Unit')}</div>
      <div class="half">${filled('receiver', 'Name of receiver', 'account')}</div>
      <div class="half">${field('return-returner', 'Name of returner', '', 'maxlength="120" required')}</div>`,
      'Return item'
    );
    /* The return slip, with lines to sign on. js/papers.js makes the paper, and it is downloaded as a PDF. */
    exportSlip = id =>
      pdfs.save('returns-message', async () => {
        if (!returns.some(i => i.id === id)) await loadReturns(); // It was stored a moment ago.
        const record = returns.find(i => i.id === id);
        const from = issues.find(i => i.id === record.issue_id);
        // Later returns of the same issued item don't count yet on this slip.
        const back = returns.filter(i => i.issue_id === record.issue_id && i.id <= record.id);
        return papers.returnSlip(record, from, from && from.quantity - back.reduce((sum, i) => sum + i.quantity, 0));
      });
    const { itemOf, many, on, ID } = papers;
    exportAll({
      page: 'returns',
      what: 'Returned items',
      one: 'record',
      about: 'the dates the items were returned',
      nothing: 'Nothing was returned in these dates.',
      key: 'returned_at',
      rows: () => returns,
      columns: [
        ['Date', on('returned_at'), 'date'],
        ID,
        ['Item', itemOf],
        ['Quantity', many('quantity'), 'n'],
        ['Borrower', i => i.borrower],
        ['Returned by', i => i.returned_by],
        ['Received by', i => i.received_by]
      ]
    });
    const stored = slip(box, 'Item returned', 'returns', id => exportSlip(id));
    // issue: which issued item it is returned from.
    let editing = null,
      issue = null;

    /* How many of an issued item can be returned. While editing, what the record already has counts too. */
    const out = one => one.quantity - one.returned + (editing?.issue_id === one.id ? editing.quantity : 0);
    // Items from before requests were linked have no due date.
    const dueOf = one => requests.find(i => i.id === one.request_id)?.return_date;
    /* What is still borrowed, the soonest due date first. Returned items are not in it. */
    const borrowed = () =>
      issues.filter(i => out(i) > 0).sort((a, b) => (dueOf(a) ?? '9').localeCompare(dueOf(b) ?? '9') || a.id - b.id);
    function chooseIssue(one) {
      issue = one ?? null;
      $('return-issue').value = issue ? `${issue.code}, ${issue.borrower}` : '';
      $('return-issue-hint').textContent = !issue ? '' : dueOf(issue) ? `Due ${day(dueOf(issue))}` : 'No due date';
      for (const [id, key] of [
        ['borrower', 'borrower'],
        ['name', 'item_name'],
        ['serial', 'serial_number'],
        ['unit', 'unit']
      ])
        $('return-' + id).value = issue?.[key] ?? '';
      if (issue) setError('return-issue', '');
      showLeft();
      const quantity = $('return-quantity');
      if (issue && typed('return-quantity')) setError('return-quantity', records.checks['return-quantity']());
      else if (!issue && quantity.hasAttribute('aria-invalid')) setError('return-quantity', '');
    }
    function showLeft() {
      const hint = $('return-hint'),
        left = issue ? out(issue) : 0,
        after = left - amount('return-quantity');
      hint.textContent = !issue
        ? ''
        : !left
          ? 'None borrowed'
          : after >= 0 && after < left
            ? `${number(after)} of ${number(left)} left after this`
            : `${number(left)} borrowed`;
      hint.classList.toggle('none', Boolean(issue) && !left);
    }
    suggest('return-issue', borrowed, {
      only: true,
      rows: 3,
      label: 'Borrowed items',
      text: one => `${one.code}, ${one.borrower}`,
      draw: one => [
        make(
          'span',
          { className: 'what' },
          make('b', { textContent: one.borrower }),
          make('span', { textContent: `${one.code}, ${number(out(one))} ${one.unit} of ${one.item_name}` })
        ),
        make('span', { className: 'many', textContent: dueOf(one) ? `due ${day(dueOf(one))}` : 'no due date' })
      ],
      picked: chooseIssue
    });
    $('return-issue').setAttribute('aria-describedby', 'return-issue-hint return-issue-e');
    $('return-quantity').setAttribute('aria-describedby', 'return-hint return-quantity-e');
    $('return-quantity').addEventListener('input', showLeft);
    neaten('return-returner', nameCase);
    watch({
      'return-issue': () =>
        issue ? '' : borrowed().length ? 'Choose the borrowed item.' : 'Nothing is borrowed right now.',
      'return-quantity': () =>
        issue && !out(issue)
          ? 'All of it was returned already.'
          : amountProblem('return-quantity') ||
            (issue && amount('return-quantity') > out(issue) ? `Only ${number(out(issue))} borrowed.` : ''),
      'return-returner': () => (typed('return-returner') ? '' : 'Enter who brought it back.')
    });
    watchQuantity('return-quantity');
    // The database adds the name again from the account, so this one is only shown.
    const me = () =>
      currentProfile()
        .then(person => (person ? `${person.first_name} ${person.surname}` : ''))
        .catch(() => '');

    issuesChanged = () => {
      if (!box.open || box.classList.contains('done')) return;
      // Someone else may have stored a return of it meanwhile.
      if (issue) issue = issues.find(i => i.id === issue.id) ?? { ...issue, returned: issue.quantity };
      showLeft();
    };

    openReturn = async record => {
      editing = record ?? null;
      stored.hide();
      $('return-box-title').textContent = record ? 'Edit returned item' : 'Return an item';
      box.querySelector('form .go').textContent = record ? 'Save changes' : 'Return item';
      $('return-box-help').textContent = record
        ? `${record.code}, received by ${record.received_by}. The current stock changes with it.`
        : 'Choose what came back. The borrower and the item are filled in.';
      for (const id of ['quantity', 'returner']) $('return-' + id).value = '';
      if (record) {
        $('return-quantity').value = record.quantity;
        $('return-returner').value = record.returned_by;
      }
      chooseIssue(record && issues.find(i => i.id === record.issue_id));
      say('returns-message', '');
      open(box);
      loadReturns(); // Someone else may have issued or returned something since the page opened.
      $('return-receiver').value = record ? record.received_by : '';
      if (!record) $('return-receiver').value = await me();
    };
    $('return-open').addEventListener('click', () => openReturn());

    works(box, async () => {
      const values = {
        p_issue_id: issue.id,
        p_quantity: amount('return-quantity'),
        p_returner: typed('return-returner')
      };
      const result = editing
        ? await ask('edit_return', { p_id: editing.id, ...values })
        : await ask('store_return', { p_request: request(), ...values });
      if (result.status === 'too_many') {
        await loadReturns();
        return refuse(
          'return-quantity',
          result.borrowed ? `Only ${number(result.borrowed)} borrowed.` : 'All of it was returned already.'
        );
      }
      if (result.status === 'used_again') {
        return result.same_item
          ? refuse('return-quantity', `${number(result.least)} already used again, so use at least that.`)
          : refuse('return-issue', 'Already used again, so the item must stay.');
      }
      if (editing) return done(box, loadReturns, 'returns', result.id, `Changes to ${result.code} are saved.`);
      stored.show(
        result,
        `Supplies are updated: ${number(result.stock)} ${result.unit} in stock.${result.thanks ? ` Everything is back, so we are emailing ${result.thanks} a thank-you.` : ''}`,
        returnCells(result)
      );
      $('returns-find').value = ''; // So the new record is in view.
      limit = SHOWN;
      await loadReturns();
    });

    /* Delete. The record moves to the archive, nothing is erased. */
    const deleteBox = sheet('return-delete-box', 'Delete this returned item?', '', 'Delete record');
    deleteBox.classList.add('small');
    deleteBox.querySelector('.fields').remove();
    let deleting = null;
    const amountOf = record => `${number(record.quantity)} ${record.unit}`;
    openDelete = record => {
      deleting = record;
      $('return-delete-box-help').replaceChildren(
        make('b', { textContent: record.item_name }),
        ` (${record.code}) moves to the Archive in Settings. ${amountOf(record)} leave the current stock and count as borrowed by ${record.borrower} again. ${canRestore ? 'You' : 'Only the Super admin'} can restore it.`
      );
      say('returns-message', '');
      open(deleteBox);
    };
    works(deleteBox, async () => {
      const { status, stock } = await ask('archive_return', { p_id: deleting.id });
      if (status === 'not_enough')
        return note(deleteBox, `These were used again: only ${number(stock)} of ${amountOf(deleting)} are in stock.`);
      await done(
        deleteBox,
        loadReturns,
        'returns',
        deleting.id,
        `${deleting.code} is in the archive now. ${deleting.item_name}: ${number(stock)} ${deleting.unit} in stock.`
      );
    });

    /* Its part of the Archive */
    showArchive = () => {
      const words = $('archive-returns-find').value.trim().toLowerCase();
      const found = archived.filter(i =>
        `${i.code} ${i.serial_number} ${i.item_name} ${i.borrower} ${i.returned_by} ${i.archived_by}`
          .toLowerCase()
          .includes(words)
      );
      $('archive-returns').replaceChildren(
        ...found.map(record => {
          const row = make(
            'tr',
            {},
            cell('ID', 'code', record.code),
            serial(record),
            cell('Item name', 'title', make('b', { textContent: record.item_name })),
            cell('Quantity', '', amountOf(record)),
            cell('Name of borrower', '', record.borrower),
            when('Returned date', record.returned_at),
            cell('Deleted by', '', record.archived_by),
            when('Date deleted', record.archived_at)
          );
          if (canRestore)
            row.append(
              buttonsFor(record, [
                'Restore',
                '',
                event =>
                  restore(event.target, loadReturns, 'archive-returns', async () => {
                    const { status, stock, borrowed, code } = await ask('restore_return', { p_id: record.id });
                    return status === 'issue_archived'
                      ? [
                          `${record.code} belongs to ${code}, which is in the archive too. Restore ${code} first, under Issuance.`,
                          true
                        ]
                      : status === 'too_many'
                        ? [
                            `${record.code} has ${amountOf(record)}, but only ${number(borrowed)} are still borrowed.`,
                            true
                          ]
                        : [
                            `${record.code} is back in Returned. ${record.item_name}: ${number(stock)} ${record.unit} in stock.`
                          ];
                  })
              ])
            );
          row.dataset.id = record.id;
          return row;
        })
      );
      $('archive-returns-table').hidden = !found.length;
      $('archive-returns-empty').hidden = found.length > 0;
      $('archive-returns-empty').textContent = archived.length
        ? 'No archived record matches your search.'
        : 'No deleted records.';
    };
    $('archive-returns-find').addEventListener('input', showArchive);
    $('settings-tabs').addEventListener('tabopen', () => {
      say('archive-returns-message', '');
      refresh();
    });
  }
}
