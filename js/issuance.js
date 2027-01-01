/* The Issuance page on all three dashboards, and its part of the Archive in Settings. The Super
   admin and Admins issue items, and edit and delete the records. Only the Super admin restores
   them, and Users only see the list. The database checks this again and keeps the current stock
   right, in supabase/issuance.sql, issuance-edit.sql, returns.sql, issue-for-requests.sql and in-person-requests.sql, so hiding the buttons is only for convenience. */
{
  const {
    number,
    typed,
    allRows,
    tally,
    cell,
    when,
    day,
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
    itemFields,
    findItem,
    inStockFirst,
    neaten,
    nameCase,
    sentenceCase,
    today,
    daysUntil,
    emailProblem,
    contactProblem,
    contactField,
    dateProblem,
    dateLimits,
    extender,
    request
  } = records;
  const canEdit = document.body.dataset.access !== 'user',
    canRestore = document.body.dataset.access === 'superadmin',
    SHOWN = 100; // Rows drawn at a time.
  let issues = [],
    archived = [],
    items = [],
    deletedItems = [],
    requests = [],
    loaded = false,
    limit = SHOWN,
    turn = 0;

  /* The list */
  async function loadIssues() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [newIssues, newItems, newRequests] = await Promise.all([
        allRows(
          'issues',
          'id, code, serial_number, item_name, quantity, unit, borrower, borrowed_at, issued_by, issued_at, item_id, request_id, returned, archived_at, archived_by'
        ),
        canEdit ? allRows('items', 'id, serial_number, name, unit, quantity, stock, archived_at') : [],
        canEdit
          ? allRows(
              'requests',
              'id, code, requestor, item_name, quantity, unit, purpose, return_date, contact_number, email, in_person, status, archived_at'
            )
          : []
      ]);
      if (mine !== turn) return;
      issues = newIssues.filter(i => !i.archived_at);
      archived = newIssues.filter(i => i.archived_at).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
      deletedItems = newItems.filter(i => i.archived_at);
      items = inStockFirst(newItems);
      requests = newRequests;
      loaded = true;
      showIssues();
      if (canEdit) {
        itemsChanged();
        showArchive();
      }
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      for (const list of canEdit ? ['issues', 'archive-issues'] : ['issues']) {
        if (loaded) say(list + '-message', UNREACHABLE, true);
        else $(list + '-empty').textContent = UNREACHABLE;
      }
    }
  }

  /* The request it was issued for. In person the database makes one with the issued item, so only items
     from before that have none. Users can't read requests, so they don't see it. */
  const requestOf = issue => requests.find(i => i.id === issue.request_id);
  const isBack = issue => issue.returned >= issue.quantity;
  const isLate = issue => !isBack(issue) && requestOf(issue)?.return_date < today();
  function dueCell(issue) {
    const due = requestOf(issue)?.return_date;
    return cell('Due date', isLate(issue) ? 'due late' : 'due', due ? day(due) : 'None');
  }
  // The Dashboard opens this list with one of these in the search box.
  function dueWords(issue) {
    const due = requestOf(issue)?.return_date;
    if (!due || isBack(issue)) return '';
    const days = daysUntil(due);
    return `${days < 0 ? ' overdue' : days === 0 ? ' due today' : ''}${days <= DUE_SOON ? ' due soon' : ''}`;
  }
  /* Issued until everything is back. The late ones are marked for who can see the due date. */
  const statusOf = issue => (isBack(issue) ? 'Returned' : issue.returned ? 'Partly returned' : 'Issued');
  function statusCell(issue) {
    const notes = [];
    if (issue.returned && !isBack(issue))
      notes.push(make('small', { textContent: `${number(issue.returned)} of ${number(issue.quantity)} back` }));
    if (isLate(issue)) notes.push(make('small', { className: 'late', textContent: 'Overdue' }));
    return cell(
      'Status',
      `state ${isBack(issue) ? 'returned' : 'issued'}`,
      make('b', { textContent: statusOf(issue) }),
      ...notes
    );
  }

  /* What the row and the slip both show. */
  const issueCells = issue => [
    serial(issue),
    cell('Item name', 'title', make('b', { textContent: issue.item_name })),
    cell('Quantity', '', number(issue.quantity)),
    cell('Unit', '', issue.unit),
    cell('Name of borrower', '', issue.borrower),
    ...(canEdit ? [dueCell(issue)] : []),
    when('Borrowed date', issue.borrowed_at),
    cell('Issuance personnel', '', issue.issued_by),
    when('Issued date', issue.issued_at)
  ];
  const buttonsFor = (issue, ...buttons) => actions({ name: issue.item_name, code: issue.code }, ...buttons);
  function issueRow(issue) {
    const row = make('tr', {}, cell('ID', 'code', issue.code), ...issueCells(issue), statusCell(issue));
    // More time can be given until everything is returned.
    if (canEdit && requestOf(issue) && !requestOf(issue).archived_at && !isBack(issue)) {
      row.querySelector('.due').append(...buttonsFor(issue, ['Extend', '', () => openExtend(issue)]).childNodes);
    }
    if (canEdit)
      row.append(
        buttonsFor(
          issue,
          ['Export slip', '', () => exportSlip(issue.id)],
          ['Edit', '', () => openIssue(issue)],
          ['Delete', 'del', () => openDelete(issue)]
        )
      );
    row.dataset.id = issue.id;
    return row;
  }

  function showIssues() {
    const words = $('issues-find').value.trim().toLowerCase();
    const found = issues.filter(i =>
      `${i.code} ${i.serial_number} ${i.item_name} ${i.borrower} ${i.issued_by} ${requestOf(i)?.code ?? ''} ${statusOf(i)}${dueWords(i)}`
        .toLowerCase()
        .includes(words)
    );
    $('issues').replaceChildren(...found.slice(0, limit).map(issueRow));
    $('issues-more').hidden = found.length <= limit;
    tally('issues', found.length, issues.length, 'issued item');
    $('issues-table').hidden = !found.length;
    $('issues-empty').hidden = found.length > 0;
    $('issues-empty').textContent = issues.length
      ? 'No issued item matches your search.'
      : !canEdit
        ? 'Nothing has been issued yet.'
        : items.length
          ? 'Nothing has been issued yet. Press Issue an item to start.'
          : 'Nothing has been issued yet. Store an item in Supplies first.';
    if (canEdit) {
      $('issue-open').disabled = !items.length;
      $('issues-export').disabled = !issues.length;
    }
  }
  $('issues-find').addEventListener('input', () => {
    limit = SHOWN;
    showIssues();
  });
  $('issues-more').addEventListener('click', () => {
    limit += SHOWN;
    showIssues();
  });

  const archiveOpen = () => canEdit && location.hash === '#settings' && chosenTab().id === 'tab-archive';
  const refresh = () => {
    if (configured && (location.hash === '#issuance' || archiveOpen())) loadIssues();
  };
  window.addEventListener('hashchange', () => {
    say('issues-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });
  refresh();

  let exportSlip, itemsChanged, openIssue, openExtend, openDelete, showArchive;
  if (canEdit) {
    const FILLED = [['unit', 'Unit', true]];
    const box = sheet(
      'issue-box',
      'Issue an item',
      `
      <fieldset class="ways">
        <legend>How was it asked for?</legend>
        <label><input type="radio" name="issue-way" value="person" id="issue-person">In person</label>
        <label><input type="radio" name="issue-way" value="online" id="issue-online">Online</label>
      </fieldset>
      <div class="with-hint" data-way="online">${field('issue-request', 'Approved request', '<p class="hint" id="issue-request-hint" aria-live="polite"></p>', 'class="pick" readonly required')}</div>
      <div class="half" id="issue-who">${field('issue-borrower', 'Name of borrower', '', 'maxlength="120" required')}</div>
      <div class="half" data-way="person">${field('issue-email', 'Email address', '', 'inputmode="email" maxlength="190" required spellcheck="false"')}</div>
      <div class="third" data-way="person">${field('issue-contact', 'Contact number', '', 'inputmode="numeric" required placeholder="09xx-xxx-xxxx"')}</div>
      <div class="third" data-way="person">${field('issue-purpose', 'Purpose', '', 'maxlength="200" required')}</div>
      <div class="third" data-way="person">${field('issue-date', 'Return date', '', 'required')}</div>
      ${itemFields('issue', FILLED)}`,
      'Issue item'
    );
    /* The borrower's slip, with lines to sign on. js/papers.js makes the paper, and it is downloaded as a PDF. */
    exportSlip = id =>
      pdfs.save('issues-message', async () => {
        if (!issues.some(i => i.id === id)) await loadIssues(); // It was stored a moment ago.
        const issue = issues.find(i => i.id === id);
        return papers.issueSlip(issue, requestOf(issue));
      });
    const { itemOf, many, on, ID } = papers;
    exportAll({
      page: 'issues',
      what: 'Issued items',
      one: 'record',
      about: 'the dates the items were issued',
      nothing: 'Nothing was issued in these dates.',
      key: 'issued_at',
      rows: () => issues,
      columns: [
        ['Date', on('issued_at'), 'date'],
        ID,
        ['Item', itemOf],
        ['Quantity', many('quantity'), 'n'],
        ['Borrower', i => i.borrower],
        ['Due date', i => (requestOf(i)?.return_date ? day(requestOf(i).return_date) : 'None'), 'date'],
        ['Issued by', i => i.issued_by],
        ['Status', i => [statusOf(i), ...(isLate(i) ? [papers.text('small', 'late', 'Overdue')] : [])]]
      ]
    });
    const issued = slip(box, 'Item issued', 'issues', id => exportSlip(id));
    $('issue-date').type = 'date';
    // online: which of the two ways. asked: the request it is issued for. name: the borrower typed in person.
    // mine: the in-person request of the item being edited.
    let editing = null,
      online = false,
      asked = null,
      mine = null,
      name = '';
    const finder = findItem('issue', FILLED, {
      items: () => items,
      editing: () => editing,
      noneLeft: 'None left to issue.',
      least: () => editing?.returned ?? 0
    });
    neaten('issue-borrower', nameCase);
    neaten('issue-purpose', sentenceCase);
    contactField('issue-contact');
    const DETAILS = ['email', 'contact', 'purpose', 'date'];
    watch({
      'issue-request': () =>
        !online || asked
          ? ''
          : openRequests().length
            ? 'Choose the approved request.'
            : 'Approve a request in Requested first.',
      'issue-borrower': () => (online || typed('issue-borrower') ? '' : 'Enter who borrows it.'),
      'issue-email': () => (online || noDetails() ? '' : emailProblem('issue-email')),
      'issue-date': () => (online || noDetails() ? '' : dateProblem('issue-date', mine?.return_date)),
      'issue-contact': () => (online || noDetails() ? '' : contactProblem('issue-contact')),
      'issue-purpose': () => (online || noDetails() || typed('issue-purpose') ? '' : 'Enter what it is for.')
    });

    // Items issued before emails and return dates were asked for can stay without them.
    const noDetails = () => Boolean(editing) && !editing.request_id && DETAILS.every(id => !typed('issue-' + id));

    /* Approved requests that are not issued yet, the soonest return date first. While editing, its own too. */
    const openRequests = () =>
      requests
        .filter(
          i =>
            !i.in_person &&
            (i.id === asked?.id ||
              i.id === editing?.request_id ||
              (i.status === 'approved' && !i.archived_at && !issues.some(issue => issue.request_id === i.id)))
        )
        .sort((a, b) => a.return_date.localeCompare(b.return_date) || a.id - b.id);
    /* Online the borrower is the requestor, so that name can't be typed. */
    function chooseRequest(one) {
      asked = one ?? null;
      $('issue-request').value = asked ? `${asked.code}, ${asked.requestor}` : '';
      $('issue-request-hint').textContent = asked
        ? `${number(asked.quantity)} ${asked.unit} of ${asked.item_name}, due ${day(asked.return_date)}`
        : '';
      if (online) $('issue-borrower').value = asked?.requestor ?? '';
      requestHelp();
    }
    /* In person or online. What was typed or chosen for one stays while looking at the other. */
    function goOnline(yes) {
      const borrower = $('issue-borrower');
      if (!online) name = borrower.value;
      online = yes;
      $(yes ? 'issue-online' : 'issue-person').checked = true;
      for (const one of box.querySelectorAll('[data-way]')) one.hidden = (one.dataset.way === 'online') !== yes;
      borrower.value = yes ? (asked?.requestor ?? '') : name;
      $('issue-who').classList.toggle('half', !yes); // Online it has the whole line.
      borrower.readOnly = yes;
      borrower.tabIndex = yes ? -1 : 0;
      borrower.placeholder = yes ? 'Filled in from the request' : '';
      borrower.classList.toggle('filled', yes);
      for (const id of ['request', 'borrower', ...DETAILS]) setError('issue-' + id, '');
      if (!editing)
        $('issue-box-help').textContent = yes
          ? 'For a request that was approved in Requested.'
          : 'For someone who borrows at the station, without a request.';
      requestHelp();
    }
    for (const way of ['person', 'online'])
      $('issue-' + way).addEventListener('change', () => goOnline(way === 'online'));
    function requestHelp() {
      $('issue-request').placeholder = openRequests().length
        ? 'Choose who asked for it'
        : 'No approved request is waiting';
    }
    suggest('issue-request', openRequests, {
      only: true,
      rows: 3,
      label: 'Approved requests',
      text: one => `${one.code}, ${one.requestor}`,
      draw: one => [
        make(
          'span',
          { className: 'what' },
          make('b', { textContent: one.requestor }),
          make('span', { textContent: `${one.code}, ${number(one.quantity)} ${one.unit} of ${one.item_name}` })
        ),
        make('span', { className: 'many', textContent: `due ${day(one.return_date)}` })
      ],
      picked: chooseRequest
    });
    $('issue-request').setAttribute('aria-describedby', 'issue-request-hint issue-request-e');

    itemsChanged = () => {
      if (box.open && !box.classList.contains('done')) {
        finder.renew([...items, ...deletedItems]);
        requestHelp();
      }
    };

    openIssue = issue => {
      editing = issue ?? null;
      issued.hide();
      $('issue-box-title').textContent = issue ? 'Edit issued item' : 'Issue an item';
      box.querySelector('form .go').textContent = issue ? 'Save changes' : 'Issue item';
      if (issue)
        $('issue-box-help').textContent =
          `${issue.code}, issued by ${issue.issued_by}. The current stock changes with it.`;
      for (const id of ['serial', 'name', 'quantity', 'unit', 'borrower', ...DETAILS]) $('issue-' + id).value = '';
      finder.choose(null);
      online = false;
      const had = issue && requestOf(issue);
      mine = had?.in_person ? had : null;
      chooseRequest(mine ? null : had);
      goOnline(Boolean(asked));
      if (mine)
        for (const [id, key] of [
          ['email', 'email'],
          ['contact', 'contact_number'],
          ['purpose', 'purpose'],
          ['date', 'return_date']
        ])
          $('issue-' + id).value = mine[key];
      dateLimits('issue-date', mine?.return_date);
      if (issue) {
        $('issue-quantity').value = issue.quantity;
        if (!online) $('issue-borrower').value = issue.borrower;
        // Its item may be in the archive by now, and still be the right one.
        finder.choose([...items, ...deletedItems].find(i => i.id === issue.item_id) ?? null);
      }
      say('issues-message', '');
      open(box);
      loadIssues(); // Someone else may have issued or stored something since the page opened.
    };
    $('issue-open').addEventListener('click', () => openIssue());

    works(box, async () => {
      const values = {
        p_quantity: amount('issue-quantity'),
        p_borrower: typed('issue-borrower'),
        p_request_id: online ? asked.id : null,
        p_email: online ? null : typed('issue-email') || null,
        p_return_date: online ? null : $('issue-date').value || null,
        p_contact: online ? null : typed('issue-contact') || null,
        p_purpose: online ? null : typed('issue-purpose') || null
      };
      const result = editing
        ? await ask('edit_issue', { p_id: editing.id, p_item_id: finder.chosen().id, ...values })
        : await ask('issue_item', { p_request: request(), p_id: finder.chosen().id, ...values });
      if (result.status === 'not_enough') return finder.notEnough(result.stock);
      if (result.status === 'request_gone' || result.status === 'request_used') {
        chooseRequest(null);
        await loadIssues();
        return refuse(
          'issue-request',
          result.status === 'request_used'
            ? 'Someone already issued that request. Choose another.'
            : 'That request was deleted. Choose another.'
        );
      }
      if (result.status === 'below_returned')
        return refuse('issue-quantity', `${number(result.returned)} already returned, so use at least that.`);
      if (result.status === 'has_returns') return refuse('issue-serial', 'Some were returned, so the item must stay.');
      if (result.status === 'bad_date') return refuse('issue-date', 'Choose today or a later day.');
      if (editing) return done(box, loadIssues, 'issues', result.id, `Changes to ${result.code} are saved.`);
      if (!online)
        requests.push({
          id: result.request_id,
          code: result.request_code,
          in_person: true,
          return_date: values.p_return_date
        }); // For the slip, until the list is loaded.
      const due = requestOf(result).return_date;
      issued.show(
        result,
        `Supplies are updated: ${result.stock ? number(result.stock) : 'no'} ${result.unit} left. ${online ? '' : `${result.request_code} is stored in Requested. `}From ${day(due)}, ${result.borrower} gets a reminder email every morning until it is returned.`,
        issueCells(result)
      );
      $('issues-find').value = ''; // So the new record is in view.
      limit = SHOWN;
      await loadIssues();
    });

    /* The return date belongs to the request. */
    const extend = extender('issue', 'issues', loadIssues);
    openExtend = issue => {
      const { return_date, contact_number, email } = requestOf(issue);
      extend({ ...issue, return_date, contact: contact_number || email });
    };

    /* Delete. The record moves to the archive, nothing is erased. */
    const deleteBox = sheet('issue-delete-box', 'Delete this issued item?', '', 'Delete record');
    deleteBox.classList.add('small');
    deleteBox.querySelector('.fields').remove();
    let deleting = null;
    const amountOf = issue => `${number(issue.quantity)} ${issue.unit}`;
    openDelete = issue => {
      deleting = issue;
      $('issue-delete-box-help').replaceChildren(
        make('b', { textContent: issue.item_name }),
        ` (${issue.code}) moves to the Archive in Settings, and ${amountOf(issue)} go back to the current stock. ${requestOf(issue)?.in_person ? `So does ${requestOf(issue).code} in Requested. ` : issue.request_id ? 'Its request can be chosen again. ' : ''}${canRestore ? 'You' : 'Only the Super admin'} can restore it.`
      );
      say('issues-message', '');
      open(deleteBox);
    };
    works(deleteBox, async () => {
      const { status, stock, returns } = await ask('archive_issue', { p_id: deleting.id });
      if (status === 'has_returns')
        return note(deleteBox, `Some of it was returned already. Delete ${returns} in Returned first.`);
      await done(
        deleteBox,
        loadIssues,
        'issues',
        deleting.id,
        `${deleting.code} is in the archive now. ${deleting.item_name}: ${number(stock)} ${deleting.unit} in stock.`
      );
    });

    /* Its part of the Archive */
    showArchive = () => {
      const words = $('archive-issues-find').value.trim().toLowerCase();
      const found = archived.filter(i =>
        `${i.code} ${i.serial_number} ${i.item_name} ${i.borrower} ${i.archived_by}`.toLowerCase().includes(words)
      );
      $('archive-issues').replaceChildren(
        ...found.map(issue => {
          const row = make(
            'tr',
            {},
            cell('ID', 'code', issue.code),
            serial(issue),
            cell('Item name', 'title', make('b', { textContent: issue.item_name })),
            cell('Quantity', '', amountOf(issue)),
            cell('Name of borrower', '', issue.borrower),
            when('Issued date', issue.issued_at),
            cell('Deleted by', '', issue.archived_by),
            when('Date deleted', issue.archived_at)
          );
          if (canRestore)
            row.append(
              buttonsFor(issue, [
                'Restore',
                '',
                event =>
                  restore(event.target, loadIssues, 'archive-issues', async () => {
                    const { status, stock, code } = await ask('restore_issue', { p_id: issue.id });
                    return status === 'not_enough'
                      ? [`${issue.code} needs ${amountOf(issue)}, but only ${number(stock)} are in stock.`, true]
                      : status === 'request_used'
                        ? [`Its request was issued again as ${code}. Delete ${code} first.`, true]
                        : [
                            `${issue.code} is back in Issuance. ${issue.item_name}: ${number(stock)} ${issue.unit} in stock.`
                          ];
                  })
              ])
            );
          row.dataset.id = issue.id;
          return row;
        })
      );
      $('archive-issues-table').hidden = !found.length;
      $('archive-issues-empty').hidden = found.length > 0;
      $('archive-issues-empty').textContent = archived.length
        ? 'No archived record matches your search.'
        : 'No deleted records.';
    };
    $('archive-issues-find').addEventListener('input', showArchive);
    $('settings-tabs').addEventListener('tabopen', () => {
      say('archive-issues-message', '');
      refresh();
    });
  }
}
