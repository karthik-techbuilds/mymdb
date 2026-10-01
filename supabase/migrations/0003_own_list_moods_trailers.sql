-- Personal list as a pick source, mood tags on recommendations, trailers.

-- Mood tags: a small fixed vocabulary so filters stay meaningful.
alter table public.recommendations
  add column if not exists moods text[] not null default '{}';
alter table public.recommendations
  drop constraint if exists recommendations_moods_check;
alter table public.recommendations
  add constraint recommendations_moods_check check (
    moods <@ array['feel_good', 'edge_of_seat', 'mind_bending', 'tearjerker',
                   'funny', 'family', 'slow_burn', 'comfort']::text[]
    and cardinality(moods) <= 3
  );

-- YouTube key of the film's trailer, and which version of the TMDB details a
-- row holds, so the server knows to refetch rows cached by older code.
alter table public.films
  add column if not exists trailer_key text,
  add column if not exists details_version smallint not null default 0;

-- pick_film gains a source (your groups, your own watchlist, or both) and a
-- mood filter. Old signature is dropped so PostgREST has one function to call.
drop function if exists public.pick_film(uuid, integer, text, text, integer[]);

create function public.pick_film(
  p_source      text      default 'groups',  -- 'groups' | 'list' | 'both'
  p_group       uuid      default null,      -- only narrows group recommendations
  p_max_runtime integer   default null,
  p_language    text      default null,
  p_genre       text      default null,
  p_mood        text      default null,      -- only group recommendations carry moods
  p_exclude     integer[] default '{}'
) returns integer
language sql volatile security invoker set search_path = '' as $$
  with candidates as (
    -- One row per recommendation, so films several friends recommend come up more.
    select r.tmdb_id, r.moods
    from public.recommendations r
    where p_source in ('groups', 'both')
      and (p_group is null or r.group_id = p_group)
      and r.recommended_by <> auth.uid()
    union all
    select uf.tmdb_id, '{}'::text[]
    from public.user_films uf
    where p_source in ('list', 'both')
      and uf.user_id = auth.uid()
      and uf.status = 'watchlist'
  )
  select c.tmdb_id
  from candidates c
  join public.films f on f.tmdb_id = c.tmdb_id
  where (p_max_runtime is null or f.runtime <= p_max_runtime)
    and (p_language is null or f.original_language = p_language)
    and (p_genre is null or p_genre = any (f.genres))
    and (p_mood is null or p_mood = any (c.moods))
    and not (c.tmdb_id = any (p_exclude))
    and not exists (
      select 1 from public.user_films uf
      where uf.user_id = auth.uid() and uf.tmdb_id = c.tmdb_id
        and uf.status in ('watched', 'dismissed')
    )
  order by random()
  limit 1
$$;

revoke execute on function public.pick_film(text, uuid, integer, text, text, text, integer[]) from public, anon;
grant execute on function public.pick_film(text, uuid, integer, text, text, text, integer[]) to authenticated;
