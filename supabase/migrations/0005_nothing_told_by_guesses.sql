-- Postgres notes what is commonest in a column, on closed shelves and in sealed capsules too, and
-- anybody may ask for its guess at how many rows there are of something: asked letter by letter, that
-- read out a capsule's message if it was on several. From here on it notes nothing of a table that some
-- may read a part of. (Nobody may ask about works at all.) A column added to one of these later needs
-- the same; a test fails if it is not. What it had noted already stays: this is for before there is any.
do $$
declare c record;
begin
  for c in
    select a.attrelid::regclass as t, a.attname as name from pg_attribute a
     where a.attrelid in ('shelves'::regclass, 'entries'::regclass, 'notes'::regclass,
                          'invites'::regclass, 'household_members'::regclass, 'availability'::regclass)
       and a.attnum > 0 and not a.attisdropped
  loop
    execute format('alter table %s alter column %I set statistics 0', c.t, c.name);
  end loop;
end $$;

-- a new address used up a transaction number and one somebody had already did not, which whoever asked
-- could tell from the numbers on a piece of their own. now both do
create or replace function public.work_for(url text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  work uuid;
begin
  perform pg_catalog.pg_current_xact_id();
  insert into public.works (canonical_url) values (url)
    on conflict (canonical_url) do nothing returning id into work;
  if work is null then
    select w.id into work from public.works w where w.canonical_url = url;
  end if;
  return work;
end
$$;

-- 1e131071 is eight letters to send and a hundred thousand to write out, and the limits on a room were
-- checked by writing it out. how much is stored is asked first, and how big the numbers in it are
create function public.fits(value jsonb, most int) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when pg_catalog.pg_column_size(value) > most * 4 then false
    when pg_catalog.jsonb_path_exists(value,
      '$.** ? (@ > 1000000000 || @ < -1000000000 || (@ != 0 && @ < 0.000001 && @ > -0.000001))') then false
    else pg_catalog.octet_length(value::text) <= most
  end
$$;
revoke execute on function public.fits(jsonb, int) from public, anon;
grant execute on function public.fits(jsonb, int) to authenticated;

-- the same lengths as before, asked last. a theme had none
alter table shelves drop constraint shelves_room_check,
  add constraint shelves_room_check check (jsonb_typeof(room) = 'object' and fits(room, 16384));
alter table entries drop constraint entries_place_check,
  add constraint entries_place_check check (jsonb_typeof(place) = 'object' and fits(place, 2048));
alter table profiles add constraint profiles_theme_check check (jsonb_typeof(theme) = 'object' and fits(theme, 2048));
