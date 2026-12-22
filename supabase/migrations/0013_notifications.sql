-- Phone notifications (web push): a friend recommended something, or a friend rated
-- something you recommended.
--
-- Recommendations and ratings are saved from several places (the browser, the chat agent,
-- MCP), so triggers here notice them rather than each caller. A trigger writes a row to
-- notifications, then asks the app to send it: pg_net POSTs the row ids to
-- <app_url>/api/push/send after the transaction commits. The app's address is in Vault:
--   select vault.create_secret('https://<your app>', 'app_url');
-- Until that is set, nothing is sent. The ids are random and each row is sent at most once,
-- so that route needs no shared secret.
--
-- A failure in here must never stop someone recommending or rating: the triggers catch
-- their own errors and only log a warning.

create extension if not exists pg_net with schema extensions;  -- functions live in schema net

-- ------------------------------------------------------------ devices
-- One row per browser or installed app that turned notifications on, with its choices.
create table public.push_subscriptions (
  endpoint        text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 2000),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  p256dh          text not null check (char_length(p256dh) <= 200),
  auth            text not null check (char_length(auth) <= 100),
  recommendations boolean not null default false,  -- a friend recommended something
  verdicts        boolean not null default false,  -- a friend rated my recommendation
  created_at      timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
create policy "see own devices" on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
create policy "remove own devices" on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

-- Saved through a function because a shared phone keeps its endpoint when someone else
-- signs in: the device then moves to them, which RLS alone would refuse.
create function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_recommendations boolean, p_verdicts boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.push_subscriptions as s (endpoint, user_id, p256dh, auth, recommendations, verdicts)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, p_recommendations, p_verdicts)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        recommendations = excluded.recommendations, verdicts = excluded.verdicts;
end $$;
revoke execute on function public.save_push_subscription(text, text, text, boolean, boolean) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, boolean, boolean) to authenticated;

-- ------------------------------------------------------------ outbox
-- Also the record of what someone has been told, so nothing is announced twice.
-- No policies: only the triggers and the server (secret key) use it.
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,  -- who gets it
  actor_id   uuid not null references public.profiles (id) on delete cascade,  -- who did it
  kind       text not null check (kind in ('recommendation', 'verdict')),
  title_ids  text[] not null check (cardinality(title_ids) > 0),
  note       text,      -- the friend's note, from a group the recipient is in
  reaction   smallint,  -- verdicts only
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index notifications_seen_idx on public.notifications (user_id, actor_id, kind);
alter table public.notifications enable row level security;

create function public.send_notifications(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare app_url text;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return; end if;
  select decrypted_secret into app_url from vault.decrypted_secrets where name = 'app_url';
  if app_url is null then return; end if;
  perform net.http_post(
    url := rtrim(app_url, '/') || '/api/push/send',
    body := jsonb_build_object('ids', p_ids),
    timeout_milliseconds := 15000
  );
end $$;
revoke execute on function public.send_notifications(uuid[]) from public, anon, authenticated;

-- ------------------------------------------------------------ a friend recommended something
-- Runs once per insert, not per row: sharing to three groups, or ten titles at once from
-- your list, is one notification per friend. Skips titles the friend has already seen or
-- dismissed, like Home's "New from your groups".
create function public.notify_recommendations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ids uuid[];
begin
  with news as (
    select distinct on (m.user_id, r.recommended_by, r.title_id)
      m.user_id, r.recommended_by, r.title_id, r.note
    from added r
    join public.group_members m on m.group_id = r.group_id and m.user_id <> r.recommended_by
    where exists (
        select 1 from public.push_subscriptions s where s.user_id = m.user_id and s.recommendations
      )
      and not exists (
        select 1 from public.user_films uf
        where uf.user_id = m.user_id and uf.title_id = r.title_id and uf.status in ('watched', 'dismissed')
      )
      and not exists (
        select 1 from public.notifications n
        where n.user_id = m.user_id and n.actor_id = r.recommended_by
          and n.kind = 'recommendation' and r.title_id = any (n.title_ids)
      )
    order by m.user_id, r.recommended_by, r.title_id, r.note nulls last
  ), queued as (
    insert into public.notifications (user_id, actor_id, kind, title_ids, note)
    select user_id, recommended_by, 'recommendation', array_agg(title_id),
           case when count(*) = 1 then min(note) end
    from news
    group by user_id, recommended_by
    returning id
  )
  select array_agg(id) into ids from queued;
  perform public.send_notifications(ids);
  return null;
exception when others then
  raise warning 'notify_recommendations: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.notify_recommendations() from public, anon, authenticated;

create trigger notify_recommendations after insert on public.recommendations
  referencing new table as added
  for each statement execute function public.notify_recommendations();

-- ------------------------------------------------------------ a friend rated your recommendation
-- Only with a 👍 or 👎: ticking off a shelf of already-seen titles has no rating and stays
-- quiet. Tells people who recommended the title in a group they share with the watcher,
-- which is what the user_films policy lets them see. Someone who recommended it too had
-- seen it already, so that isn't your pick landing.
create function public.notify_verdict() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ids uuid[];
begin
  with queued as (
    insert into public.notifications (user_id, actor_id, kind, title_ids, reaction)
    select distinct r.recommended_by, new.user_id, 'verdict', array[new.title_id], new.reaction
    from public.recommendations r
    join public.group_members mine on mine.group_id = r.group_id and mine.user_id = r.recommended_by
    join public.group_members theirs on theirs.group_id = r.group_id and theirs.user_id = new.user_id
    where r.title_id = new.title_id
      and r.recommended_by <> new.user_id
      and exists (
        select 1 from public.push_subscriptions s where s.user_id = r.recommended_by and s.verdicts
      )
      and not exists (
        select 1 from public.recommendations v
        join public.group_members gm on gm.group_id = v.group_id and gm.user_id = r.recommended_by
        where v.title_id = new.title_id and v.recommended_by = new.user_id
      )
      and not exists (
        select 1 from public.notifications n
        where n.user_id = r.recommended_by and n.actor_id = new.user_id
          and n.kind = 'verdict' and new.title_id = any (n.title_ids)
      )
    returning id
  )
  select array_agg(id) into ids from queued;
  perform public.send_notifications(ids);
  return null;
exception when others then
  raise warning 'notify_verdict: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.notify_verdict() from public, anon, authenticated;

create trigger notify_verdict_added after insert on public.user_films
  for each row when (new.status = 'watched' and new.reaction is not null)
  execute function public.notify_verdict();
-- Changing a rating you'd already given isn't news.
create trigger notify_verdict_changed after update on public.user_films
  for each row when (
    new.status = 'watched' and new.reaction is not null
    and not (old.status = 'watched' and old.reaction is not null)
  )
  execute function public.notify_verdict();
