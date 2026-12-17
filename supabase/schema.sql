-- Temp Mail sync schema (run once in Supabase SQL Editor)
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#7c3aed',
  created_at timestamptz not null default now()
);
create table if not exists public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  address text not null,
  password text not null,
  provider text not null default 'mail.tm',
  folder_id uuid references public.folders(id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, address)
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  address_id uuid not null references public.addresses(id) on delete cascade,
  remote_id text not null,
  sender text not null default '',
  subject text not null default '',
  intro text not null default '',
  body_text text not null default '',
  body_html text not null default '',
  code text,
  is_read boolean not null default false,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  unique (address_id, remote_id)
);
alter table public.folders enable row level security;
alter table public.addresses enable row level security;
alter table public.messages enable row level security;
create policy "own folders" on public.folders for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own addresses" on public.addresses for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own messages" on public.messages for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Izin akses tabel untuk pengguna yang sudah login (RLS tetap membatasi
-- tiap pengguna hanya ke baris miliknya). Tanpa grant ini PostgREST
-- menjawab 403 permission denied walau policy sudah ada.
grant select, insert, update, delete on public.folders to authenticated;
grant select, insert, update, delete on public.addresses to authenticated;
grant select, insert, update, delete on public.messages to authenticated;
