-- Songs, die man in Bachata Lab gelöscht hat, sollen aus der verknüpften Musicality-Bibliothek nicht zurückkommen.
alter table public.bachata_settings add column if not exists lib_skip text[] not null default '{}' check (cardinality(lib_skip) <= 1000);
