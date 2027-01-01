/* The Export all button of a page of the Super admin and Admins. It opens a box with two dates, and downloads
   every record between them as one PDF (js/pdf.js). It starts at the oldest record, so without a change it
   exports everything. Days are in Philippine time, and the last day counts too.
   page: such as items, as in items-export and items-message. what: the title of the PDF. one: one record.
   about: what the dates are, such as the date it was stored. nothing: what to say when there is none.
   key: the record's date. rows: the records on the page. columns: as in table() in js/papers.js. */
function exportAll({ page, what, one, about, nothing, key, rows, columns }) {
  const { number, field, sheet, watch, open, note, works, today } = records;
  const button = $(page + '-export'),
    FROM = page + '-export-from',
    TO = page + '-export-to';
  const box = sheet(
    page + '-export-box',
    `Export ${what.toLowerCase()}`,
    `<div class="half">${field(FROM, 'From', '', 'required')}</div>
    <div class="half">${field(TO, 'To', '', 'required')}</div>`,
    'Export'
  );
  box.classList.add('small', 'extend');
  $(box.id + '-help').textContent = `Choose ${about}.`;
  const count = make('p', { className: 'export-count', role: 'status' });
  box.querySelector('.fields').after(count);
  $(FROM).type = $(TO).type = 'date';

  const dayOf = record => new Date(record[key]).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const found = () =>
    rows()
      .filter(i => dayOf(i) >= $(FROM).value && dayOf(i) <= $(TO).value)
      .sort((a, b) => a[key].localeCompare(b[key]) || a.id - b.id);
  const problem = id => () => ($(id).value ? '' : 'Choose a date.');
  watch({
    [FROM]: problem(FROM),
    [TO]: () => problem(TO)() || ($(TO).value < $(FROM).value ? 'Choose the same day or a later one.' : '')
  });
  function showCount() {
    note(box, '');
    const { length } = found();
    count.textContent =
      !$(FROM).value || !$(TO).value ? '' : length ? `${number(length)} ${one}${length === 1 ? '' : 's'}` : nothing;
  }
  for (const id of [FROM, TO]) $(id).addEventListener('input', showCount);

  button.addEventListener('click', () => {
    $(FROM).value = rows().map(dayOf).sort()[0];
    $(TO).value = today();
    $(FROM).max = $(TO).max = today();
    say(page + '-message', '');
    showCount();
    open(box);
  });
  works(
    box,
    async () => {
      const list = found();
      if (!list.length) return note(box, 'Choose other dates.');
      const worked = await pdfs.save(page + '-message', async () => {
        const me = await currentProfile();
        return papers.listPaper({ what, one, rows: list, columns, from: $(FROM).value, to: $(TO).value, me });
      });
      if (worked) box.close();
      else {
        say(page + '-message', '');
        note(box, pdfs.NOT_MADE);
      }
    },
    'Exporting…'
  );
}
