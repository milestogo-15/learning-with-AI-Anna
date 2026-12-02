-- Additive migration for the existing AI Anna Supabase project.
begin;

create table if not exists public.curriculum_phrases (
  id text primary key, lesson integer not null check (lesson between 1 and 10),
  display_order integer not null unique check (display_order between 1 and 50),
  kannada text not null, roman text not null, english text not null, usage text not null,
  breakdown jsonb not null check (jsonb_typeof(breakdown) = 'array'), review_status text not null
);
create table if not exists public.curriculum_numbers (
  id text primary key, numeral integer not null unique check (numeral between 1 and 100),
  group_id text not null check (group_id in ('one-ten', 'teens', 'tens', 'compound')),
  kannada text not null, roman text not null, alar jsonb, supporting jsonb not null, review_status text not null
);
create table if not exists public.curriculum_decks (
  id text primary key, display_order integer not null unique check (display_order between 1 and 5), title text not null
);
create table if not exists public.curriculum_flashcards (
  id text primary key, deck_id text not null references public.curriculum_decks(id),
  display_order integer not null check (display_order between 1 and 50), headword text not null unique,
  roman text not null, english text not null, alar jsonb not null, example jsonb not null,
  review_status text not null, unique (deck_id, display_order)
);

create table if not exists public.anna_learner_progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module text not null check (module in ('phrases', 'numbers', 'flashcards', 'assessment')),
  content_id text not null check (length(content_id) between 1 and 80),
  state jsonb not null check (jsonb_typeof(state) = 'object' and pg_column_size(state) <= 20000),
  updated_at timestamptz not null default now(), primary key (user_id, module, content_id)
);

alter table public.curriculum_phrases enable row level security;
alter table public.curriculum_numbers enable row level security;
alter table public.curriculum_decks enable row level security;
alter table public.curriculum_flashcards enable row level security;

do $$ declare target text;
begin
  foreach target in array array['curriculum_phrases', 'curriculum_numbers', 'curriculum_decks', 'curriculum_flashcards'] loop
    execute format('revoke all on table public.%I from anon, authenticated', target);
    execute format('grant select on table public.%I to anon, authenticated', target);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = target and policyname = 'anna_curriculum_read') then
      execute format('create policy anna_curriculum_read on public.%I for select to anon, authenticated using (true)', target);
    end if;
  end loop;
end $$;

alter table public.anna_learner_progress enable row level security;
revoke all on table public.anna_learner_progress from anon, authenticated;
grant select, insert, update on table public.anna_learner_progress to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='anna_learner_progress' and policyname='anna_owner_read') then
    create policy anna_owner_read on public.anna_learner_progress for select to authenticated using ((select auth.uid()) = user_id);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='anna_learner_progress' and policyname='anna_owner_insert') then
    create policy anna_owner_insert on public.anna_learner_progress for insert to authenticated with check ((select auth.uid()) = user_id);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='anna_learner_progress' and policyname='anna_owner_update') then
    create policy anna_owner_update on public.anna_learner_progress for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;

commit;
