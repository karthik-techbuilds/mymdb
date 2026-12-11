-- Search by meaning: "slow, quiet romance" or "like Drishyam but lighter".
--
-- Two tables:
--   search_docs        the text we search. One doc per title (TMDB details) and one per
--                      recommendation with a note or moods (a friend's words). Kept in sync
--                      by triggers, so it is always correct even if embedding lags behind.
--   search_embeddings  one vector per doc *per embedding model*. The model key
--                      ('gemini/gemini-embedding-001@768') is part of the primary key, so
--                      several models can be stored side by side and compared, and switching
--                      model never needs a schema change. The column has no fixed dimension
--                      for the same reason. Rows are stale when their content_hash no longer
--                      matches the doc's; the app and ai/build_index.py re-embed those.
--
-- Privacy: note docs carry their group_id and are visible only to that group's members,
-- exactly like recommendations. search_titles() runs as the caller, so RLS decides what
-- can be retrieved, not application code.
--
-- No vector index yet: at this size an exact scan is fast and gives perfect recall.
-- Add an HNSW index per model (on embedding::extensions.vector(768) where model = ...)
-- if the table ever reaches tens of thousands of rows.

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------- tables

create table public.search_docs (
  doc_key           text primary key,  -- 'title:movie:123' | 'note:<recommendation id>'
  kind              text not null check (kind in ('title', 'note')),
  title_id          text not null references public.films (id) on delete cascade,
  group_id          uuid references public.groups (id) on delete cascade,
  recommendation_id uuid references public.recommendations (id) on delete cascade,
  content           text not null,
  content_hash      text generated always as (md5(content)) stored,
  fts               tsvector generated always as (to_tsvector('english', content)) stored,
  updated_at        timestamptz not null default now(),
  check ((kind = 'title') = (group_id is null and recommendation_id is null))
);
create index search_docs_title_idx on public.search_docs (title_id);
create index search_docs_fts_idx on public.search_docs using gin (fts);

create table public.search_embeddings (
  doc_key      text not null references public.search_docs (doc_key) on delete cascade,
  model        text not null,  -- '<provider>/<model>@<dims>', see src/lib/ai/embeddings.ts
  content_hash text not null,  -- hash of the text that was embedded
  embedding    extensions.vector not null,
  created_at   timestamptz not null default now(),
  primary key (doc_key, model)
);

alter table public.search_docs       enable row level security;
alter table public.search_embeddings enable row level security;

-- Read-only for signed-in people; only triggers and the server (secret key) write.
create policy "see title docs, and notes from your groups" on public.search_docs
  for select to authenticated
  using (kind = 'title' or public.is_group_member(group_id));

create policy "see embeddings of docs you can see" on public.search_embeddings
  for select to authenticated
  using (exists (select 1 from public.search_docs d where d.doc_key = search_embeddings.doc_key));

-- ------------------------------------------------------- building the text
-- What goes into a doc decides what search can find. Language codes become names
-- ("ml" means nothing to an embedding model, "Malayalam" does) and mood keys become
-- the labels people see.

create function public.search_language_name(code text) returns text
language sql immutable set search_path = '' as $$
  select case code
    when 'en' then 'English'  when 'hi' then 'Hindi'     when 'ml' then 'Malayalam' when 'ta' then 'Tamil'
    when 'te' then 'Telugu'   when 'kn' then 'Kannada'   when 'bn' then 'Bengali'   when 'mr' then 'Marathi'
    when 'pa' then 'Punjabi'  when 'gu' then 'Gujarati'  when 'ur' then 'Urdu'      when 'ja' then 'Japanese'
    when 'ko' then 'Korean'   when 'zh' then 'Chinese'   when 'cn' then 'Cantonese' when 'fr' then 'French'
    when 'es' then 'Spanish'  when 'de' then 'German'    when 'it' then 'Italian'   when 'pt' then 'Portuguese'
    when 'ru' then 'Russian'  when 'tr' then 'Turkish'   when 'th' then 'Thai'      when 'id' then 'Indonesian'
    when 'fa' then 'Persian'  when 'ar' then 'Arabic'    when 'sv' then 'Swedish'   when 'da' then 'Danish'
    when 'no' then 'Norwegian' when 'pl' then 'Polish'   when 'nl' then 'Dutch'     when 'he' then 'Hebrew'
    else code
  end
$$;

-- Must match src/lib/moods.ts.
create function public.search_mood_label(mood text) returns text
language sql immutable set search_path = '' as $$
  select case mood
    when 'feel_good' then 'Feel-good'          when 'edge_of_seat' then 'Edge-of-seat'
    when 'mind_bending' then 'Mind-bending'    when 'tearjerker' then 'Tearjerker'
    when 'funny' then 'Laugh-out-loud funny'   when 'family' then 'Family-friendly'
    when 'slow_burn' then 'Slow burn'          when 'comfort' then 'Comfort watch'
    when 'great_music' then 'Great music'      when 'romantic' then 'Romantic'
    when 'stunning_visuals' then 'Stunning visuals' when 'inspiring' then 'Inspiring'
    else replace(mood, '_', ' ')
  end
$$;

-- Rebuilds every doc for one title: its TMDB doc and one doc per recommendation that has
-- a note or moods. Only rows whose text actually changed are touched, so their
-- content_hash (and therefore their embeddings) stay valid otherwise.
create function public.refresh_search_docs(p_title_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  f    public.films;
  head text;
begin
  select * into f from public.films where id = p_title_id;
  if not found then return; end if;

  head := f.title || coalesce(' (' || f.release_year || ')', '');

  insert into public.search_docs as d (doc_key, kind, title_id, content)
  values (
    'title:' || f.id, 'title', f.id,
    concat_ws(E'\n',
      concat_ws(' · ', head,
        public.search_language_name(f.original_language) || case f.media_type when 'tv' then ' series' else ' film' end),
      case when f.original_title is not null and f.original_title <> f.title then 'Also known as: ' || f.original_title end,
      case when cardinality(f.genres) > 0 then 'Genres: ' || array_to_string(f.genres, ', ') end,
      case when f.tagline is not null then 'Tagline: ' || f.tagline end,
      f.overview))
  on conflict (doc_key) do update
    set content = excluded.content, updated_at = now()
    where d.content is distinct from excluded.content;

  insert into public.search_docs as d (doc_key, kind, title_id, group_id, recommendation_id, content)
  select
    'note:' || r.id, 'note', r.title_id, r.group_id, r.id,
    concat_ws(E'\n',
      'A friend recommends ' || head || coalesce(': ' || nullif(btrim(r.note), ''), ''),
      case when cardinality(r.moods) > 0 then
        'Moods: ' || (select string_agg(public.search_mood_label(m), ', ') from unnest(r.moods) m)
      end)
  from public.recommendations r
  where r.title_id = f.id
    and (nullif(btrim(r.note), '') is not null or cardinality(r.moods) > 0)
  on conflict (doc_key) do update
    set content = excluded.content, title_id = excluded.title_id, group_id = excluded.group_id, updated_at = now()
    where (d.content, d.title_id, d.group_id) is distinct from (excluded.content, excluded.title_id, excluded.group_id);

  -- A note or its moods were cleared.
  delete from public.search_docs d
  where d.kind = 'note' and d.title_id = f.id
    and not exists (
      select 1 from public.recommendations r
      where r.id = d.recommendation_id
        and (nullif(btrim(r.note), '') is not null or cardinality(r.moods) > 0)
    );
end $$;
revoke execute on function public.refresh_search_docs(text) from public, anon, authenticated;

create function public.search_docs_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Separate branches: films has no title_id and recommendations has no id-as-title,
  -- and PL/pgSQL rejects a reference to a field the row doesn't have.
  if tg_table_name = 'films' then
    perform public.refresh_search_docs(new.id);
  else
    perform public.refresh_search_docs(new.title_id);
    -- Moved to another title: rebuild the old one too, dropping the stale note doc.
    if tg_op = 'UPDATE' and old.title_id is distinct from new.title_id then
      perform public.refresh_search_docs(old.title_id);
    end if;
  end if;
  return null;
end $$;

create trigger films_search_docs
  after insert or update of title, original_title, release_year, original_language, genres, tagline, overview, media_type
  on public.films
  for each row execute function public.search_docs_sync();

create trigger recommendations_search_docs
  after insert or update of note, moods, title_id
  on public.recommendations
  for each row execute function public.search_docs_sync();

-- --------------------------------------------------- embedding work queue
-- Docs with no embedding for this model, or one made from older text. Server only.
create function public.search_docs_to_embed(p_model text, p_limit integer default 100)
returns table (doc_key text, content text, content_hash text)
language sql stable security definer set search_path = '' as $$
  select d.doc_key, d.content, d.content_hash
  from public.search_docs d
  left join public.search_embeddings e on e.doc_key = d.doc_key and e.model = p_model
  where e.content_hash is distinct from d.content_hash
  order by d.updated_at desc
  limit p_limit
$$;
revoke execute on function public.search_docs_to_embed(text, integer) from public, anon, authenticated;
grant execute on function public.search_docs_to_embed(text, integer) to service_role;

-- ------------------------------------------------------------ hybrid search
-- Two retrievers over the same docs, merged with Reciprocal Rank Fusion:
--   vector   nearest embeddings to the query (meaning: "quiet romance" ~ "two strangers talk all night")
--   keyword  Postgres full-text search (exact words: names, places, "Mohanlal")
-- Each retriever ranks *titles* by their best doc, then
--   score = 1/(60 + vector_rank) + 1/(60 + keyword_rank)
-- so a title near the top of either list does well, and one near the top of both does best.
-- p_mode lets evals measure each retriever on its own.
--
-- Scope: only titles recommended in your groups or on your own list (RLS on
-- recommendations and search_docs does the group check). Called with the secret key
-- (offline evals), it searches everything.
create function public.search_titles(
  p_query       text,
  p_embedding   extensions.vector default null,
  p_model       text    default null,
  p_mode        text    default 'hybrid',  -- 'hybrid' | 'vector' | 'keyword'
  p_kind        text    default null,      -- 'movie' | 'tv'
  p_language    text    default null,
  p_max_runtime integer default null,      -- films only
  p_limit       integer default 20
) returns table (
  title_id     text,
  score        double precision,
  vector_rank  integer,
  keyword_rank integer,
  similarity   double precision,  -- cosine similarity of the title's best doc, 0..1
  best_kind    text,              -- which doc matched best: 'title' or 'note'
  best_note    text               -- the friend's note when best_kind = 'note'
)
language sql stable security invoker set search_path = '' as $$
  with visible as (
    select r.title_id from public.recommendations r
    union
    select uf.title_id from public.user_films uf where uf.user_id = auth.uid()
    union
    select f.id from public.films f where auth.role() = 'service_role'
  ),
  docs as (
    select d.doc_key, d.title_id, d.kind, d.recommendation_id, d.content_hash, d.fts
    from public.search_docs d
    join visible v on v.title_id = d.title_id
    join public.films f on f.id = d.title_id
    where (p_kind is null or f.media_type = p_kind)
      and (p_language is null or f.original_language = p_language)
      and (p_max_runtime is null or f.media_type <> 'movie' or f.runtime <= p_max_runtime)
  ),
  vec_docs as (
    select d.doc_key, d.title_id, e.embedding operator(extensions.<=>) p_embedding as distance
    from docs d
    join public.search_embeddings e
      on e.doc_key = d.doc_key and e.model = p_model and e.content_hash = d.content_hash
    where p_mode in ('hybrid', 'vector') and p_embedding is not null
    order by distance
    limit 50
  ),
  vec as (
    select title_id,
           (array_agg(doc_key order by distance))[1] as doc_key,
           1 - min(distance) as similarity,
           row_number() over (order by min(distance)) as rnk
    from vec_docs group by title_id
  ),
  -- Any query word may match (OR), and docs matching more of them rank higher.
  -- websearch_to_tsquery would require every word, which a described mood rarely meets.
  q as (
    select nullif(replace(plainto_tsquery('english', p_query)::text, '&', '|'), '')::tsquery as tsq
  ),
  kw_docs as (
    select d.doc_key, d.title_id, ts_rank_cd(d.fts, q.tsq) as rank
    from docs d, q
    where p_mode in ('hybrid', 'keyword') and q.tsq is not null and d.fts @@ q.tsq
    order by rank desc
    limit 50
  ),
  kw as (
    select title_id,
           (array_agg(doc_key order by rank desc))[1] as doc_key,
           row_number() over (order by max(rank) desc) as rnk
    from kw_docs group by title_id
  ),
  fused as (
    select coalesce(v.title_id, k.title_id) as title_id,
           coalesce(1.0 / (60 + v.rnk), 0) + coalesce(1.0 / (60 + k.rnk), 0) as score,
           v.rnk::integer as vector_rank,
           k.rnk::integer as keyword_rank,
           v.similarity,
           coalesce(v.doc_key, k.doc_key) as doc_key
    from vec v full join kw k on k.title_id = v.title_id
  )
  select fu.title_id, fu.score::double precision, fu.vector_rank, fu.keyword_rank,
         fu.similarity::double precision, d.kind, r.note
  from fused fu
  join public.search_docs d on d.doc_key = fu.doc_key
  left join public.recommendations r on r.id = d.recommendation_id
  order by fu.score desc
  limit p_limit
$$;
revoke execute on function public.search_titles(text, extensions.vector, text, text, text, text, integer, integer) from public, anon;
grant execute on function public.search_titles(text, extensions.vector, text, text, text, text, integer, integer) to authenticated, service_role;

-- ------------------------------------------------------------- backfill
select public.refresh_search_docs(id) from public.films;
