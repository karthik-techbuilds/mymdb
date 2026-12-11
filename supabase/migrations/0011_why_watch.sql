-- "Why watch this?": a short, personal case for one title, written by an LLM from
-- sources the reader is allowed to see, with every reason citing its sources.
--
-- why_watch_sources()  the retrieval step: everything relevant to this title *for this
--                      person*, under their own RLS. Friends' notes and verdicts come
--                      only from groups they share; "you liked something similar" uses
--                      the stage 1 embeddings.
-- why_watch_answers    one cached answer per person and title, stored with the exact
--                      sources and prompt version it was made from. It is both the
--                      cache (same sources + model + prompt = reuse) and the log that
--                      ai/judge_why.py evaluates offline.

create function public.why_watch_sources(p_title_id text, p_model text default null)
returns table (kind text, label text, content text, similarity double precision)
language sql stable security invoker set search_path = '' as $$
  -- What TMDB says.
  select 'tmdb', 'TMDB', d.content, null::double precision
  from public.search_docs d
  where d.doc_key = 'title:' || p_title_id

  union all
  -- Notes from groups you're in (RLS on recommendations).
  select 'note',
         case when r.recommended_by = auth.uid() then 'Your note'
              else coalesce(p.display_name, 'A friend') || '''s note' end || ' in ' || g.name,
         concat_ws(E'\n', nullif(btrim(r.note), ''),
           case when cardinality(r.moods) > 0 then
             'Moods: ' || (select string_agg(public.search_mood_label(m), ', ') from unnest(r.moods) m)
           end),
         null
  from public.recommendations r
  left join public.profiles p on p.id = r.recommended_by
  left join public.groups g on g.id = r.group_id
  where r.title_id = p_title_id
    and (nullif(btrim(r.note), '') is not null or cardinality(r.moods) > 0)

  union all
  -- Group-mates who watched it and said how it landed (RLS from migration 0006).
  select 'verdict', coalesce(p.display_name, 'A friend') || '''s verdict',
         coalesce(p.display_name, 'A friend') ||
           case uf.reaction when 1 then ' watched it and liked it' else ' watched it and did not like it' end,
         null
  from public.user_films uf
  left join public.profiles p on p.id = uf.user_id
  where uf.title_id = p_title_id and uf.user_id <> auth.uid() and uf.reaction is not null

  union all
  -- Up to 3 titles you liked that are closest in meaning to this one.
  select * from (
    select 'liked_similar', 'You liked ' || f.title, d.content,
           1 - (e.embedding operator(extensions.<=>) this.embedding)
    from public.user_films uf
    join public.films f on f.id = uf.title_id
    join public.search_docs d on d.doc_key = 'title:' || uf.title_id
    join public.search_embeddings e on e.doc_key = d.doc_key and e.model = p_model
    cross join (
      select e2.embedding from public.search_embeddings e2
      where e2.doc_key = 'title:' || p_title_id and e2.model = p_model
    ) this
    where uf.user_id = auth.uid() and uf.reaction = 1 and uf.title_id <> p_title_id
    order by e.embedding operator(extensions.<=>) this.embedding
    limit 3
  ) liked
$$;
revoke execute on function public.why_watch_sources(text, text) from public, anon;
grant execute on function public.why_watch_sources(text, text) to authenticated, service_role;

create table public.why_watch_answers (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  title_id       text not null references public.films (id) on delete cascade,
  model          text not null,   -- '<provider>/<model>', see src/lib/ai/llm.ts
  prompt_version integer not null,
  sources_hash   text not null,   -- md5 of the sources below; a change means regenerate
  sources        jsonb not null,  -- [{id, kind, label, content, similarity}] exactly as sent
  answer         jsonb not null,  -- {verdict, reasons: [{text, sources}], watch_out}
  dropped        integer not null default 0,  -- reasons removed for citing no real source
  input_tokens   integer,
  output_tokens  integer,
  latency_ms     integer,
  created_at     timestamptz not null default now(),
  primary key (user_id, title_id)
);

alter table public.why_watch_answers enable row level security;
-- Answers quote notes only their reader may see, so each person reads and writes their own.
create policy "own answers" on public.why_watch_answers for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
