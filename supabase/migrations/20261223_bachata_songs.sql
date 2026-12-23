-- Songs der Musik-Ansicht im eigenen Konto: Analyse (Rhythmus, Songteile, Counts) in der Tabelle, Audio im privaten Speicher.
-- Alles per Row Level Security nach Konto getrennt; berührt nichts Bestehendes.
create table if not exists public.bachata_songs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  title text not null check (char_length(title) between 1 and 200),
  artist text not null default '' check (char_length(artist) <= 200),
  bpm real not null default 0,
  duration real not null default 0,
  partial boolean not null default false,          -- nur Ausschnitt (30-s-Hörprobe)
  cover text,
  data jsonb not null check (octet_length(data::text) <= 2000000),
  audio_path text,                                  -- Datei im Speicher bachata-audio
  audio_bytes bigint not null default 0 check (audio_bytes >= 0),
  stems_code text,                                  -- KI-Einzelspuren liegen in der bisherigen Musicality-Bibliothek unter diesem Code
  edited bigint not null default 0,                 -- letzte Änderung auf einem Gerät (ms): der neuere Stand gewinnt
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create table if not exists public.bachata_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  lib_code text check (char_length(lib_code) between 10 and 64),   -- verknüpfte Musicality-Bibliothek
  updated_at timestamptz not null default now()
);

drop trigger if exists bachata_songs_touch on public.bachata_songs;
create trigger bachata_songs_touch before update on public.bachata_songs for each row execute function public.bachata_touch_updated_at();
drop trigger if exists bachata_settings_touch on public.bachata_settings;
create trigger bachata_settings_touch before update on public.bachata_settings for each row execute function public.bachata_touch_updated_at();

alter table public.bachata_songs enable row level security;
alter table public.bachata_settings enable row level security;
drop policy if exists "bachata_songs_own" on public.bachata_songs;
create policy "bachata_songs_own" on public.bachata_songs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "bachata_settings_own" on public.bachata_settings;
create policy "bachata_settings_own" on public.bachata_settings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.bachata_songs, public.bachata_settings from anon;
grant select, insert, update, delete on public.bachata_songs, public.bachata_settings to authenticated;

-- Privater Speicher für Song-Audio (max. 30 MB je Datei), Ordner = Konto-ID
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bachata-audio', 'bachata-audio', false, 31457280, array['audio/*', 'video/mp4'])
on conflict (id) do nothing;
drop policy if exists "bachata_audio_select_own" on storage.objects;
drop policy if exists "bachata_audio_insert_own" on storage.objects;
drop policy if exists "bachata_audio_update_own" on storage.objects;
drop policy if exists "bachata_audio_delete_own" on storage.objects;
create policy "bachata_audio_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'bachata-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "bachata_audio_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'bachata-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "bachata_audio_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'bachata-audio' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'bachata-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "bachata_audio_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'bachata-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
