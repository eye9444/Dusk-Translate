create table public.reading_list (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('follow', 'bookmark')),
  book_key text not null check (char_length(book_key) between 1 and 180),
  title text not null check (char_length(title) between 1 and 300),
  chapter_id text not null check (char_length(chapter_id) between 1 and 500),
  position double precision not null check (position between 0 and 1),
  seen_chapters text[] not null default '{}' check (cardinality(seen_chapters) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, book_key)
);

alter table public.reading_list enable row level security;
revoke all on public.reading_list from public, anon, authenticated;
grant select, insert, update, delete on public.reading_list to authenticated;
create policy "Readers manage their own list" on public.reading_list
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
