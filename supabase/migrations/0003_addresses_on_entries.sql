-- A piece's address was only in works, so everybody read works: an open shelf took longer the more
-- closed ones kept the same address, and a row there said if it was here before you were. A piece
-- carries its own now, the database holds it to the one its work has, and nobody reads works at all.

alter table works add constraint works_id_and_url unique (id, canonical_url);
alter table entries add column address text;
update entries e set address = w.canonical_url from works w where w.id = e.work_id;
alter table entries
  alter column address set not null,
  add constraint entries_address_is_its_works
    foreign key (work_id, address) references works (id, canonical_url);

-- the last policy on works. with none, and nothing granted, only work_for and the check above look in it
drop policy works_read on works;
revoke all on works from anon, authenticated;

-- postgres notes what is commonest in a column, on closed shelves too, and its guess at how many there
-- are told anybody. it notes nothing of these from here on. what it had noted already stays until it is
-- thrown away, and there is no database with any
alter table entries
  alter column address set statistics 0, alter column title set statistics 0,
  alter column kind set statistics 0, alter column runtime set statistics 0,
  alter column why set statistics 0;
