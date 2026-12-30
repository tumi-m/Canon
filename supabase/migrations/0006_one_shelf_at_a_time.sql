-- a shelf's pieces are asked about one shelf at a time. "exists" had postgres go through every shelf
-- there is to read one, now that it keeps no notes on them
alter policy entries_read on entries using (
  (select can_view_shelf(s) from shelves s where s.id = entries.shelf_id));
alter policy entries_write on entries
  using ((select s.owner_id = auth.uid() from shelves s where s.id = entries.shelf_id))
  with check ((select s.owner_id = auth.uid() from shelves s where s.id = entries.shelf_id));

-- a nought can be long to write out as well, and a list may have lists in it. anybody signed in may ask,
-- and say what the most is: nothing is looked inside that is bigger than any column here has room for
create or replace function public.fits(value jsonb, most int) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when pg_catalog.pg_column_size(value) > least(most, 16384) * 4 then false
    when exists (select 1 from pg_catalog.jsonb_path_query(value,
      'strict $.** ? (@ > 1000000000 || @ < -1000000000 || (@ < 0.000001 && @ > -0.000001))') n
      where n::numeric <> 0 or pg_catalog.scale(n::numeric) > 6) then false
    else pg_catalog.octet_length(value::text) <= most
  end
$$;

-- a new supabase project opens no table by itself. the policies still decide which rows
grant select on profiles, shelves, entries to anon, authenticated;
grant insert, update on profiles, shelves to authenticated;
grant insert, update, delete on entries to authenticated;
grant execute on function public.can_view_shelf(shelves) to anon, authenticated;
