-- Übungsprotokoll: ein Eintrag pro "Geübt", Grundlage für Serie (Tage in Folge) und Wochenüberblick
create table if not exists public.bachata_practice (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tutorial_id uuid references public.bachata_tutorials(id) on delete set null,
  practiced_at timestamptz not null default now()
);
create index if not exists bachata_practice_user_time_idx on public.bachata_practice (user_id, practiced_at desc);
create index if not exists bachata_practice_tutorial_idx on public.bachata_practice (tutorial_id);
alter table public.bachata_practice enable row level security;
drop policy if exists "bachata_practice_select_own" on public.bachata_practice;
drop policy if exists "bachata_practice_insert_own" on public.bachata_practice;
drop policy if exists "bachata_practice_delete_own" on public.bachata_practice;
create policy "bachata_practice_select_own" on public.bachata_practice for select to authenticated using ((select auth.uid()) = user_id);
create policy "bachata_practice_insert_own" on public.bachata_practice for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "bachata_practice_delete_own" on public.bachata_practice for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.bachata_practice from anon;
grant select, insert, delete on public.bachata_practice to authenticated;
-- Startwerte aus dem bisher bekannten letzten Übungsdatum je Figur
insert into public.bachata_practice (user_id, tutorial_id, practiced_at)
select t.user_id, t.id, t.last_practiced from public.bachata_tutorials t
where t.last_practiced is not null and not t.example
  and not exists (select 1 from public.bachata_practice p where p.tutorial_id = t.id);
