/* The Reports page of the Super admin and Admins: what happened in one month, to export as a PDF.
   It only reads. Users don't have this page, and the database doesn't give them the due dates and
   requests either (the policies in supabase/). Deleted records are left out, as they are everywhere. */
{
  const { number, allRows, today } = records;
  const { el, text, head, sign, day, table, section, itemOf, many, on, ID, made } = papers;
  const report = $('report'),
    month = $('report-month'),
    list = $('report-items'),
    button = $('report-export');
  let data = null,
    turn = 0;

  /* Months are written like 2027-01, always in Philippine time. */
  const monthOf = time => new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7);
  const nameOfMonth = m =>
    new Date(m + '-15T00:00:00Z').toLocaleDateString('en-PH', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const lastDayOf = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).toISOString().slice(0, 10);
  const nextMonth = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7);

  const live = rows => rows.filter(i => !i.archived_at);
  const total = (rows, key = 'quantity') => rows.reduce((sum, i) => sum + i[key], 0);
  const byItem = (rows, key = 'quantity') => {
    const sums = new Map();
    for (const i of rows) sums.set(i.item_id, (sums.get(i.item_id) ?? 0) + i[key]);
    return sums;
  };

  /* Everything the report of one month says. until: true for what happened up to the end of that month. */
  function count({ items, issues, returns, damages, requests }, m) {
    const during = key => i => monthOf(i[key]) === m,
      until = key => i => monthOf(i[key]) <= m;
    const oldestFirst = (rows, key) =>
      rows.filter(during(key)).sort((a, b) => a[key].localeCompare(b[key]) || a.id - b.id);
    const end = [lastDayOf(m), today()].sort()[0]; // This month ends today, so far.
    const back = new Map();
    for (const r of returns.filter(until('returned_at')))
      back.set(r.issue_id, (back.get(r.issue_id) ?? 0) + r.quantity);
    const dueOf = new Map(requests.map(r => [r.id, r.return_date]));
    const out = issues
      .filter(until('issued_at'))
      .map(i => ({ ...i, out: i.quantity - (back.get(i.id) ?? 0), due: dueOf.get(i.request_id) }))
      .filter(i => i.out > 0)
      .map(i => ({ ...i, late: Boolean(i.due) && i.due < end }))
      .sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.id - b.id);
    const borrowed = byItem(out, 'out'),
      damaged = byItem(damages.filter(until('checked_at')));
    // An item that was deleted in a later month was still in Supplies then.
    const kept = items.filter(i => !i.archived_at || monthOf(i.archived_at) > m);
    return {
      end,
      stored: oldestFirst(kept, 'stored_at'),
      issued: oldestFirst(issues, 'issued_at'),
      returned: oldestFirst(returns, 'returned_at'),
      damaged: oldestFirst(damages, 'checked_at'),
      // In person the database makes the request itself, so nobody asked for it there.
      asked: requests.filter(r => !r.archived_at && !r.in_person).filter(during('requested_at')),
      out,
      inventory: kept
        .filter(until('stored_at'))
        .map(i => {
          const b = borrowed.get(i.id) ?? 0,
            d = damaged.get(i.id) ?? 0;
          return { ...i, borrowed: b, damaged: d, left: i.quantity - b - d };
        })
        .sort((a, b) => a.name.localeCompare(b.name) || a.serial_number.localeCompare(b.serial_number))
    };
  }

  function draw() {
    if (!data) return;
    const m = month.value,
      name = nameOfMonth(m),
      c = count(data, m),
      soFar = m === today().slice(0, 7),
      end = soFar ? 'now' : `at the end of ${name}`,
      late = c.out.filter(i => i.late);
    const line = (what, rows, key) => [what, number(rows.length), number(total(rows, key))];
    const sums = [
      line('Items stored', c.stored),
      line('Items issued', c.issued),
      line('Items returned', c.returned),
      line('Items damaged', c.damaged),
      line(`Still borrowed ${end}`, c.out, 'out'),
      line('Of those, overdue', late, 'out'),
      line('Requests received', c.asked)
    ];
    report.replaceChildren(
      head(),
      el(
        'div',
        'paper-title',
        text('h1', '', 'Monthly logistics report'),
        el(
          'p',
          '',
          text('b', '', name),
          soFar ? `So far, up to ${day(c.end)}` : name.replace(' ', ` 1 to ${Number(c.end.slice(8))}, `)
        )
      ),
      el(
        'section',
        'sums',
        text('h2', '', 'Summary'),
        table(
          [
            ['', i => i[0]],
            ['Records', i => i[1], 'n'],
            ['Total quantity', i => i[2], 'n']
          ],
          sums
        )
      ),
      section(
        'Items issued',
        [
          ['Date', on('issued_at'), 'date'],
          ID,
          ['Item', itemOf],
          ['Quantity', many('quantity'), 'n'],
          ['Borrower', i => i.borrower],
          ['Issued by', i => i.issued_by]
        ],
        c.issued,
        `Nothing was issued in ${name}.`
      ),
      section(
        'Items returned',
        [
          ['Date', on('returned_at'), 'date'],
          ID,
          ['Item', itemOf],
          ['Quantity', many('quantity'), 'n'],
          ['Borrower', i => i.borrower],
          ['Returned by', i => i.returned_by],
          ['Received by', i => i.received_by]
        ],
        c.returned,
        `Nothing was returned in ${name}.`
      ),
      section(
        'Items damaged',
        [
          ['Date', on('checked_at'), 'date'],
          ID,
          ['Item', itemOf],
          ['Quantity', many('quantity'), 'n'],
          ['Remarks', i => i.remarks],
          ['Checked by', i => i.checked_by]
        ],
        c.damaged,
        `Nothing was stored as damaged in ${name}.`
      ),
      section(
        `Still borrowed ${end}`,
        [
          [
            'Return date',
            i => (i.due ? [day(i.due), ...(i.late ? [text('small', 'late', 'Overdue')] : [])] : 'Not set'),
            'date'
          ],
          ID,
          ['Item', itemOf],
          ['Still borrowed', many('out'), 'n'],
          ['Borrower', i => i.borrower],
          ['Issued date', on('issued_at'), 'date']
        ],
        c.out,
        soFar ? 'Everything is returned.' : 'Everything was returned.'
      ),
      section(
        'Items stored',
        [
          ['Date', on('stored_at'), 'date'],
          ID,
          ['Item', itemOf],
          ['Quantity', many('quantity'), 'n'],
          ['Category', i => i.category],
          ['Stored by', i => i.personnel]
        ],
        c.stored,
        `Nothing new was stored in ${name}.`
      ),
      ...(list.checked
        ? [
            section(
              `Supplies ${end}`,
              [
                ID,
                ['Item', itemOf],
                ['Category', i => i.category],
                ['Quantity', many('quantity'), 'n'],
                ['Borrowed', i => number(i.borrowed), 'n'],
                ['Damaged', i => number(i.damaged), 'n'],
                ['In stock', i => number(i.left), 'n']
              ],
              c.inventory,
              'There were no items in Supplies.'
            )
          ]
        : []),
      el(
        'div',
        'signs',
        sign('Prepared by', data.me.name, data.me.position),
        sign('Noted by', '', 'Signature over printed name')
      ),
      made()
    );
  }

  /* From this month back to the first record. The month that was chosen stays. */
  function listMonths({ items, issues, returns, damages, requests }) {
    const now = today().slice(0, 7);
    const first = [
      now,
      ...items.map(i => monthOf(i.stored_at)),
      ...issues.map(i => monthOf(i.issued_at)),
      ...returns.map(i => monthOf(i.returned_at)),
      ...damages.map(i => monthOf(i.checked_at)),
      ...requests.map(i => monthOf(i.requested_at))
    ].reduce((a, b) => (a < b ? a : b));
    const months = [];
    for (let m = first; m <= now; m = nextMonth(m)) months.unshift(m);
    const chosen = month.value;
    month.replaceChildren(...months.map(m => make('option', { value: m, textContent: nameOfMonth(m) })));
    month.value = months.includes(chosen) ? chosen : now;
  }

  function ready(yes) {
    month.disabled = list.disabled = button.disabled = !yes;
    report.hidden = !yes;
    $('report-empty').hidden = yes;
  }
  async function load() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [items, issues, returns, damages, requests, profile] = await Promise.all([
        allRows('items', 'id, code, serial_number, name, quantity, unit, category, personnel, stored_at, archived_at'),
        allRows(
          'issues',
          'id, code, serial_number, item_name, quantity, unit, borrower, issued_by, issued_at, item_id, request_id, archived_at'
        ),
        allRows(
          'returns',
          'id, code, serial_number, item_name, quantity, unit, borrower, received_by, returned_by, returned_at, issue_id, archived_at'
        ),
        allRows(
          'damages',
          'id, code, serial_number, item_name, quantity, unit, remarks, checked_by, checked_at, item_id, archived_at'
        ),
        allRows('requests', 'id, quantity, return_date, requested_at, in_person, archived_at'),
        currentProfile()
      ]);
      if (mine !== turn) return;
      data = {
        items,
        issues: live(issues),
        returns: live(returns),
        damages: live(damages),
        requests,
        me: { name: profile ? fullName(profile) : '', position: profile?.position ?? '' }
      };
      listMonths(data);
      draw();
      ready(true);
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      // An old report would mislead, so it goes.
      data = null;
      ready(false);
      $('report-empty').textContent = UNREACHABLE;
    }
  }

  function paper() {
    const copy = report.cloneNode(true);
    copy.removeAttribute('id');
    return [copy, `Logistics report ${nameOfMonth(month.value)}`];
  }
  const isOpen = () => !$('view-reports').hidden;
  month.addEventListener('change', () => {
    say('report-message', '');
    draw();
    $('report-scroll').scrollTop = 0;
  });
  list.addEventListener('change', draw);
  /* Downloads the report that is shown, as a PDF (js/pdf.js). */
  button.addEventListener('click', async () => {
    if (!data) return;
    button.textContent = 'Exporting…';
    await pdfs.save('report-message', paper);
    button.textContent = 'Export';
  });

  const refresh = () => {
    if (configured && isOpen()) load();
  };
  window.addEventListener('hashchange', () => {
    say('report-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  refresh();
}
