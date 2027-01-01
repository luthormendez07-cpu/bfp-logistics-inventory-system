/* The Dashboard page. The Super admin and Admins see what needs action, and a User sees only their own
   items and requests. It only reads: the database gives each person what they may see (the policies in
   supabase/), so a User never gets the requests of someone else, whatever this page asks for.
   What people typed is always put in as text, never as HTML. */
{
  const { number, allRows, today, daysUntil } = records;
  const access = document.body.dataset.access,
    home = $('home'),
    ROWS = 12; // More rows than this never fit.
  const el = (tag, className, ...inside) => make(tag, { className }, ...inside);
  const row = (...cells) => el('li', '', ...cells);
  const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;
  // One line of text. When it is too long for its place, resting on it shows all of it.
  function one(tag, text, small) {
    const line = el(tag, 'one', text);
    if (small) line.append(' ', el('small', '', small));
    line.title = line.textContent;
    return line;
  }
  const dueText = days =>
    days < 0 ? `${plural(-days, 'day')} late` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
  const dueCell = (days, text = dueText(days)) =>
    el('span', 'when ' + (days < 0 ? 'late' : days === 0 ? 'today' : ''), text);

  /* What is drawn again when a place changes size. */
  const sizes = new ResizeObserver(entries => entries.forEach(({ target }) => resized.get(target)?.()));
  let resized = new Map();
  function watchSize(place, act) {
    resized.set(place, act);
    sizes.observe(place);
  }
  /* A row that doesn't fit is left out whole, never cut in half. */
  function fit(list) {
    const end = list.getBoundingClientRect().bottom + 1;
    for (const line of list.children) line.inert = line.getBoundingClientRect().bottom > end;
  }

  /* Opens another page, with words in its search box so it shows only what was pressed.
     The words go away again when that page is left. */
  let filled = null;
  function openList(page, find, words) {
    location.hash = page;
    if (!find) return;
    $(find).value = words;
    $(find).dispatchEvent(new Event('input'));
    filled = { page, find, words };
  }
  window.addEventListener('hashchange', () => {
    if (!filled || location.hash === '#' + filled.page) return;
    if ($(filled.find).value === filled.words) {
      $(filled.find).value = '';
      $(filled.find).dispatchEvent(new Event('input'));
    }
    filled = null;
  });
  function link(text, page, find, words) {
    const a = make('a', { href: '#' + page, ...(typeof text === 'string' && { textContent: text }) });
    if (typeof text !== 'string') a.append(...text);
    a.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      openList(page, find, words);
    });
    return a;
  }
  const settingsLink = (text, label, tab) => {
    const a = link(text, 'settings');
    a.setAttribute('aria-label', label);
    a.addEventListener('click', () => $(tab).click());
    return a;
  };

  function section(className, title, right, rows, empty) {
    const list = el('ul', 'rows', ...rows);
    if (rows.length) watchSize(list, () => fit(list));
    return el(
      'section',
      'part-of ' + className,
      el('header', '', make('h2', { textContent: title }), ...(right ? [right] : [])),
      rows.length ? list : make('p', { className: 'none-yet', textContent: empty })
    );
  }
  /* The four numbers: [words, how many, where it leads]. */
  function band(...parts) {
    return el(
      'div',
      'band',
      ...parts.map(([words, n, ...where]) => {
        const inside = [make('b', { textContent: number(n) }), make('span', { textContent: words })];
        const part = where.length ? link(inside, ...where) : el('div', '', ...inside);
        part.classList.toggle('zero', !n);
        return part;
      })
    );
  }

  /* The lines of the chart are at round numbers, three or four of them. */
  function niceStep(most) {
    for (let ten = 1; ; ten *= 10) for (const n of [1, 2, 5]) if (most / (n * ten) <= 3) return n * ten;
  }
  function chart(data) {
    const place = el('div', 'chart'),
      tip = make('div', { className: 'chart-tip', hidden: true });
    const colors = ['var(--chart-out)', 'var(--chart-back)'];
    const box = el(
      'section',
      'part-of months',
      el('header', '', make('h2', { textContent: 'Borrowed and returned' })),
      place
    );
    const key = el('p', 'key', ...['Borrowed', 'Returned'].map(n => make('span', { textContent: n })));
    [...key.children].forEach((s, i) => s.style.setProperty('--of', colors[i]));
    if (!data.months.length) {
      place.replaceWith(
        make('p', { className: 'none-yet', textContent: 'The chart starts once the first item is issued.' })
      );
      return box;
    }
    place.before(key);
    const draw = () => {
      const w = place.clientWidth,
        h = place.clientHeight;
      if (!w || !h) return;
      const most = Math.max(1, ...data.months.flatMap(m => m.slice(1))),
        step = niceStep(most),
        top = Math.ceil(most / step) * step;
      const L = 14 + number(top).length * 7,
        T = 12,
        B = 22,
        H = h - T - B,
        y = v => T + H - (v / top) * H,
        slot = (w - L) / data.months.length,
        bar = Math.min(20, slot * 0.28);
      let s = '';
      for (let v = 0; v <= top; v += step)
        s += `<line x1="${L}" x2="${w}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${number(v)}</text>`;
      data.months.forEach(([name, ...values], i) => {
        const mid = L + slot * (i + 0.5);
        s += `<g tabindex="0" role="img" aria-label="${name}: ${values[0]} borrowed, ${values[1]} returned" data-i="${i}"><rect class="hit" x="${mid - slot / 2 + 1}" y="1" width="${slot - 2}" height="${h - 2}" rx="6"/>`;
        values.forEach((v, k) => {
          const x = k ? mid + 1 : mid - 1 - bar,
            t = y(v),
            r = Math.min(4, y(0) - t);
          if (v)
            s += `<path style="fill: ${colors[k]}" stroke="none" d="M${x} ${y(0)}V${t + r}q0-${r} ${r}-${r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z"/>`;
        });
        s += `<text x="${mid}" y="${h - 5}" text-anchor="middle">${name}</text></g>`;
      });
      place.innerHTML = `<svg role="group" aria-label="Items borrowed and returned in the last 6 months">${s}</svg>`; // Only numbers and names of months.
      place.append(tip);
      place.querySelectorAll('g').forEach(g => {
        const [name, out, back] = data.months[g.dataset.i];
        const show = () => {
          tip.replaceChildren(make('b', { textContent: name }), `${number(out)} borrowed, ${number(back)} returned`);
          tip.hidden = false;
          const half = tip.offsetWidth / 2;
          tip.style.left = Math.min(w - half, Math.max(half, L + slot * (+g.dataset.i + 0.5))) + 'px';
          tip.style.top = Math.max(tip.offsetHeight - 30, y(Math.max(out, back)) - 6) + 'px';
        };
        for (const e of ['pointerenter', 'focus']) g.addEventListener(e, show);
        for (const e of ['pointerleave', 'blur']) g.addEventListener(e, () => (tip.hidden = true));
      });
    };
    watchSize(place, draw);
    return box;
  }

  /* The records, counted */
  const monthOf = time => new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7); // Such as 2027-01.
  function lastMonths() {
    const [year, month] = today().split('-').map(Number);
    return [5, 4, 3, 2, 1, 0].map(back => new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7));
  }
  const nameOfMonth = key =>
    new Date(key + '-15T00:00:00Z').toLocaleDateString('en-PH', { timeZone: 'UTC', month: 'short' });
  const shortDay = time =>
    new Date(time).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
  // The Activity log has the usernames and IDs too. Here there is no room for them.
  const short = name => name.replace(/ \([^()]*\)$/, '');
  const live = list => list.filter(i => !i.archived_at);

  async function stationRecords() {
    const superadmin = access === 'superadmin';
    const [allItems, allIssues, allRequests, allReturns, activity, accounts] = await Promise.all([
      allRows('items', 'id, name, stock, archived_at'),
      allRows('issues', 'id, item_name, quantity, returned, unit, borrower, request_id, issued_at, archived_at'),
      allRows('requests', 'id, item_name, contact_number, return_date, status, requested_at, archived_at'),
      allRows('returns', 'id, quantity, returned_at, archived_at'),
      superadmin ? ask('list_activity', {}) : null,
      superadmin ? ask('list_accounts') : null
    ]);
    const issues = live(allIssues),
      requests = live(allRequests),
      byId = new Map(allRequests.map(r => [r.id, r])),
      issued = new Set(issues.map(i => i.request_id));
    // What is still out, the most overdue first. An item from before requests were linked has no return date.
    const due = issues
      .filter(i => i.returned < i.quantity && byId.get(i.request_id)?.return_date)
      .map(i => ({
        item: i.item_name,
        quantity: i.quantity - i.returned,
        unit: i.unit,
        borrower: i.borrower,
        contact: byId.get(i.request_id).contact_number,
        days: daysUntil(byId.get(i.request_id).return_date)
      }))
      .filter(i => i.days <= DUE_SOON)
      .sort((a, b) => a.days - b.days);
    const low = live(allItems)
      .filter(i => i.stock <= LOW_STOCK)
      .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
    const months = lastMonths(),
      sum = (list, time) => {
        const total = Object.fromEntries(months.map(m => [m, 0]));
        for (const i of list) if (monthOf(i[time]) in total) total[monthOf(i[time])] += i.quantity;
        return total;
      };
    const out = sum(issues, 'issued_at'),
      back = sum(live(allReturns), 'returned_at');
    const asked = new Map();
    for (const r of requests) {
      if (monthOf(r.requested_at) < months[0]) continue;
      const key = r.item_name.toLowerCase();
      if (!asked.has(key)) asked.set(key, [r.item_name, 0]); // The newest way it was written.
      asked.get(key)[1]++;
    }
    return {
      toApprove: requests.filter(r => r.status === 'waiting').length,
      toIssue: requests.filter(r => r.status === 'approved' && !issued.has(r.id)).length,
      dueToday: due.filter(i => i.days === 0).length,
      overdue: due.filter(i => i.days < 0).length,
      dueCount: due.length,
      due: due.slice(0, ROWS),
      lowCount: low.length,
      low: low.slice(0, ROWS),
      months: issues.length ? months.map(m => [nameOfMonth(m), out[m], back[m]]) : [],
      top: [...asked.values()].sort((a, b) => b[1] - a[1]).slice(0, 5),
      activity: activity?.slice(0, 5).map(({ kind, actor, about, at }) => {
        const [words, name = '', ending = ''] = SENTENCES[kind]?.(about, actor) ?? ['did something'];
        const time = new Date(at);
        const now = time.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) === today();
        return [
          short(actor),
          ` ${words}${short(name ?? '')}${ending}`,
          time.toLocaleString('en-PH', {
            timeZone: 'Asia/Manila',
            ...(now ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' })
          })
        ];
      }),
      accounts: accounts?.filter(a => a.access === 'waiting' && a.confirmed).length
    };
  }
  /* The policy "Users read their own requests" gives only the User's own. The issued items are matched to those. */
  async function myRecords() {
    const [requests, issues] = await Promise.all([
      allRows('requests', 'id, item_name, quantity, unit, requested_at, return_date, status'),
      allRows('issues', 'id, item_name, quantity, returned, unit, request_id, archived_at')
    ]);
    const mine = new Map(requests.map(r => [r.id, r])),
      issued = live(issues).filter(i => mine.has(i.request_id)),
      given = new Set(issued.map(i => i.request_id));
    const borrowed = issued
      .filter(i => i.returned < i.quantity)
      .map(i => {
        const { return_date } = mine.get(i.request_id);
        return {
          item: i.item_name,
          quantity: i.quantity - i.returned,
          unit: i.unit,
          date: return_date,
          days: daysUntil(return_date)
        };
      })
      .sort((a, b) => a.days - b.days);
    const list = requests.map(r => ({
      item: r.item_name,
      quantity: r.quantity,
      unit: r.unit,
      sent: r.requested_at,
      state: given.has(r.id) ? 'issued' : r.status
    }));
    return {
      waiting: list.filter(r => r.state === 'waiting').length,
      ready: list.filter(r => r.state === 'approved').length,
      borrowedCount: borrowed.length,
      overdue: borrowed.filter(b => b.days < 0).length,
      borrowed: borrowed.slice(0, ROWS),
      requests: list.slice(0, ROWS)
    };
  }

  /* The page of the Super admin and the Admins */
  function drawStation(data) {
    home.classList.toggle('three', access === 'superadmin');
    home.replaceChildren(
      band(
        ['Requests to approve', data.toApprove, 'request-items', 'requests-find', 'Waiting'],
        ['Approved, not yet issued', data.toIssue, 'request-items', 'requests-find', 'Approved'],
        ['Due today', data.dueToday, 'issuance', 'issues-find', 'Due today'],
        ['Overdue', data.overdue, 'issuance', 'issues-find', 'Overdue']
      ),
      section(
        'due-soon',
        'Overdue and due soon',
        data.dueCount && link(`See all ${number(data.dueCount)}`, 'issuance', 'issues-find', 'Due soon'),
        data.due.map(d =>
          row(
            one('b', d.item, `${number(d.quantity)} ${d.unit}`),
            one('span', d.borrower),
            el('span', 'num', d.contact || 'No number'),
            dueCell(d.days)
          )
        ),
        `Nothing is overdue or due in the next ${DUE_SOON} days.`
      ),
      section(
        'low',
        'Low stock',
        data.lowCount && link(`See all ${number(data.lowCount)}`, 'inventory', 'items-find', 'Low stock'),
        data.low.map(i => {
          const line = row(
            one('b', i.name),
            el('span', 'left-now num', i.stock ? `${number(i.stock)} left` : 'None left')
          );
          line.classList.toggle('out', !i.stock);
          return line;
        }),
        `No item has ${LOW_STOCK} or fewer left.`
      ),
      chart(data),
      section(
        'top',
        'Most requested',
        data.top.length && make('p', { textContent: 'Last 6 months' }),
        data.top.map(([name, n]) => {
          const line = row(one('span', name), make('i'), el('span', 'num', number(n)));
          line.children[1].style.setProperty('--level', (n / data.top[0][1]) * 100 + '%');
          return line;
        }),
        'The top 5 shows here once people send requests.'
      )
    );
    if (access !== 'superadmin') return;
    const rows = data.activity.map(([who, did, at]) => {
      const text = el('span', 'one', make('b', { textContent: who }), did);
      return row(text, make('small', { textContent: at }));
    });
    if (data.accounts) {
      const line = row(
        make('span', { textContent: `${plural(data.accounts, 'account')} to approve` }),
        settingsLink('Review', 'Review the accounts', 'tab-accounts')
      );
      line.classList.add('waiting');
      rows.unshift(line);
    }
    home.append(
      section(
        'recent',
        'Recent activity',
        settingsLink('See all', 'See all activity', 'tab-activity'),
        rows,
        'Nothing here yet.'
      )
    );
  }

  /* The page of a User */
  const STATE = {
    waiting: ['Waiting', 1, ''],
    approved: ['Ready for pickup', 2, 'ready'],
    issued: ['Issued', 3, ''],
    declined: ['Declined', 0, 'off']
  };
  function stripes(done) {
    const steps = el('span', 'stripes', ...[1, 2, 3].map(step => el('i', step <= done ? 'on' : '')));
    steps.setAttribute('aria-hidden', 'true'); // The word beside it says the same.
    return steps;
  }
  function drawMine(data) {
    const button = make('button', { type: 'button', className: 'ask-item', textContent: 'Request an item' });
    button.addEventListener('click', () => {
      location.hash = 'request-items';
      $('request-open').click();
    });
    home.classList.add('own');
    home.replaceChildren(
      band(
        ['Waiting for approval', data.waiting, 'request-items'],
        ['Ready for pickup', data.ready, 'request-items'],
        ['To return', data.borrowedCount],
        ['Overdue', data.overdue]
      ),
      el(
        'div',
        'mine',
        button,
        section(
          'my-items',
          'My borrowed items',
          null,
          data.borrowed.map(b =>
            row(
              el(
                'div',
                '',
                one('b', b.item),
                one('small', `${number(b.quantity)} ${b.unit}, return by ${shortDay(b.date + 'T00:00:00+08:00')}`)
              ),
              dueCell(b.days, b.days ? undefined : 'Return today')
            )
          ),
          'You have nothing to return.'
        )
      ),
      section(
        'my-requests',
        'My latest requests',
        data.requests.length && link('See all', 'request-items'),
        data.requests.map(r => {
          const [word, done, className] = STATE[r.state];
          const sent = shortDay(r.sent);
          return row(
            el('div', '', one('b', r.item), one('small', `${number(r.quantity)} ${r.unit}, sent ${sent}`)),
            stripes(done),
            el('span', 'is ' + className, word)
          );
        }),
        'You have no requests yet. Press Request an item to send your first one.'
      )
    );
  }

  let turn = 0,
    drawn = '';
  async function loadHome() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const data = await (access === 'user' ? myRecords() : stationRecords());
      const now = today() + JSON.stringify(data);
      if (mine !== turn || now === drawn) return; // Nothing changed, so nothing moves.
      sizes.disconnect();
      resized = new Map();
      (access === 'user' ? drawMine : drawStation)(data);
      drawn = now;
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      // Old numbers would mislead, so they go.
      drawn = '';
      home.replaceChildren(make('p', { className: 'empty', textContent: UNREACHABLE }));
    }
  }
  const refresh = () => {
    if (configured && !$('view-dashboard').hidden) loadHome();
  };
  window.addEventListener('hashchange', refresh);
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  refresh();
}
