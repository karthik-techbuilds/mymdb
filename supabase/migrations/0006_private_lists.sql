-- Your own list is private. The one exception is feedback on recommendations:
-- for a title recommended in a group you share, group-mates can see that you
-- started or finished it and how you rated it. "To watch" and "not for me"
-- stay private even then.

-- Is `title` recommended in some group that both the caller and `owner` are in?
create function public.shares_recommendation(owner uuid, title text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.recommendations r
    join public.group_members viewer on viewer.group_id = r.group_id and viewer.user_id = auth.uid()
    join public.group_members them on them.group_id = r.group_id and them.user_id = owner
    where r.title_id = title
  );
$$;
revoke execute on function public.shares_recommendation(uuid, text) from public, anon;
grant execute on function public.shares_recommendation(uuid, text) to authenticated;

drop policy "see own and group-mates' films" on public.user_films;
create policy "see own films, and group-mates' takes on recommended titles" on public.user_films
  for select to authenticated
  using (
    user_id = auth.uid()
    or (status in ('watching', 'watched') and public.shares_recommendation(user_id, title_id))
  );
