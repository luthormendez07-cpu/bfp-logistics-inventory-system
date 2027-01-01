-- BFP Logistics Inventory System: the menu Inventory is called Supplies now, and so is its sheet in the backup Excel file.
-- Run once, after backup-switch.sql, in the Supabase SQL Editor. It changes only these words, no records.
do $$
declare
  v_whole text := pg_get_functiondef('private.backup_sheets()'::regprocedure);
  v_words text[] := array[
    ['''name'', ''Inventory''', '''name'', ''Supplies'''],
    ['''In the inventory''', '''In Supplies'''],
    ['as inventory_personnel', 'as supplies_personnel'],
    ['as inventory_date', 'as supplies_date']
  ];
begin
  for i in 1 .. array_length(v_words, 1) loop
    if (length(v_whole) - length(replace(v_whole, v_words[i][1], ''))) / length(v_words[i][1]) <> 1 then
      raise exception 'backup_sheets() is not the one this expects.';
    end if;
    v_whole := replace(v_whole, v_words[i][1], v_words[i][2]);
  end loop;
  execute v_whole;
end $$;
