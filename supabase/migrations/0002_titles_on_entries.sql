-- Anyone could read the title and address of everything people keep, on private shelves and in
-- sealed capsules too, and whoever kept an address first named it for everybody after them.
-- It goes out with the app that reads what it moves, and a row that breaks a new check stops it.

-- what a piece is called, what it is and how long it takes are said by whoever keeps it
alter table entries add column title text, add column kind text, add column runtime text;
update entries e
   set title = w.title, kind = w.kind,
       runtime = case when char_length(w.runtime) <= 20 then w.runtime end
  from works w where w.id = e.work_id;
alter table entries
  alter column title set not null,
  alter column kind set not null,
  add constraint entries_title_length check (char_length(title) between 1 and 200),
  add constraint entries_kind_known check (kind in ('youtube','film','tv','article','music','other')),
  add constraint entries_runtime_length check (char_length(runtime) <= 20);

-- which leaves works with an address and nothing anybody said about it. created_at goes
-- too: once you keep a piece you can read its row, and that said when somebody first had it
alter table works
  drop column title, drop column kind, drop column runtime, drop column created_at,
  add constraint works_url_is_web check (canonical_url ~ '^https?://'),
  -- bytes, and under what an index can hold
  add constraint works_url_length check (octet_length(canonical_url) <= 2048);
create index entries_work_id on entries (work_id);

-- a work is seen by whoever can see a piece that is it: entries' own policies decide, sealed capsules and all
drop policy works_read on works;
create policy works_read on works for select using (
  exists (select 1 from entries e where e.work_id = works.id));
-- and so is where it can be watched, which would say what it is
drop policy availability_read on availability;
create policy availability_read on availability for select using (
  exists (select 1 from entries e where e.work_id = availability.work_id));

-- an address goes in through here and no other way: found or made, and only its id comes back
drop policy works_insert on works;
create function public.work_for(url text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  work uuid;
begin
  insert into public.works (canonical_url) values (url)
    on conflict (canonical_url) do nothing returning id into work;
  if work is null then
    select w.id into work from public.works w where w.canonical_url = url;
  end if;
  return work;
end
$$;
revoke execute on function public.work_for(text) from public, anon;
grant execute on function public.work_for(text) to authenticated;

-- the site's own addresses, the same list as RESERVED in src/lib/account.ts
alter table profiles add constraint profiles_handle_not_ours check (handle not in (
  '_app','_document','_error','_next',
  'about','account','admin','api','app','auth','brands','callback','canon','help','home',
  'login','logout','me','new','room','settings','signin','signout','signup','support',
  'welcome','www'));