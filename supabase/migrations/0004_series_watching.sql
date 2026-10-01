-- Series alongside films, a "watching" state, and one id per title.
--
-- TMDB numbers films and series separately (film 1399 and series 1399 are
-- different titles), so titles are now keyed by 'movie:<tmdb id>' or
-- 'tv:<tmdb id>'. Existing rows are all films and are converted in place.

begin;

drop function if exists public.pick_film(text, uuid, integer, text, text, text, integer[]);

-- films: new text key, media type and series fields
alter table public.films
  add column id text,
  add column media_type text not null default 'movie' check (media_type in ('movie', 'tv')),
  add column seasons integer,   -- series only
  add column episodes integer;  -- series only
update public.films set id = 'movie:' || tmdb_id;
comment on column public.films.runtime is 'Minutes; typical episode length for series.';
comment on column public.films.release_year is 'First air year for series.';

-- recommendations / user_films: point at the new key
alter table public.recommendations add column title_id text;
update public.recommendations set title_id = 'movie:' || tmdb_id;
alter table public.user_films add column title_id text;
update public.user_films set title_id = 'movie:' || tmdb_id;

alter table public.recommendations drop constraint recommendations_tmdb_id_fkey;
alter table public.recommendations drop constraint recommendations_group_id_tmdb_id_recommended_by_key;
alter table public.user_films drop constraint user_films_tmdb_id_fkey;
alter table public.user_films drop constraint user_films_pkey;
alter table public.films drop constraint films_pkey;

alter table public.films
  alter column id set not null,
  add primary key (id),
  add constraint films_id_matches check (id = media_type || ':' || tmdb_id),
  add constraint films_media_tmdb_key unique (media_type, tmdb_id);

alter table public.recommendations
  alter column title_id set not null,
  add constraint recommendations_title_id_fkey foreign key (title_id) references public.films (id),
  add constraint recommendations_group_title_person_key unique (group_id, title_id, recommended_by),
  drop column tmdb_id;
create index recommendations_title_idx on public.recommendations (title_id);

alter table public.user_films
  alter column title_id set not null,
  add constraint user_films_title_id_fkey foreign key (title_id) references public.films (id),
  add primary key (user_id, title_id),
  drop column tmdb_id;

-- "watching": started but not finished (mostly series)
alter table public.user_films drop constraint user_films_status_check;
alter table public.user_films add constraint user_films_status_check
  check (status in ('watchlist', 'watching', 'watched', 'dismissed'));

-- One random title for the caller. Sources: their groups' recommendations
-- (one row per recommender, so titles more people vouch for come up more),
-- their own watchlist, or both. Skips anything they've watched, dismissed or
-- are already watching, their own recommendations, and p_exclude (re-rolls).
-- p_max_runtime only limits films; p_max_seasons only limits series.
create function public.pick_film(
  p_source      text    default 'groups',  -- 'groups' | 'list' | 'both'
  p_kind        text    default null,      -- 'movie' | 'tv' | null for either
  p_group       uuid    default null,      -- only narrows group recommendations
  p_max_runtime integer default null,
  p_max_seasons integer default null,
  p_language    text    default null,
  p_genre       text    default null,
  p_mood        text    default null,      -- only group recommendations carry moods
  p_exclude     text[]  default '{}'
) returns text
language sql volatile security invoker set search_path = '' as $$
  with candidates as (
    select r.title_id, r.moods
    from public.recommendations r
    where p_source in ('groups', 'both')
      and (p_group is null or r.group_id = p_group)
      and r.recommended_by <> auth.uid()
    union all
    select uf.title_id, '{}'::text[]
    from public.user_films uf
    where p_source in ('list', 'both')
      and uf.user_id = auth.uid()
      and uf.status = 'watchlist'
  )
  select c.title_id
  from candidates c
  join public.films f on f.id = c.title_id
  where (p_kind is null or f.media_type = p_kind)
    and (p_max_runtime is null or f.media_type <> 'movie' or f.runtime <= p_max_runtime)
    and (p_max_seasons is null or f.media_type <> 'tv' or f.seasons <= p_max_seasons)
    and (p_language is null or f.original_language = p_language)
    and (p_genre is null or p_genre = any (f.genres))
    and (p_mood is null or p_mood = any (c.moods))
    and not (c.title_id = any (p_exclude))
    and not exists (
      select 1 from public.user_films uf
      where uf.user_id = auth.uid() and uf.title_id = c.title_id
        and uf.status in ('watched', 'dismissed', 'watching')
    )
  order by random()
  limit 1
$$;

revoke execute on function public.pick_film(text, text, uuid, integer, integer, text, text, text, text[]) from public, anon;
grant execute on function public.pick_film(text, text, uuid, integer, integer, text, text, text, text[]) to authenticated;

commit;
