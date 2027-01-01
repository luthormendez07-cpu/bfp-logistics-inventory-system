/* The Supplies page on all three dashboards, and the Archive in Settings. The Super admin and
   Admins can store, edit and delete items, and only the Super admin can restore them. Users only
   see the list. The database checks
   this again for every change, in supabase/inventory.sql and archive.sql, so hiding the buttons
   here is only for convenience. */
{
  const canEdit = document.body.dataset.access !== 'user';
  const canRestore = document.body.dataset.access === 'superadmin';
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
    amountProblem,
    watch,
    watchQuantity,
    refuse,
    open,
    works,
    done,
    restore,
    slip,
    suggest,
    suggestUnits,
    neaten,
    itemCase,
    request
  } = records;
  const SHOWN = 100; // Rows drawn at a time.
  let items = [],
    archived = [],
    categories = [],
    loaded = false,
    limit = SHOWN,
    turn = 0;

  /* The list */
  async function loadItems() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      if (canEdit) {
        // The list is kept in the database, in public.categories.
        const { data, error } = await db.from('categories').select('name').order('place');
        if (error) throw error;
        categories = data.map(c => c.name);
      }
      const all = await allRows(
        'items',
        'id, code, serial_number, name, quantity, unit, category, personnel, stored_at, stock, archived_at, archived_by'
      );
      if (mine !== turn) return;
      items = all.filter(i => !i.archived_at);
      archived = all.filter(i => i.archived_at).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
      loaded = true;
      showItems();
      if (canEdit) showArchive();
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      for (const list of canEdit ? ['items', 'archive'] : ['items']) {
        if (loaded) say(list + '-message', UNREACHABLE, true);
        else $(list + '-empty').textContent = UNREACHABLE;
      }
    }
  }

  function itemRow(item) {
    const stock = make('span', { className: item.stock ? 'left' : 'left none' }, number(item.stock), make('i'));
    stock.style.setProperty('--level', (item.stock / item.quantity) * 100 + '%');
    const row = make(
      'tr',
      {},
      cell('ID', 'code', item.code),
      serial(item),
      cell('Item name', 'title', make('b', { textContent: item.name })),
      cell('Quantity', '', number(item.quantity)),
      cell('Unit', '', item.unit),
      cell('Category', 'kind', item.category),
      cell('Supplies personnel', '', item.personnel),
      when('Supplies date', item.stored_at),
      cell('Current stock', '', stock)
    );
    if (canEdit)
      row.append(
        actions(
          item,
          ['Export slip', '', () => exportSlip(item.id)],
          ['Edit', '', () => openItem(item)],
          ['Delete', 'del', () => openDelete(item)]
        )
      );
    row.dataset.id = item.id;
    return row;
  }

  function showItems() {
    const words = $('items-find').value.trim().toLowerCase();
    const found = items.filter(i =>
      `${i.code} ${i.serial_number} ${i.name} ${i.category} ${i.personnel}${canEdit && i.stock <= LOW_STOCK ? ' low stock' : ''}`
        .toLowerCase()
        .includes(words)
    );
    $('items').replaceChildren(...found.slice(0, limit).map(itemRow));
    $('items-more').hidden = found.length <= limit;
    tally('items', found.length, items.length, 'item');
    $('items-table').hidden = !found.length;
    $('items-empty').hidden = found.length > 0;
    $('items-empty').textContent = items.length
      ? 'No item matches your search.'
      : canEdit
        ? 'No items yet. Press Store an item to add the first one.'
        : 'No items yet.';
    if (canEdit) {
      $('store-open').disabled = !categories.length;
      $('items-export').disabled = !items.length;
    }
  }
  $('items-find').addEventListener('input', () => {
    limit = SHOWN;
    showItems();
  });
  $('items-more').addEventListener('click', () => {
    limit += SHOWN;
    showItems();
  });

  const archiveOpen = () => canEdit && location.hash === '#settings' && chosenTab().id === 'tab-archive';
  const refresh = () => {
    if (configured && (location.hash === '#inventory' || archiveOpen())) loadItems();
  };
  window.addEventListener('hashchange', () => {
    say('items-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });
  refresh();

  let exportSlip, openItem, openDelete, showArchive;
  if (canEdit) {
    const itemBox = sheet(
      'item-box',
      '',
      `
      <div class="half">${field('item-serial', 'Serial number', '', 'maxlength="60" required')}</div>
      <div class="half">${field('item-name', 'Item name', '', 'maxlength="120" required')}</div>
      <div class="half">${field('item-quantity', 'Quantity', '', 'inputmode="numeric" maxlength="9" required')}</div>
      <div class="half">${field('item-unit', 'Unit', '', 'maxlength="30" required placeholder="Such as pcs"')}</div>
      <div>${field('item-category', 'Category', '', 'class="pick" readonly required placeholder="Choose a category"')}</div>`,
      'Store item'
    );
    /* Downloads the slip of an item. One that was stored just now may still be on its way to the list. */
    exportSlip = id =>
      pdfs.save('items-message', async () => {
        if (!items.some(i => i.id === id)) await loadItems();
        return papers.itemSlip(items.find(i => i.id === id));
      });
    const stored = slip(itemBox, 'Item stored', 'items', id => exportSlip(id));

    const deleteBox = sheet('delete-box', 'Delete this item?', '', 'Delete item');
    deleteBox.classList.add('small');
    deleteBox.querySelector('.fields').remove();

    const { itemOf, many, on, ID } = papers;
    exportAll({
      page: 'items',
      what: 'Supplies',
      one: 'item',
      about: 'the dates the items were stored',
      nothing: 'Nothing was stored in these dates.',
      key: 'stored_at',
      rows: () => items,
      columns: [
        ['Date', on('stored_at'), 'date'],
        ID,
        ['Item', itemOf],
        ['Category', i => i.category],
        ['Quantity', many('quantity'), 'n'],
        ['In stock', i => number(i.stock), 'n'],
        ['Stored by', i => i.personnel]
      ]
    });

    let editing = null;
    watch({
      'item-serial': () => (typed('item-serial') ? '' : 'Enter the serial number.'),
      'item-name': () => (typed('item-name') ? '' : 'Enter the item name.'),
      'item-quantity': () => amountProblem('item-quantity'),
      'item-unit': () => (typed('item-unit') ? '' : 'Enter the unit.'),
      'item-category': () => ($('item-category').value ? '' : 'Choose a category.')
    });
    watchQuantity('item-quantity');
    /* Store and edit */
    openItem = item => {
      editing = item ?? null;
      const gone = item ? item.quantity - item.stock : 0;
      stored.hide();
      $('item-box-title').textContent = item ? 'Edit item' : 'Store an item';
      $('item-box-help').textContent = item
        ? `${item.code}, stored by ${item.personnel}.` + (gone ? ` ${number(gone)} already issued or damaged.` : '')
        : 'The ID, your name and the date are added for you.';
      itemBox.querySelector('.go').textContent = item ? 'Save changes' : 'Store item';
      for (const [id, key] of [
        ['serial', 'serial_number'],
        ['name', 'name'],
        ['quantity', 'quantity'],
        ['unit', 'unit'],
        ['category', 'category']
      ])
        $('item-' + id).value = item?.[key] ?? '';
      say('items-message', '');
      open(itemBox);
    };
    $('store-open').addEventListener('click', () => openItem());
    works(itemBox, async () => {
      const values = {
        p_serial: typed('item-serial'),
        p_name: typed('item-name'),
        p_quantity: amount('item-quantity'),
        p_unit: typed('item-unit'),
        p_category: $('item-category').value
      };
      const result = editing
        ? await ask('edit_item', { p_id: editing.id, ...values })
        : await ask('store_item', { p_request: request(), ...values });
      if (result.status === 'serial_used')
        return refuse(
          'item-serial',
          result.archived ? `Used by ${result.code} in the archive.` : `Already used by ${result.code}.`
        );
      if (result.status === 'below_issued')
        return refuse('item-quantity', `${number(result.issued)} already issued or damaged, so use at least that.`);
      if (editing) return done(itemBox, loadItems, 'items', result.id, `Changes to ${values.p_name} are saved.`);
      $('items-find').value = ''; // So the new item is in view.
      limit = SHOWN;
      await loadItems();
      // The name and the date come from the database. If the list could not load, the slip has what was typed.
      const item = items.find(i => i.id === result.id);
      stored.show(result, 'It is in Supplies now.', [
        serial({ serial_number: values.p_serial }),
        cell('Item name', '', values.p_name),
        cell('Quantity', '', number(values.p_quantity)),
        cell('Unit', '', values.p_unit),
        cell('Category', '', values.p_category),
        ...(item
          ? [
              cell('Current stock', '', number(item.stock)),
              cell('Supplies personnel', '', item.personnel),
              when('Supplies date', item.stored_at)
            ]
          : [])
      ]);
    });

    /* Delete. The item moves to the archive, nothing is erased. */
    let deleting = null;
    openDelete = item => {
      deleting = item;
      $('delete-box-help').replaceChildren(
        make('b', { textContent: item.name }),
        ` (${item.code}) moves to the Archive in Settings. ${canRestore ? 'You' : 'Only the Super admin'} can restore it.`
      );
      say('items-message', '');
      open(deleteBox);
    };
    works(deleteBox, async () => {
      await ask('archive_item', { p_id: deleting.id });
      await done(deleteBox, loadItems, 'items', deleting.id, `${deleting.name} is in the archive now.`);
    });

    /* The archive. Each menu has its own part. Those of the other pages are in js/issuance.js, js/damaged.js, js/returns.js and js/requests.js. */
    tabGroup($('archive-tabs'));
    showArchive = () => {
      const words = $('archive-find').value.trim().toLowerCase();
      const found = archived.filter(i =>
        `${i.code} ${i.serial_number} ${i.name} ${i.category} ${i.archived_by}`.toLowerCase().includes(words)
      );
      $('archive').replaceChildren(
        ...found.map(item => {
          const row = make(
            'tr',
            {},
            cell('ID', 'code', item.code),
            serial(item),
            cell('Item name', 'title', make('b', { textContent: item.name })),
            cell('Category', 'kind', item.category),
            cell('Current stock', '', `${number(item.stock)} of ${number(item.quantity)} ${item.unit}`),
            cell('Deleted by', '', item.archived_by),
            when('Date deleted', item.archived_at)
          );
          if (canRestore)
            row.append(
              actions(item, [
                'Restore',
                '',
                event =>
                  restore(event.target, loadItems, 'archive', async () => {
                    await ask('restore_item', { p_id: item.id });
                    return [`${item.name} is back in Supplies.`];
                  })
              ])
            );
          row.dataset.id = item.id;
          return row;
        })
      );
      $('archive-table').hidden = !found.length;
      $('archive-empty').hidden = found.length > 0;
      $('archive-empty').textContent = archived.length ? 'No archived item matches your search.' : 'No deleted items.';
    };
    $('archive-find').addEventListener('input', showArchive);
    $('settings-tabs').addEventListener('tabopen', () => {
      say('archive-message', '');
      refresh();
    });
    suggest('item-category', () => categories, { only: true, label: 'Categories' });
    suggestUnits('item-unit', () => items);
    neaten('item-name', itemCase);
  }
}
