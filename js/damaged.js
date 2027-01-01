/* The Damaged page on all three dashboards, and its part of the Archive in Settings. The
   Super admin and Admins store damaged items, and edit and delete the records. Only the Super
   admin restores them, and Users only see the list. The database checks this again and keeps the
   current stock right, in supabase/damaged.sql, so hiding the buttons is only for convenience. */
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
    open,
    works,
    done,
    restore,
    slip,
    itemFields,
    findItem,
    inStockFirst,
    request
  } = records;
  const canEdit = document.body.dataset.access !== 'user',
    canRestore = document.body.dataset.access === 'superadmin',
    SHOWN = 100; // Rows drawn at a time.
  let damages = [],
    archived = [],
    items = [],
    deletedItems = [],
    loaded = false,
    limit = SHOWN,
    turn = 0;

  /* The list */
  async function loadDamages() {
    const mine = ++turn; // Only the newest request may draw.
    try {
      const [newDamages, newItems] = await Promise.all([
        allRows(
          'damages',
          'id, code, serial_number, item_name, quantity, unit, category, remarks, checked_by, checked_at, item_id, archived_at, archived_by'
        ),
        canEdit ? allRows('items', 'id, serial_number, name, unit, category, stock, archived_at') : []
      ]);
      if (mine !== turn) return;
      damages = newDamages.filter(i => !i.archived_at);
      archived = newDamages.filter(i => i.archived_at).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
      deletedItems = newItems.filter(i => i.archived_at);
      items = inStockFirst(newItems);
      loaded = true;
      showDamages();
      if (canEdit) {
        itemsChanged();
        showArchive();
      }
    } catch (error) {
      console.error(error);
      if (mine !== turn) return;
      for (const list of canEdit ? ['damages', 'archive-damages'] : ['damages']) {
        if (loaded) say(list + '-message', UNREACHABLE, true);
        else $(list + '-empty').textContent = UNREACHABLE;
      }
    }
  }

  /* What the row and the slip both show. */
  const damageCells = damage => [
    serial(damage),
    cell('Item name', 'title', make('b', { textContent: damage.item_name })),
    cell('Quantity', '', number(damage.quantity)),
    cell('Unit', '', damage.unit),
    cell('Category', 'kind', damage.category),
    cell('Remarks', 'remarks', damage.remarks),
    cell('Checked by', '', damage.checked_by),
    when('Checked date', damage.checked_at)
  ];
  const buttonsFor = (damage, ...buttons) => actions({ name: damage.item_name, code: damage.code }, ...buttons);
  function damageRow(damage) {
    const row = make('tr', {}, cell('ID', 'code', damage.code), ...damageCells(damage));
    if (canEdit)
      row.append(
        buttonsFor(
          damage,
          ['Export slip', '', () => exportSlip(damage.id)],
          ['Edit', '', () => openDamage(damage)],
          ['Delete', 'del', () => openDelete(damage)]
        )
      );
    row.dataset.id = damage.id;
    return row;
  }

  function showDamages() {
    const words = $('damages-find').value.trim().toLowerCase();
    const found = damages.filter(i =>
      `${i.code} ${i.serial_number} ${i.item_name} ${i.category} ${i.remarks} ${i.checked_by}`
        .toLowerCase()
        .includes(words)
    );
    $('damages').replaceChildren(...found.slice(0, limit).map(damageRow));
    $('damages-more').hidden = found.length <= limit;
    tally('damages', found.length, damages.length, 'damaged item');
    $('damages-table').hidden = !found.length;
    $('damages-empty').hidden = found.length > 0;
    $('damages-empty').textContent = damages.length
      ? 'No damaged item matches your search.'
      : !canEdit
        ? 'No damaged items yet.'
        : items.length
          ? 'No damaged items yet. Press Store a damaged item to add the first one.'
          : 'No damaged items yet. Store an item in Supplies first.';
    if (canEdit) {
      $('damage-open').disabled = !items.length;
      $('damages-export').disabled = !damages.length;
    }
  }
  $('damages-find').addEventListener('input', () => {
    limit = SHOWN;
    showDamages();
  });
  $('damages-more').addEventListener('click', () => {
    limit += SHOWN;
    showDamages();
  });

  const archiveOpen = () => canEdit && location.hash === '#settings' && chosenTab().id === 'tab-archive';
  const refresh = () => {
    if (configured && (location.hash === '#damaged-items' || archiveOpen())) loadDamages();
  };
  window.addEventListener('hashchange', () => {
    say('damages-message', '');
    refresh();
  });
  // Coming back to this window shows what others changed meanwhile.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) refresh();
  });
  refresh();

  let exportSlip, itemsChanged, openDamage, openDelete, showArchive;
  if (canEdit) {
    const FILLED = [
      ['unit', 'Unit', true],
      ['category', 'Category']
    ];
    const box = sheet(
      'damage-box',
      'Store a damaged item',
      `${itemFields('damage', FILLED)}
      <div>${field('damage-remarks', 'Remarks', '', 'maxlength="200" required placeholder="What is wrong with it"')}</div>`,
      'Store item'
    );
    /* Downloads the slip of a damaged item. One that was stored just now may still be on its way to the list. */
    exportSlip = id =>
      pdfs.save('damages-message', async () => {
        if (!damages.some(i => i.id === id)) await loadDamages();
        return papers.damageSlip(damages.find(i => i.id === id));
      });
    const { itemOf, many, on, ID } = papers;
    exportAll({
      page: 'damages',
      what: 'Damaged items',
      one: 'record',
      about: 'the dates the items were checked',
      nothing: 'Nothing was stored as damaged in these dates.',
      key: 'checked_at',
      rows: () => damages,
      columns: [
        ['Date', on('checked_at'), 'date'],
        ID,
        ['Item', itemOf],
        ['Category', i => i.category],
        ['Quantity', many('quantity'), 'n'],
        ['Remarks', i => i.remarks],
        ['Checked by', i => i.checked_by]
      ]
    });
    const stored = slip(box, 'Damaged item stored', 'damages', id => exportSlip(id));
    let editing = null;
    const finder = findItem('damage', FILLED, {
      items: () => items,
      editing: () => editing,
      noneLeft: 'None left in stock.'
    });
    watch({ 'damage-remarks': () => (typed('damage-remarks') ? '' : 'Enter what is wrong with it.') });

    itemsChanged = () => {
      if (box.open && !box.classList.contains('done')) finder.renew([...items, ...deletedItems]);
    };

    openDamage = damage => {
      editing = damage ?? null;
      stored.hide();
      $('damage-box-title').textContent = damage ? 'Edit damaged item' : 'Store a damaged item';
      box.querySelector('form .go').textContent = damage ? 'Save changes' : 'Store item';
      $('damage-box-help').textContent = damage
        ? `${damage.code}, checked by ${damage.checked_by}. The current stock changes with it.`
        : 'Type the serial number or the item name, and the rest of the item is filled in.';
      for (const id of ['serial', 'name', 'quantity', 'unit', 'category', 'remarks']) $('damage-' + id).value = '';
      finder.choose(null);
      if (damage) {
        $('damage-quantity').value = damage.quantity;
        $('damage-remarks').value = damage.remarks;
        // Its item may be in the archive by now, and still be the right one.
        finder.choose([...items, ...deletedItems].find(i => i.id === damage.item_id) ?? null);
      }
      say('damages-message', '');
      open(box);
      loadDamages(); // Someone else may have taken or stored something since the page opened.
    };
    $('damage-open').addEventListener('click', () => openDamage());

    works(box, async () => {
      const values = { p_quantity: amount('damage-quantity'), p_remarks: typed('damage-remarks') };
      const result = editing
        ? await ask('edit_damage', { p_id: editing.id, p_item_id: finder.chosen().id, ...values })
        : await ask('store_damage', { p_request: request(), p_id: finder.chosen().id, ...values });
      if (result.status === 'not_enough') return finder.notEnough(result.stock);
      if (editing) return done(box, loadDamages, 'damages', result.id, `Changes to ${result.code} are saved.`);
      stored.show(
        result,
        `Supplies are updated: ${result.stock ? number(result.stock) : 'no'} ${result.unit} left.`,
        damageCells(result)
      );
      $('damages-find').value = ''; // So the new record is in view.
      limit = SHOWN;
      await loadDamages();
    });

    /* Delete. The record moves to the archive, nothing is erased. */
    const deleteBox = sheet('damage-delete-box', 'Delete this damaged item?', '', 'Delete record');
    deleteBox.classList.add('small');
    deleteBox.querySelector('.fields').remove();
    let deleting = null;
    const amountOf = damage => `${number(damage.quantity)} ${damage.unit}`;
    openDelete = damage => {
      deleting = damage;
      $('damage-delete-box-help').replaceChildren(
        make('b', { textContent: damage.item_name }),
        ` (${damage.code}) moves to the Archive in Settings, and ${amountOf(damage)} go back to the current stock. ${canRestore ? 'You' : 'Only the Super admin'} can restore it.`
      );
      say('damages-message', '');
      open(deleteBox);
    };
    works(deleteBox, async () => {
      const { stock } = await ask('archive_damage', { p_id: deleting.id });
      await done(
        deleteBox,
        loadDamages,
        'damages',
        deleting.id,
        `${deleting.code} is in the archive now. ${deleting.item_name}: ${number(stock)} ${deleting.unit} in stock.`
      );
    });

    /* Its part of the Archive */
    showArchive = () => {
      const words = $('archive-damages-find').value.trim().toLowerCase();
      const found = archived.filter(i =>
        `${i.code} ${i.serial_number} ${i.item_name} ${i.remarks} ${i.archived_by}`.toLowerCase().includes(words)
      );
      $('archive-damages').replaceChildren(
        ...found.map(damage => {
          const row = make(
            'tr',
            {},
            cell('ID', 'code', damage.code),
            serial(damage),
            cell('Item name', 'title', make('b', { textContent: damage.item_name })),
            cell('Quantity', '', amountOf(damage)),
            cell('Remarks', 'remarks', damage.remarks),
            when('Checked date', damage.checked_at),
            cell('Deleted by', '', damage.archived_by),
            when('Date deleted', damage.archived_at)
          );
          if (canRestore)
            row.append(
              buttonsFor(damage, [
                'Restore',
                '',
                event =>
                  restore(event.target, loadDamages, 'archive-damages', async () => {
                    const { status, stock } = await ask('restore_damage', { p_id: damage.id });
                    return status === 'not_enough'
                      ? [`${damage.code} needs ${amountOf(damage)}, but only ${number(stock)} are in stock.`, true]
                      : [
                          `${damage.code} is back in Damaged. ${damage.item_name}: ${number(stock)} ${damage.unit} in stock.`
                        ];
                  })
              ])
            );
          row.dataset.id = damage.id;
          return row;
        })
      );
      $('archive-damages-table').hidden = !found.length;
      $('archive-damages-empty').hidden = found.length > 0;
      $('archive-damages-empty').textContent = archived.length
        ? 'No archived record matches your search.'
        : 'No deleted records.';
    };
    $('archive-damages-find').addEventListener('input', showArchive);
    $('settings-tabs').addEventListener('tabopen', () => {
      say('archive-damages-message', '');
      refresh();
    });
  }
}
