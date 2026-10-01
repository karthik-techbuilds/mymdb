-- Rewatches: let pick_film choose titles the caller has already watched.
--   p_rewatch 'no'   (default) only titles they haven't seen
--             'also' seen titles can come up too
--             'only' only seen titles
-- Disliked (👎) titles never come back; liked (👍) ones are twice as likely.
-- The new parameter has a default, so callers that don't pass it keep working.

begin;

drop function if exists public.pick_film(text, text, uuid, integer, integer, text, text, text, text[]);

create function public.pick_film(
  p_source      text    default 'groups',  -- 'groups' | 'list' | 'both'
  p_kind        text    default null,      -- 'movie' | 'tv' | null for either
  p_group       uuid    default null,      -- only narrows group recommendations
  p_max_runtime integer default null,
  p_max_seasons integer default null,
  p_language    text    default null,
  p_genre       text    default null,
  p_mood        text    default null,      -- only group recommendations carry moods
  p_exclude     text[]  default '{}',
  p_rewatch     text    default 'no'       -- 'no' | 'also' | 'only'
) returns text
language sql volatile security invoker set search_path = '' as $$
  with candidates as (
    -- One row per recommender, so titles more people vouch for come up more.
    select r.title_id, r.moods
    from public.recommendations r
    where p_rewatch <> 'only'
      and p_source in ('groups', 'both')
      and (p_group is null or r.group_id = p_group)
      and r.recommended_by <> auth.uid()
    union all
    select uf.title_id, '{}'::text[]
    from public.user_films uf
    where p_rewatch <> 'only'
      and p_source in ('list', 'both')
      and uf.user_id = auth.uid()
      and uf.status = 'watchlist'
    union all
    -- Seen titles, liked ones counted twice.
    select uf.title_id, '{}'::text[]
    from public.user_films uf
    cross join generate_series(1, case when uf.reaction = 1 then 2 else 1 end)
    where p_rewatch in ('also', 'only')
      and uf.user_id = auth.uid()
      and uf.status = 'watched'
      and uf.reaction is distinct from -1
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
        and (uf.status in ('dismissed', 'watching')
             or (uf.status = 'watched' and (p_rewatch = 'no' or uf.reaction = -1)))
    )
  order by random()
  limit 1
$$;

revoke execute on function public.pick_film(text, text, uuid, integer, integer, text, text, text, text[], text) from public, anon;
grant execute on function public.pick_film(text, text, uuid, integer, integer, text, text, text, text[], text) to authenticated;

commit;
