-- birthdaywish.ai: run this once in the Supabase SQL editor.
-- Visitors (the anon key) can only INSERT. They cannot read, change or delete anything.
-- You read orders and photos from the Supabase dashboard (or with the service role on your server).

create table if not exists public.orders (
  id              uuid primary key,
  created_at      timestamptz not null default now(),
  status          text not null default 'new',
  recipient       text not null,
  recipient_group text not null check (recipient_group in ('child','adult')),
  recipient_name  text not null check (char_length(recipient_name) between 1 and 40),
  from_name       text check (char_length(from_name) <= 40),
  note            text check (char_length(note) <= 160),
  email           text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  answers         jsonb not null default '{}'::jsonb,
  photo_paths     text[] not null default '{}' check (cardinality(photo_paths) <= 4),
  consent         boolean not null check (consent)
);

alter table public.orders enable row level security;

revoke all on public.orders from anon, authenticated;
grant insert on public.orders to anon;

drop policy if exists "visitors can place an order" on public.orders;
create policy "visitors can place an order"
  on public.orders for insert to anon
  with check (status = 'new');

-- Private bucket for the photos: 8 MB per file, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 8388608, array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "visitors can upload order photos" on storage.objects;
create policy "visitors can upload order photos"
  on storage.objects for insert to anon
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );
