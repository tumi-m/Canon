-- Where somebody had stood things in their room was known to one browser, and whoever came in found the bare room.
-- The furniture is kept with the shelf and where a piece stands with the piece, so the policies on those two decide who
-- sees any of it, as they do for the rest. The caps are bytes, of the text it is written out as.
alter table shelves add column room jsonb not null default '{}'::jsonb
  check (jsonb_typeof(room) = 'object' and octet_length(room::text) <= 16384);
alter table entries add column place jsonb not null default '{}'::jsonb
  check (jsonb_typeof(place) = 'object' and octet_length(place::text) <= 2048);
