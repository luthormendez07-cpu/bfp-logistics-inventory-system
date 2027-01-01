/* What the pages with records share, such as Supplies, Issuance, Damaged, Returned and Requested: rows, boxes with a form,
   the checks of their fields, and the lists under a field. */
const LOW_STOCK = 5, // This many left, or fewer, is low.
  DUE_SOON = 7; // Days.
const records = (() => {
  const MOST = 1000000;
  const number = n => n.toLocaleString('en-PH');
  const typed = id => $(id).value.trim().replace(/\s+/g, ' ');
  // Always Philippine time, whatever the computer is set to.
  const dateOf = date =>
    date.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric' });
  const hourOf = date =>
    date.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
  /* Every row of a table, newest first. Supabase gives 1,000 at most each time. */
  async function allRows(table, columns) {
    const all = [];
    for (let page; !page || page.length === 1000;) {
      const { data, error } = await db
        .from(table)
        .select(columns)
        .order('id', { ascending: false })
        .range(all.length, all.length + 999);
      if (error) throw error;
      all.push(...(page = data));
    }
    return all;
  }

  /* One piece of a row. On narrow screens the label shows above it. */
  function cell(label, className, ...inside) {
    const td = make('td', { className }, ...inside);
    td.dataset.label = label;
    return td;
  }
  const when = (label, date) =>
    cell(
      label,
      'when',
      make('span', { textContent: dateOf(new Date(date)) }),
      ' ',
      make('small', { textContent: hourOf(new Date(date)) })
    );
  // A day without a time, such as 2027-01-15.
  const day = text =>
    new Date(text + 'T00:00:00+08:00').toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  // A serial number stays on one line when it fits its column. A longer one breaks, at a hyphen when it can.
  const serial = item => cell('Serial number', 'serial', make('span', { textContent: item.serial_number }));
  function actions(item, ...buttons) {
    return cell(
      '',
      'do',
      make(
        'div',
        { className: 'act' },
        ...buttons.map(([text, className, onclick]) => {
          const button = make('button', { type: 'button', className, onclick });
          if (ICONS[text]) {
            drawIcon(button, text);
          } else button.textContent = text;
          button.setAttribute('aria-label', `${text}: ${item.name}, ${item.code}`);
          return button;
        })
      )
    );
  }

  /* Shows which row just changed, with a highlight that slowly fades. */
  function point(id, list) {
    const row = $(list)?.querySelector(`[data-id="${id}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    if (!calm.matches)
      row.animate(
        { backgroundColor: ['var(--row-new)', 'var(--row-new)', 'transparent'] },
        { duration: 2200, easing: 'ease-out' }
      );
  }

  /* Above a list: how many records there are, or how many match the search. */
  function tally(list, found, all, one, many = one + 's') {
    let line = $(list + '-tally');
    if (!line) $(list + '-message').after((line = make('p', { className: 'tally', id: list + '-tally' })));
    line.textContent = !all
      ? ''
      : `${found < all ? `${number(found)} of ` : ''}${number(all)} ${all === 1 ? one : many}`;
  }

  /* Boxes with a form */
  const field = (id, label, about = '', more = '') => `
    <label for="${id}">${label}</label>
    <input id="${id}" type="text" autocomplete="off" aria-describedby="${id}-e" ${more}>${about}
    <p class="err" id="${id}-e"></p>`;
  // A box that opens over the page, with a form in it.
  const sheet = (id, title, fields, button) => {
    const box = make('dialog', { className: 'sheet', id });
    box.setAttribute('aria-labelledby', id + '-title');
    box.innerHTML = `
      <form method="post" novalidate>
        <h2 id="${id}-title">${title}</h2>
        <p class="soft" id="${id}-help"></p>
        <div class="fields">${fields}</div>
        <div class="foot"><p id="${id}-note" class="note bad" role="alert" hidden></p></div>
        <div class="choices"><button type="button" class="no">Cancel</button><button class="go">${button}</button></div>
      </form>`;
    document.body.append(box);
    return box;
  };

  const amount = id => (/^\d+$/.test(typed(id).replace(/,/g, '')) ? Number(typed(id).replace(/,/g, '')) : NaN);
  const amountProblem = id =>
    !typed(id)
      ? 'Enter how many.'
      : !(amount(id) >= 1)
        ? 'Use a whole number, 1 or more.'
        : amount(id) > MOST
          ? `Use ${number(MOST)} or less.`
          : '';
  /* What is wrong with each field, or an empty text. Each page adds its own fields. */
  const checks = {};
  function watch(more) {
    Object.assign(checks, more);
    for (const id in more)
      $(id).addEventListener('input', () => {
        if ($(id).hasAttribute('aria-invalid')) setError(id, checks[id]());
      });
  }
  /* A quantity says at once that it is wrong, while it is typed: the field turns red and shakes. */
  const strict = new Set();
  function shake(id) {
    shakeNow($(id));
  }
  function watchQuantity(id) {
    strict.add(id);
    $(id).addEventListener('input', () => {
      if (!typed(id) || $(id).hasAttribute('aria-invalid')) return; // It shakes once, not at every number typed.
      const problem = checks[id]();
      if (!problem) return;
      setError(id, problem);
      shake(id);
    });
  }
  const fieldsOf = box => Object.keys(checks).filter(id => box.contains($(id)));
  const refuse = (id, text) => {
    setError(id, text);
    $(id).focus();
    if (strict.has(id)) shake(id);
  };
  const note = (box, text) => {
    $(box.id + '-note').textContent = text;
    $(box.id + '-note').hidden = !text;
  };

  let busy = false,
    request = null;
  /* Opens a box with nothing left from the last time. Each opening has its own request
     number, so the database counts it once even if it is sent twice. */
  function open(box) {
    fieldsOf(box).forEach(id => setError(id, ''));
    note(box, '');
    request = crypto.randomUUID();
    box.showModal();
  }
  function works(box, work, working = 'Saving…') {
    const form = box.querySelector('form'),
      button = form.querySelector('.go');
    form.querySelector('.no').addEventListener('click', () => {
      if (!busy) box.close();
    });
    box.addEventListener('cancel', event => {
      if (busy) event.preventDefault();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      note(box, '');
      fieldsOf(box).forEach(id => setError(id, checks[id]()));
      const wrong = form.querySelector('[aria-invalid]');
      fieldsOf(box)
        .filter(id => strict.has(id) && $(id).hasAttribute('aria-invalid'))
        .forEach(shake);
      if (wrong) return wrong.focus();
      const idle = button.textContent;
      busy = button.disabled = true;
      button.textContent = working;
      try {
        await work();
      } catch (error) {
        console.error(error);
        note(
          box,
          error.code === '42501'
            ? 'Your access has changed. Sign in again.'
            : error.message === 'not_found'
              ? 'It is no longer there. Reload the page.'
              : error.code
                ? 'That was not saved. Check what you typed and try again.'
                : UNREACHABLE
        );
      }
      busy = button.disabled = false;
      button.textContent = idle;
    });
  }

  /* After a change: closes the box and shows the new list, with a message and the row it is about. */
  async function done(box, load, list, id, text) {
    box.close();
    await load();
    $(list).closest('.scroll').focus({ preventScroll: true }); // The button that was pressed is drawn again.
    say(list + '-message', text);
    point(id, list);
  }
  /* Restores a record from the archive. work gives what to say, and whether it is a problem. */
  let restoring = false;
  async function restore(button, load, list, work) {
    if (restoring) return;
    restoring = button.disabled = true;
    button.textContent = 'Restoring…';
    let text,
      bad = false;
    try {
      [text, bad] = await work();
    } catch (error) {
      console.error(error);
      bad = true;
      text =
        error.message === 'not_found'
          ? 'Someone already restored it.'
          : error.code
            ? 'That was not saved. Reload the page and try again.'
            : UNREACHABLE;
    }
    restoring = false;
    await load();
    $(list).closest('.scroll').focus({ preventScroll: true });
    say(list + '-message', text, bad);
  }

  /* Once a record is saved, a slip with its ID and details takes the place of the form, so the
     box fits it. Closing the box shows which row is new. exportSlip, when there is one, downloads the record as a PDF. */
  function slip(box, title, list, exportSlip) {
    const form = box.querySelector('form'),
      paper = make('div', { className: 'changed slipped', inert: true });
    form.classList.add('change');
    paper.innerHTML = `
      <h2>${title}</h2>
      <p class="soft" role="status"></p>
      <div class="slip"><p class="slip-id"></p><dl></dl></div>
      <button type="button" class="go">Done</button>`;
    box.append(paper);
    const about = paper.querySelector('[role=status]'),
      code = paper.querySelector('.slip-id'),
      details = paper.querySelector('dl'),
      button = paper.querySelector('button');
    let newest = null;
    const second = make('button', { type: 'button', className: 'quiet' });
    if (exportSlip) {
      second.addEventListener('click', async () => {
        const id = newest;
        second.textContent = 'Exporting…';
        const worked = await exportSlip(id);
        if (newest !== id) return;
        second.textContent = worked ? 'Exported' : 'Export';
        if (!worked) {
          about.textContent = pdfs.NOT_MADE;
          about.classList.add('bad');
        }
      });
      const choices = make('div', { className: 'choices' }, second);
      button.replaceWith(choices);
      choices.append(button);
    }
    function turn(done) {
      box.classList.toggle('done', done);
      form.inert = done;
      paper.inert = !done;
    }
    button.addEventListener('click', () => box.close());
    box.addEventListener('close', () => {
      if (newest) point(newest, list);
      newest = null;
    });
    return {
      hide: () => turn(false),
      /* Changes what it says under the title, if it still shows this record. */
      tell(id, text, bad) {
        if (!box.open || newest !== id) return false;
        about.textContent = text;
        about.classList.toggle('bad', bad);
        return true;
      },
      /* cells: the pieces of the record's row, each with its label. */
      show(record, text, cells) {
        about.textContent = text;
        about.classList.remove('bad');
        code.textContent = record.code;
        details.replaceChildren(
          ...cells.map(({ dataset, childNodes, textContent }) =>
            make(
              'div',
              { className: textContent.length > 58 ? 'long' : textContent.length > 36 ? 'mid' : '' },
              make('dt', { textContent: dataset.label }),
              make('dd', {}, ...childNodes)
            )
          )
        );
        second.textContent = 'Export';
        turn(true);
        button.focus();
        newest = record.id;
      }
    };
  }

  /* The list under a field. Unit suggests the usual ones and what was used before, and
     anything else can still be typed. Category can only be chosen from its list (only).
     Issuance and Damaged list items: text gives what is searched in each, draw what is shown for it,
     and picked runs once one is chosen. There can be hundreds, so they show only while typing,
     from the second letter on, and only when more than one matches. With only and draw, such as the approved requests
     and what is still borrowed, the list opens like Category. Lists of categories and
     items show four at a time (rows) and say how many are still below. */
  function suggest(
    id,
    choices,
    { only = false, rows = 4, label = 'Suggestions', text = choice => choice, draw = null, picked = null } = {}
  ) {
    const four = only || Boolean(draw),
      MOST_LISTED = 20;
    const input = $(id),
      list = make('ul', { id: id + '-list', tabIndex: -1 });
    const panel = make('div', { className: 'choose' + (four ? ' four' : '') + (draw ? ' two' : '') }, list),
      rest = make('p', { className: 'rest' });
    if (four) panel.append(rest);
    panel.style.setProperty('--rows', rows);
    panel.setAttribute('popover', 'manual');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', label);
    rest.setAttribute('aria-hidden', 'true'); // A screen reader already says "4 of 11".
    for (const [name, value] of [
      ['role', 'combobox'],
      ['aria-autocomplete', only ? 'none' : 'list'],
      ['aria-haspopup', 'listbox'],
      ['aria-expanded', 'false'],
      ['aria-controls', list.id]
    ])
      input.setAttribute(name, value);
    input.after(panel);
    let active = -1,
      shown = [],
      more = 0,
      letters = '',
      lastLetter = 0;
    const isOpen = () => panel.matches(':popover-open');
    function close() {
      if (isOpen()) panel.hidePopover();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function pick(choice) {
      input.value = text(choice);
      close();
      picked?.(choice);
      if (input.hasAttribute('aria-invalid')) setError(id, checks[id]());
    }
    function light(i) {
      active = i;
      [...list.children].forEach((option, n) => option.setAttribute('aria-selected', n === i));
      list.children[i].scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', list.children[i].id);
    }
    function countRest() {
      const row = list.firstElementChild?.offsetHeight;
      if (!row) return;
      const below = Math.round((list.scrollHeight - list.clientHeight - list.scrollTop) / row);
      rest.textContent =
        below > 0
          ? more
            ? `${number(shown.length + more)} match. Type more of the name.`
            : `Scroll for ${number(below)} more`
          : more
            ? 'Type more of the name'
            : 'End of the list';
      rest.classList.toggle('end', below <= 0);
    }
    if (four) list.addEventListener('scroll', countRest);
    function show(all) {
      const words = all ? '' : typed(id).toLowerCase();
      const matches = choices().filter(choice => text(choice).toLowerCase().includes(words)),
        found = matches.slice(0, draw && !only ? MOST_LISTED : undefined);
      if (draw && !only && (all || words.length < 2 || matches.length < 2)) return close();
      if (!found.length || (!only && found.length === 1 && text(found[0]) === input.value)) return close();
      active = -1;
      shown = found;
      more = matches.length - found.length;
      input.removeAttribute('aria-activedescendant');
      list.replaceChildren(
        ...found.map((choice, i) => {
          const option = make('li', { id: `${list.id}-${i}` }, ...(draw ? draw(choice) : [choice]));
          option.setAttribute('role', 'option');
          if (only && text(choice) === input.value) option.className = 'now';
          option.addEventListener('click', () => pick(choice));
          return option;
        })
      );
      rest.hidden = found.length <= rows; // Nothing to scroll to.
      const place = input.getBoundingClientRect();
      panel.style.width = place.width + 'px';
      if (!isOpen()) panel.showPopover();
      input.setAttribute('aria-expanded', 'true');
      // Under the field, or above it when there is no room, and always whole on the screen.
      const tall = panel.offsetHeight,
        under = place.bottom + 6;
      const top = under + tall > innerHeight - 8 && place.top > tall + 14 ? place.top - tall - 6 : under;
      panel.style.left = place.left + 'px';
      panel.style.top = Math.max(8, Math.min(top, innerHeight - tall - 8)) + 'px';
      if (!four) return;
      list.scrollTop = 0;
      const now = only ? found.findIndex(choice => text(choice) === input.value) : -1;
      if (now >= 0) light(now);
      countRest();
    }
    panel.addEventListener('mousedown', event => event.preventDefault()); // The field keeps the keyboard.
    input.addEventListener('click', () => {
      if (!isOpen()) show(true);
      else if (only) close();
    });
    input.addEventListener('input', () => show());
    input.addEventListener('blur', close);
    input.closest('dialog, .card')?.addEventListener('scroll', close);
    window.addEventListener('resize', close);
    /* Typing the first letters goes to that category. */
    function jumpTo(letter, time) {
      letters = time - lastLetter < 900 ? letters + letter : letter;
      lastLetter = time;
      const at = [...list.children].findIndex(option => option.textContent.toLowerCase().startsWith(letters));
      if (at >= 0) light(at);
    }
    /* The option each key goes to. The arrows go round, from the last to the first. */
    function goTo(key) {
      const last = list.children.length - 1;
      const places = {
        Home: 0,
        End: last,
        PageDown: Math.min(active + rows, last),
        PageUp: Math.max(active - rows, 0),
        ArrowDown: active === last ? 0 : active + 1,
        ArrowUp: active <= 0 ? last : active - 1
      };
      light(places[key]);
    }
    const listKeys = only
      ? ['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End', 'PageDown', 'PageUp']
      : ['ArrowDown', 'ArrowUp'];
    input.addEventListener('keydown', event => {
      const { key } = event;
      if (key === 'Escape' && isOpen()) {
        event.preventDefault();
        return close();
      }
      if (key === 'Enter' && active >= 0) {
        event.preventDefault();
        return pick(shown[active]);
      }
      if (event.ctrlKey || event.metaKey || (event.altKey && !key.startsWith('Arrow'))) return;
      const isLetter = only && key.length === 1 && key !== ' ';
      if (!isLetter && !listKeys.includes(key)) return;
      event.preventDefault();
      const wasOpen = isOpen();
      if (!wasOpen) show(only || !draw);
      if (!isOpen() || !list.children.length) return;
      if (isLetter) jumpTo(key.toLowerCase(), event.timeStamp);
      else if (key === 'Enter' || key === ' ') {
        if (active < 0) light(0);
        else if (wasOpen) pick(shown[active]);
      } else if (!only || wasOpen || active < 0) goTo(key); // Otherwise it opens on the one chosen before.
    });
  }

  /* How names are written: a capital at the start of each word. Words with their own capitals stay, such as
     McArthur or SCBA. The field corrects itself once the person leaves it, and the database does the same
     in supabase/names-and-copies.sql. */
  const SHORT = 'BFP SCBA PPE PNP AFP LGU DRRM MDRRMO MSWDO EMS AED CPR LED ABC AFFF PVC'.split(' '); // These stay in capitals.
  const MEASURES = 'mm cm m km in inch inches ft feet g kg mg lb lbs oz ml l psi v w hp x pcs'.split(' '); // Small after a number, as in 50 mm.
  const upFirst = word => word.charAt(0).toUpperCase() + word.slice(1);
  const isShort = word => SHORT.includes(word.replace(/[^A-Z]/g, ''));
  const shouted = text => text === text.toUpperCase() && (text.includes(' ') || text.length > 4);
  const nameCase = text =>
    text.replace(/[^ '’.-]+/g, word =>
      /^(ii|iii|iv)$/i.test(word)
        ? word.toUpperCase()
        : SHORT.includes(word)
          ? word
          : word === word.toLowerCase() || (word === word.toUpperCase() && word.length > 2 && !/^[IVX]+$/.test(word))
            ? upFirst(word.toLowerCase())
            : word
    );
  const itemCase = text => {
    const words = (text.match(/[^ (/"-]+|[ (/"-]+/g) ?? []).map(word =>
      shouted(text) && !/\d/.test(word) && !isShort(word) ? word.toLowerCase() : word
    );
    return words
      .map((word, i) =>
        word !== word.toLowerCase() ||
        (/^\d[\d.,]*$/.test(words[i - 2] ?? '') && MEASURES.includes(word.replace(/[^a-z]/g, '')))
          ? word
          : upFirst(word)
      )
      .join('');
  };
  const sentenceCase = text => {
    const words = text.split(' ').map(word => (shouted(text) && !isShort(word) ? word.toLowerCase() : word));
    return words
      .map((word, i) =>
        !i || /\p{L}{3,}[.!?]$/u.test(words[i - 1])
          ? word.replace(/^(["'(]*)(.)/u, (_, start, letter) => start + letter.toUpperCase())
          : word
      )
      .join(' ');
  };
  const neaten = (id, neat) =>
    $(id).addEventListener('change', () => {
      $(id).value = neat(typed(id).replace(/\s+/g, ' '));
    });

  /* The usual units and those used before, every spelling once, whatever its capitals, in ABC order. */
  const UNITS = ['pcs', 'sets', 'pairs', 'boxes', 'rolls', 'packs', 'liters', 'meters'];
  const suggestUnits = (id, used) =>
    suggest(id, () => {
      const seen = new Map();
      for (const unit of [...UNITS, ...used().map(i => i.unit)])
        if (!seen.has(unit.toLowerCase())) seen.set(unit.toLowerCase(), unit);
      return [...seen.values()].sort((a, b) => a.localeCompare(b));
    });

  /* The part of a form that finds an item, on Issuance and Damaged. */
  const itemFields = (page, filled) => `
      <div class="half">${field(page + '-serial', 'Serial number', '', 'maxlength="60" required spellcheck="false"')}</div>
      <div class="half">${field(page + '-name', 'Item name', '', 'maxlength="120" required spellcheck="false"')}</div>
      <div class="half with-hint">${field(page + '-quantity', 'Quantity', `<p class="hint" id="${page}-hint" aria-live="polite"></p>`, 'inputmode="numeric" maxlength="9" required')}</div>
      ${filled.map(([name, label, half]) => `<div${half ? ' class="half"' : ''}>${field(`${page}-${name}`, label, '', 'class="filled" readonly tabindex="-1" placeholder="Filled in from the item"')}</div>`).join('')}`;

  /* The serial number belongs to one item, so typing it fills in the rest. So does part of a
     name, once only one item has it. A name can belong to many, so then the person picks from
     the list under the field.
     items: what can be found. filled: the other fields the item fills in, as in itemFields.
     editing: the record being edited, or null. noneLeft: what to say when the stock is empty.
     least: how many it must be at least while editing, and why. */
  function findItem(page, filled, { items, editing, noneLeft, least = () => 0 }) {
    const serialId = page + '-serial',
      nameId = page + '-name',
      quantityId = page + '-quantity',
      hint = $(page + '-hint');
    const KEYS = { [serialId]: 'serial_number', [nameId]: 'name' };
    let chosen = null;
    // How many can be taken off. While editing, what the record already has counts too.
    // It is never more than the station has, even when some of the record was returned already.
    const free = item =>
      Math.min(item.stock + (editing()?.item_id === item.id ? editing().quantity : 0), item.quantity ?? Infinity);
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const containing = id => items().filter(i => i[KEYS[id]].toLowerCase().includes(typed(id).toLowerCase()));

    /* Sets the item, or none. The field being typed in keeps what was typed. */
    function choose(item, typing) {
      const had = chosen;
      chosen = item;
      if (item || had) for (const id in KEYS) if (id !== typing) $(id).value = item?.[KEYS[id]] ?? '';
      for (const [name] of filled) $(`${page}-${name}`).value = item?.[name] ?? '';
      if (item) for (const id in KEYS) setError(id, '');
      checkQuantity();
    }
    function checkQuantity() {
      showHint();
      if ((chosen && typed(quantityId)) || $(quantityId).hasAttribute('aria-invalid'))
        setError(quantityId, checks[quantityId]());
    }
    function showHint() {
      const after = chosen && free(chosen) - amount(quantityId);
      hint.textContent = !chosen
        ? ''
        : !free(chosen)
          ? 'None left'
          : `${number(free(chosen))} ${chosen.unit} ${editing() ? 'available' : 'in stock'}` +
            (after >= 0 && after < free(chosen) ? `, ${number(after)} after this` : '');
      hint.classList.toggle('none', Boolean(chosen) && !free(chosen));
    }
    const findProblem = (id, empty, unknown) => () => {
      if (chosen) return '';
      const other = Object.keys(KEYS).find(key => key !== id);
      if (!typed(id)) return typed(other) ? '' : empty; // Only the field that was used says what is wrong.
      return id === nameId && containing(id).length > 1
        ? 'More than one item matches. Pick one from the list.'
        : unknown;
    };
    for (const id in KEYS) {
      $(id).addEventListener('input', () => {
        const exact = typed(id) ? items().filter(i => same(i[KEYS[id]], typed(id))) : [];
        const found = exact.length || id === serialId || typed(id).length < 2 ? exact : containing(id);
        choose(found.length === 1 ? found[0] : null, id);
      });
      $(id).addEventListener('change', () => {
        if (chosen)
          $(id).value = chosen[KEYS[id]]; // The whole name, when only part of it was typed.
        else if (typed(id)) setError(id, checks[id]());
      });
    }
    $(quantityId).setAttribute('aria-describedby', `${page}-hint ${quantityId}-e`);
    watch({
      [serialId]: findProblem(serialId, 'Enter the serial number.', 'No item has this serial number.'),
      [nameId]: findProblem(nameId, 'Enter the item name.', 'No item has this name.'),
      [quantityId]: () =>
        chosen && !free(chosen)
          ? noneLeft
          : amountProblem(quantityId) ||
            (chosen && amount(quantityId) > free(chosen)
              ? `Only ${number(free(chosen))} ${editing() ? 'available' : 'left'}.`
              : amount(quantityId) < least()
                ? `${number(least())} already returned, so use at least that.`
                : '')
    });
    watchQuantity(quantityId);
    $(quantityId).addEventListener('input', showHint);
    suggest(nameId, items, {
      label: 'Items',
      text: item => item.name,
      draw: item => [
        make(
          'span',
          { className: 'what' },
          make('b', { textContent: item.name }),
          make('span', { textContent: item.serial_number })
        ),
        make('span', {
          className: item.stock ? 'many' : 'many none',
          textContent: item.stock ? `${number(item.stock)} ${item.unit} left` : 'None left'
        })
      ],
      picked: item => {
        choose(item);
        $(quantityId).focus();
      }
    });
    return {
      choose,
      checkQuantity,
      chosen: () => chosen,
      /* The newest stock of the chosen item, once the items are loaded again. */
      renew(all) {
        const now = chosen && all.find(i => i.id === chosen.id);
        if (now) {
          chosen = now;
          showHint();
        }
      },
      /* Someone else took some of it meanwhile. */
      notEnough(stock) {
        chosen.stock += stock - free(chosen);
        showHint();
        refuse(quantityId, checks[quantityId]());
      }
    };
  }
  /* Email addresses, contact numbers and return dates, on Requested and Issuance. */
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); // Such as 2027-01-15.
  // How many days from today until a day. Below 0 it is over.
  const daysUntil = day => Math.round((Date.parse(day) - Date.parse(today())) / 86400000);
  const lastDay = () => `${Number(today().slice(0, 4)) + 4}-12-31`; // The database allows five years.
  const emailProblem = id =>
    /^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$/.test(typed(id))
      ? ''
      : 'Enter a full email, like name@example.com.';
  // was: the date it had before, which may stay even when it is over.
  const dateProblem = (id, was) => {
    const value = $(id).value;
    return !value
      ? 'Choose the return date.'
      : value === was
        ? ''
        : value < today()
          ? 'Choose today or a later day.'
          : value > lastDay()
            ? 'That is too far ahead.'
            : '';
  };
  function dateLimits(id, was) {
    $(id).min = was && was < today() ? was : today();
    $(id).max = lastDay();
  }
  /* The box that gives a borrower more time. The reminders follow the new date. What it opens for
     is a request, or an issued item with its request_id, and has a code, item_name, quantity, unit, borrower, return_date and contact. */
  function extender(page, list, load) {
    const id = page + '-extend-date';
    const box = sheet(
      page + '-extend-box',
      'Extend the return date',
      `<div>${field(id, 'New return date', '', 'required')}</div>`,
      'Extend'
    );
    box.classList.add('small', 'extend');
    $(id).type = 'date';
    let about = null;
    // The day after the return date now, or today when that is later.
    const firstDay = () =>
      [new Date(Date.parse(about.return_date) + 864e5).toISOString().slice(0, 10), today()].sort()[1];
    watch({
      [id]: () =>
        !$(id).value
          ? 'Choose the new return date.'
          : $(id).value < firstDay()
            ? `Choose ${day(firstDay())} or later.`
            : $(id).value > lastDay()
              ? 'That is too far ahead.'
              : ''
    });
    works(box, async () => {
      const { status, return_date } = await ask('extend_return_date', {
        p_id: about.request_id ?? about.id,
        p_return_date: $(id).value
      });
      if (status === 'bad_date') {
        load();
        return refuse(id, 'Choose a later day. Someone may have extended it already.');
      }
      if (status !== 'ok') {
        load();
        return note(box, status === 'returned' ? 'Everything is returned already.' : 'Its request is not approved.');
      }
      await done(box, load, list, about.id, `${about.code} is now due ${day(return_date)}.`);
    });
    return record => {
      about = record;
      $(box.id + '-help').replaceChildren(
        make('b', { textContent: `${number(record.quantity)} ${record.unit} of ${record.item_name}` }),
        ` for ${record.borrower}, due ${day(record.return_date)}. Reminder emails wait until the new date. No email is sent about this, so please tell them: ${record.contact}.`
      );
      say(list + '-message', '');
      $(id).value = '';
      open(box);
      $(id).min = firstDay();
      $(id).max = lastDay();
    };
  }

  /* What can still be taken comes first, in ABC order. */
  const inStockFirst = items =>
    items
      .filter(i => !i.archived_at)
      .sort(
        (a, b) => !a.stock - !b.stock || a.name.localeCompare(b.name) || a.serial_number.localeCompare(b.serial_number)
      );

  return {
    MOST,
    number,
    typed,
    allRows,
    dateOf,
    hourOf,
    tally,
    cell,
    when,
    day,
    serial,
    actions,
    point,
    field,
    sheet,
    amount,
    amountProblem,
    watch,
    watchQuantity,
    checks,
    refuse,
    open,
    note,
    works,
    done,
    restore,
    slip,
    suggest,
    suggestUnits,
    neaten,
    nameCase,
    itemCase,
    sentenceCase,
    itemFields,
    findItem,
    inStockFirst,
    today,
    daysUntil,
    emailProblem,
    contactProblem,
    contactField: id => contactField(id, () => checks[id]()),
    dateProblem,
    dateLimits,
    extender,
    request: () => request
  };
})();
