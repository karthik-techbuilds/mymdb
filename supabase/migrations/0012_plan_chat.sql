-- "Plan tonight" chat in the app (src/lib/ai/agent/, /api/ai/plan).
--
-- Three parts:
--   langgraph.*        LangGraph's checkpointer tables: the full agent state after every
--                      step, so a conversation survives between requests and can pause for
--                      "add it to my list?" and resume later. Private schema: the public API
--                      doesn't expose it, and only the server reaches it (direct DB connection).
--   agent_threads      who owns which conversation. The server checks this before loading
--                      a thread, because the checkpointer itself has no notion of users.
--   agent_runs         one row per question: model, tool calls, tokens, cost, latency. For
--                      the daily limit, debugging and evals.

-- ------------------------------------------------------------ checkpointer
-- Same tables as @langchain/langgraph-checkpoint-postgres creates in setup() (its
-- migrations 0-5), created here so schema changes go through the migration pipeline and
-- the app never runs DDL. If a package upgrade adds a checkpointer migration, add it in a
-- new migration file and insert its number into checkpoint_migrations.
create schema if not exists langgraph;

create table langgraph.checkpoint_migrations (v integer primary key);

create table langgraph.checkpoints (
  thread_id            text not null,
  checkpoint_ns        text not null default '',
  checkpoint_id        text not null,
  parent_checkpoint_id text,
  type                 text,
  checkpoint           jsonb not null,
  metadata             jsonb not null default '{}',
  primary key (thread_id, checkpoint_ns, checkpoint_id)
);

create table langgraph.checkpoint_blobs (
  thread_id     text not null,
  checkpoint_ns text not null default '',
  channel       text not null,
  version       text not null,
  type          text not null,
  blob          bytea,
  primary key (thread_id, checkpoint_ns, channel, version)
);

create table langgraph.checkpoint_writes (
  thread_id     text not null,
  checkpoint_ns text not null default '',
  checkpoint_id text not null,
  task_id       text not null,
  idx           integer not null,
  channel       text not null,
  type          text,
  blob          bytea not null,
  task_path     text not null default '',
  primary key (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);

insert into langgraph.checkpoint_migrations (v) values (0), (1), (2), (3), (4), (5);

-- Nobody but the owner (the server's direct connection) touches these.
revoke all on schema langgraph from public, anon, authenticated;
alter table langgraph.checkpoint_migrations enable row level security;
alter table langgraph.checkpoints enable row level security;
alter table langgraph.checkpoint_blobs enable row level security;
alter table langgraph.checkpoint_writes enable row level security;

-- ------------------------------------------------------------ threads
create table public.agent_threads (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title      text check (char_length(title) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agent_threads_user_idx on public.agent_threads (user_id, updated_at desc);

alter table public.agent_threads enable row level security;
create policy "own threads" on public.agent_threads for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Deleting a thread (or the person) removes its checkpoints too.
create function public.agent_threads_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from langgraph.checkpoint_writes where thread_id = old.id::text;
  delete from langgraph.checkpoint_blobs where thread_id = old.id::text;
  delete from langgraph.checkpoints where thread_id = old.id::text;
  return old;
end $$;
revoke execute on function public.agent_threads_cleanup() from public, anon, authenticated;

create trigger agent_threads_cleanup after delete on public.agent_threads
  for each row execute function public.agent_threads_cleanup();

-- ------------------------------------------------------------ runs
create table public.agent_runs (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  thread_id     uuid references public.agent_threads (id) on delete set null,
  model         text not null,
  prompt_version integer not null,
  question      text,                -- null when the turn was an approval answer
  answer        text,
  tool_calls    jsonb not null default '[]',  -- [{tool, args, approved}]
  steps         integer not null default 0,
  input_tokens  integer,
  output_tokens integer,
  cost_usd      numeric(10, 6),
  latency_ms    integer,
  error         text,
  created_at    timestamptz not null default now()
);
create index agent_runs_user_idx on public.agent_runs (user_id, created_at desc);

alter table public.agent_runs enable row level security;
create policy "own runs: read" on public.agent_runs for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own runs: add" on public.agent_runs for insert to authenticated
  with check (user_id = (select auth.uid()));
