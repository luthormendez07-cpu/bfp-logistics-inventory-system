/* The papers: the slips, the lists of Export all, and the parts of the monthly report (js/reports.js).
   js/pdf.js downloads them as a PDF. Their look is in assets/papers.css.
   Names and other words that people typed are always put in as text, never as HTML. */
const papers = (() => {
  const { number, day, dateOf, hourOf } = records;
  const el = (tag, className, ...inside) => make(tag, { className }, ...inside);
  const text = (tag, className, textContent) => make(tag, { className, textContent });
  const longDay = date =>
    new Date(date).toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  const longDue = due => longDay(due + 'T00:00:00+08:00');

  /* The top of every paper: the seal, the badge and the station. */
  const head = () =>
    el(
      'div',
      'paper-head',
      make('img', { src: 'assets/img/seal.svg', alt: '' }),
      make('img', { src: 'assets/img/badge.svg', alt: '' }),
      el('p', '', text('b', '', 'Bureau of Fire Protection'), 'Tanay Fire Station, Tanay, Rizal')
    );
  /* A line to sign on, with the name under it. Without a name, that is written by hand. */
  const sign = (title, name, about = 'Signature over printed name') =>
    el('div', 'sign', text('p', '', title), text('b', '', name), text('small', '', about));

  /* A slip is one page with two copies: the station keeps one, and the other is for whoever
     borrows or requests the item. copies has the two names. It gives the paper and its name. */
  function slip(name, code, copies, details, words, ...signs) {
    // Long names and purposes get smaller letters, so there is always room to sign.
    const letters = details.reduce((sum, [, value]) => sum + value.length, 0);
    const copy = whose =>
      el(
        'section',
        letters > 260 ? 'copy tight' : 'copy',
        head(),
        el('div', 'paper-title', el('h1', '', name), el('p', '', text('b', '', code), whose)),
        el(
          'dl',
          '',
          ...details.map(([label, value, wide]) =>
            el(
              'div',
              value.length > 60 ? 'whole' : wide || value.length > 26 ? 'wide' : '',
              text('dt', '', label),
              text('dd', '', value)
            )
          )
        ),
        words(),
        el('div', 'signs', ...signs.map(one => sign(...one)))
      );
    return [el('div', 'paper slip-paper', ...copies.map(copy)), `${name.replace('’', "'")} ${code}`];
  }
  const WITH_BORROWER = ['Station copy', 'Borrower’s copy'];
  const amount = (n, unit) => `${number(n)} ${unit}`;

  /* request: what it was issued for. Items from before requests were linked have none. */
  function issueSlip(issue, request) {
    const due = request?.return_date;
    return slip(
      'Borrower’s slip',
      issue.code,
      WITH_BORROWER,
      [
        ['Item name', issue.item_name, true],
        ['Quantity', amount(issue.quantity, issue.unit)],
        ['Serial number', issue.serial_number],
        ['Name of borrower', issue.borrower],
        ['Contact number', request?.contact_number || 'Not given'],
        ['Issued date', longDay(issue.issued_at)],
        ['Return date', due ? longDue(due) : 'Not set'],
        ['Request', request?.code ?? 'None'],
        ['Purpose', request?.purpose || 'Not given', true]
      ],
      () =>
        text(
          'p',
          'words-of',
          `I received this item and will return it${due ? ` by ${longDue(due)}` : ''} in the same condition.`
        ),
      ['Received by the borrower', issue.borrower],
      ['Issued by', issue.issued_by]
    );
  }
  /* left: how many of the issued item were still borrowed after this return. */
  function returnSlip(record, issue, left) {
    return slip(
      'Return slip',
      record.code,
      WITH_BORROWER,
      [
        ['Item name', record.item_name, true],
        ['Quantity returned', amount(record.quantity, record.unit)],
        ['Serial number', record.serial_number],
        ['Name of borrower', record.borrower],
        ['Issued as', issue ? `${issue.code}, ${amount(issue.quantity, issue.unit)}` : 'Not known'],
        ['Returned date', longDay(record.returned_at)],
        ['Still borrowed after this', issue ? (left ? amount(left, record.unit) : 'None') : 'Not known']
      ],
      () =>
        el(
          'div',
          'words-of condition',
          text('p', '', 'Condition when returned'),
          el('p', '', el('i', 'tick-box'), 'Complete and working'),
          el('p', '', el('i', 'tick-box'), 'Damaged or incomplete:', el('i', 'write-on'))
        ),
      ['Returned by', record.returned_by],
      ['Received by', record.received_by]
    );
  }

  /* These have no borrower to sign, so the copies are only numbered. */
  const NUMBERED = ['First copy', 'Second copy'];
  function itemSlip(item) {
    return slip(
      'Item slip',
      item.code,
      NUMBERED,
      [
        ['Item name', item.name, true],
        ['Quantity', amount(item.quantity, item.unit)],
        ['Serial number', item.serial_number],
        ['Category', item.category],
        ['Current stock', item.stock ? amount(item.stock, item.unit) : 'None'],
        ['Supplies date', longDay(item.stored_at)]
      ],
      () =>
        el(
          'div',
          'words-of condition',
          text('p', '', 'Condition when checked'),
          el('p', '', el('i', 'tick-box'), 'Complete and working'),
          el('p', '', el('i', 'tick-box'), 'Damaged or incomplete:', el('i', 'write-on'))
        ),
      ['Stored by', item.personnel],
      ['Checked by', '']
    );
  }
  function damageSlip(damage) {
    return slip(
      'Damaged item slip',
      damage.code,
      NUMBERED,
      [
        ['Item name', damage.item_name, true],
        ['Quantity damaged', amount(damage.quantity, damage.unit)],
        ['Serial number', damage.serial_number],
        ['Category', damage.category],
        ['Checked date', longDay(damage.checked_at)],
        ['What is wrong with it', damage.remarks, true]
      ],
      () =>
        el(
          'div',
          'words-of condition',
          text('p', '', 'What will be done with it'),
          el('p', '', el('i', 'tick-box'), 'Repair'),
          el('p', '', el('i', 'tick-box'), 'Dispose'),
          el('p', '', el('i', 'tick-box'), 'Other:', el('i', 'write-on'))
        ),
      ['Checked by', damage.checked_by],
      ['Noted by', '']
    );
  }
  /* status: in words, such as Waiting. It has contact details, so only the Requested page of the Admins uses it. */
  function requestSlip(record, status) {
    const due = longDue(record.return_date),
      declined = record.status === 'declined';
    return slip(
      'Request slip',
      record.code,
      ['Station copy', 'Requestor’s copy'],
      [
        ['Item name', record.item_name, true],
        ['Quantity', amount(record.quantity, record.unit)],
        ['Name of requestor', record.requestor],
        ['Contact number', record.contact_number || 'Not given'],
        ['Email address', record.email || 'Not given'],
        ['Requested date', longDay(record.requested_at)],
        ['Return date', due],
        ['Status', status],
        ['Purpose', record.purpose || 'Not given', true]
      ],
      () =>
        text(
          'p',
          'words-of',
          declined
            ? 'This request was declined.'
            : `I request this item and will return it by ${due} in the same condition.`
        ),
      ['Requested by', record.requestor],
      // While it waits, whoever approves it on paper writes their name.
      [declined ? 'Declined by' : 'Approved by', record.decided_by ?? '']
    );
  }

  /* columns: [name, what is in it, class]. */
  function table(columns, rows) {
    return make(
      'table',
      {},
      make(
        'thead',
        {},
        make(
          'tr',
          {},
          ...columns.map(([name, , className = '']) => make('th', { scope: 'col', className, textContent: name }))
        )
      ),
      make(
        'tbody',
        {},
        ...rows.map(i =>
          make('tr', {}, ...columns.map(([, value, className = '']) => el('td', className, ...[value(i)].flat())))
        )
      )
    );
  }
  const section = (title, columns, rows, empty) =>
    el(
      'section',
      rows.length ? '' : 'nothing',
      text('h2', '', title),
      rows.length ? table(columns, rows) : text('p', '', empty)
    );
  const itemOf = i => [text('b', '', i.item_name ?? i.name), text('small', '', i.serial_number)];
  const many = key => i => `${number(i[key])} ${i.unit}`;
  const on = key => i => dateOf(new Date(i[key]));
  const ID = ['ID', i => i.code, 'id'];

  const made = (now = new Date()) =>
    text('p', 'made', `Made with the BFP Logistics Inventory System on ${dateOf(now)}, ${hourOf(now)}.`);

  /* All records between two dates, for Export all (js/export-all.js). me: who exports it. */
  function listPaper({ what, one, rows, columns, from, to, me }) {
    const days = from === to ? longDue(from) : `${longDue(from)} to ${longDue(to)}`;
    return [
      el(
        'div',
        'paper report',
        head(),
        el(
          'div',
          'paper-title',
          text('h1', '', what),
          el('p', '', text('b', '', `${number(rows.length)} ${one}${rows.length === 1 ? '' : 's'}`), days)
        ),
        el('section', '', table(columns, rows)),
        el('div', 'signs', sign('Prepared by', me ? fullName(me) : '', me?.position), sign('Noted by', '')),
        made()
      ),
      `${what} ${days}`
    ];
  }

  return {
    el,
    text,
    head,
    sign,
    day,
    table,
    section,
    itemOf,
    many,
    on,
    ID,
    made,
    itemSlip,
    issueSlip,
    returnSlip,
    damageSlip,
    requestSlip,
    listPaper
  };
})();
