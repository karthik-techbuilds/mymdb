-- MyMDb (formerly Reelpick): private groups that share film recommendations.
--
-- Privacy model: a person sees a group, its members and its recommendations
-- only while they belong to it. Films are a shared TMDB cache, readable by any
-- signed-in user and written only by the server (secret key bypasses RLS).
-- Watched / watchlist / reactions belong to the person, not to a group.

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(btrim(display_name)) between 1 and 40),
  created_at   timestamptz not null default now()
);

create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  invite_code text not null unique
              default substr(md5(random()::text || clock_timestamp()::text), 1, 10),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create table public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

create table public.films (
  tmdb_id              integer primary key,
  title                text not null,
  original_title       text,
  release_year         integer,
  original_language    text,
  genres               text[] not null default '{}',
  runtime              integer,
  poster_path          text,
  overview             text,
  -- India watch providers from TMDB (JustWatch data):
  -- {"link": "...", "stream": [{name, logo}], "rent": [...], "buy": [...]}
  providers_in         jsonb,
  providers_updated_at timestamptz,
  created_at           timestamptz not null default now()
);

create table public.recommendations (
  id             uuid primary key default gen_random_uuid(),
  group_id       uuid not null references public.groups (id) on delete cascade,
  tmdb_id        integer not null references public.films (tmdb_id),
  recommended_by uuid not null references public.profiles (id) on delete cascade,
  note           text check (char_length(note) <= 280),
  created_at     timestamptz not null default now(),
  unique (group_id, tmdb_id, recommended_by)
);
create index recommendations_group_idx on public.recommendations (group_id, created_at desc);
create index recommendations_film_idx on public.recommendations (tmdb_id);

create table public.user_films (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  tmdb_id    integer not null references public.films (tmdb_id),
  status     text not null check (status in ('watchlist', 'watched', 'dismissed')),
  reaction   smallint check (reaction in (-1, 1)),
  updated_at timestamptz not null default now(),
  primary key (user_id, tmdb_id)
);

-- ------------------------------------------------- profile on sign-up

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------ helpers
-- security definer so policies on group_members can call them without
-- recursing into group_members' own policy.

create function public.is_group_member(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members
    where group_id = g and user_id = auth.uid()
  )
$$;

create function public.is_group_owner(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members
    where group_id = g and user_id = auth.uid() and role = 'owner'
  )
$$;

create function public.shares_group_with(u uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.group_members a
    join public.group_members b on b.group_id = a.group_id
    where a.user_id = auth.uid() and b.user_id = u
  )
$$;

-- ---------------------------------------------------------------- RLS

alter table public.profiles        enable row level security;
alter table public.groups          enable row level security;
alter table public.group_members   enable row level security;
alter table public.films           enable row level security;
alter table public.recommendations enable row level security;
alter table public.user_films      enable row level security;

create policy "see self and group-mates" on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_group_with(id));
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- groups are created and joined only through the RPCs below
create policy "members see group" on public.groups for select to authenticated
  using (public.is_group_member(id));
create policy "owner renames group" on public.groups for update to authenticated
  using (public.is_group_owner(id)) with check (public.is_group_owner(id));
create policy "owner deletes group" on public.groups for delete to authenticated
  using (public.is_group_owner(id));

create policy "members see members" on public.group_members for select to authenticated
  using (public.is_group_member(group_id));
create policy "leave, or owner removes" on public.group_members for delete to authenticated
  using (user_id = auth.uid() or public.is_group_owner(group_id));

create policy "films are readable" on public.films for select to authenticated
  using (true);

create policy "members see recommendations" on public.recommendations for select to authenticated
  using (public.is_group_member(group_id));
create policy "members recommend" on public.recommendations for insert to authenticated
  with check (recommended_by = auth.uid() and public.is_group_member(group_id));
create policy "edit own recommendation" on public.recommendations for update to authenticated
  using (recommended_by = auth.uid())
  with check (recommended_by = auth.uid() and public.is_group_member(group_id));
create policy "delete own recommendation" on public.recommendations for delete to authenticated
  using (recommended_by = auth.uid());

-- group-mates can see what you watched and how you reacted (feedback to recommenders)
create policy "see own and group-mates' films" on public.user_films for select to authenticated
  using (user_id = auth.uid() or public.shares_group_with(user_id));
create policy "add own films" on public.user_films for insert to authenticated
  with check (user_id = auth.uid());
create policy "update own films" on public.user_films for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "delete own films" on public.user_films for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------- RPCs

create function public.create_group(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.groups (name, created_by) values (btrim(p_name), auth.uid())
    returning id into g;
  insert into public.group_members (group_id, user_id, role) values (g, auth.uid(), 'owner');
  return g;
end $$;

-- What an invitee sees before joining: the group's name and size, nothing else.
create function public.preview_invite(p_code text)
returns table (group_id uuid, name text, member_count bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, (select count(*) from public.group_members m where m.group_id = g.id)
  from public.groups g
  where g.invite_code = p_code
$$;

create function public.join_group(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into g from public.groups where invite_code = p_code;
  if g is null then raise exception 'invalid invite'; end if;
  insert into public.group_members (group_id, user_id) values (g, auth.uid())
    on conflict do nothing;
  return g;
end $$;

-- Owner can kill an invite link that leaked.
create function public.reset_invite(p_group uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_group_owner(p_group) then raise exception 'not the owner'; end if;
  update public.groups
    set invite_code = substr(md5(random()::text || clock_timestamp()::text), 1, 10)
    where id = p_group
    returning invite_code into c;
  return c;
end $$;

-- One random film for the caller from the groups they belong to (RLS does the
-- group scoping). Skips films they watched or dismissed, their own
-- recommendations, and anything in p_exclude (re-rolls). Picks a random
-- recommendation row, so a film three friends recommended is three times as
-- likely as one only one friend did.
create function public.pick_film(
  p_group       uuid    default null,
  p_max_runtime integer default null,
  p_language    text    default null,
  p_genre       text    default null,
  p_exclude     integer[] default '{}'
) returns integer
language sql volatile security invoker set search_path = '' as $$
  select r.tmdb_id
  from public.recommendations r
  join public.films f on f.tmdb_id = r.tmdb_id
  where (p_group is null or r.group_id = p_group)
    and r.recommended_by <> auth.uid()
    and (p_max_runtime is null or f.runtime <= p_max_runtime)
    and (p_language is null or f.original_language = p_language)
    and (p_genre is null or p_genre = any (f.genres))
    and not (r.tmdb_id = any (p_exclude))
    and not exists (
      select 1 from public.user_films uf
      where uf.user_id = auth.uid() and uf.tmdb_id = r.tmdb_id
        and uf.status in ('watched', 'dismissed')
    )
  order by random()
  limit 1
$$;

-- Functions are executable by PUBLIC by default; only signed-in users get these.
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_group(text)',
    'public.preview_invite(text)',
    'public.join_group(text)',
    'public.reset_invite(uuid)',
    'public.pick_film(uuid, integer, text, text, integer[])'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
