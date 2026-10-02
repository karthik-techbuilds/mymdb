-- IMDb id for a "View on IMDb" link. Filled on the next refresh of each title (DETAILS_VERSION 3).
alter table public.films add column if not exists imdb_id text;
