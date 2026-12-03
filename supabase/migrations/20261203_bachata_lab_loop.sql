-- Übungsschleife pro Figur (Start/Ende in Sekunden im Video)
alter table public.bachata_tutorials
  add column if not exists loop_start real check (loop_start is null or loop_start >= 0),
  add column if not exists loop_end real check (loop_end is null or loop_end >= 0);
