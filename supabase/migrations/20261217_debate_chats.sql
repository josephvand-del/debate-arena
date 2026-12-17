-- Debate Arena saved chats (private, per-user). Run once in Supabase SQL Editor.
create table if not exists public.debate_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default 'Untitled debate',
  topic text not null default '',
  transcript jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.debate_chats enable row level security;
-- Explicit grants (new public tables get none automatically) + own-rows-only RLS.
grant select, insert, update, delete on public.debate_chats to authenticated;
drop policy if exists "own chats" on public.debate_chats;
create policy "own chats" on public.debate_chats
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
