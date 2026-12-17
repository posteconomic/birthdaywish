-- birthdaywish.ai pipeline: paid state, previews, job queue.
-- Visitors (anon) may insert ONLY the brief columns. Everything else is written by the server (service role).

alter table public.orders
  add column if not exists access_token     uuid not null default gen_random_uuid(),
  add column if not exists updated_at       timestamptz not null default now(),
  add column if not exists paid_at          timestamptz,
  add column if not exists stripe_session_id text unique,
  add column if not exists plan_seconds     int,
  add column if not exists addons           text[] not null default '{}',
  add column if not exists amount_total     int,
  add column if not exists preview          jsonb,
  add column if not exists movie            jsonb,
  add column if not exists movie_path       text,
  add column if not exists error            text;

create unique index if not exists orders_access_token_key on public.orders (access_token);
create index if not exists orders_status_idx on public.orders (status, created_at);

-- Lock the anon insert down to the brief columns only.
revoke insert on public.orders from anon;
grant insert (id, recipient, recipient_group, recipient_name, from_name, note, email, answers, photo_paths, consent)
  on public.orders to anon;

create table if not exists public.jobs (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete cascade,
  kind        text not null check (kind in ('preview','script','scene','stitch')),
  seq         int  not null default 0,
  status      text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts    int  not null default 0,
  polls       int  not null default 0,
  provider_id text,
  payload     jsonb not null default '{}'::jsonb,
  note        text,
  run_after   timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (order_id, kind, seq)
);
create index if not exists jobs_due_idx on public.jobs (status, run_after);

alter table public.jobs enable row level security;
revoke all on public.jobs from anon, authenticated;

-- Private buckets for generated files (server only, served through signed URLs).
insert into storage.buckets (id, name, public, file_size_limit)
values ('previews','previews',false,10485760), ('movies','movies',false,524288000)
on conflict (id) do update set public = false;
