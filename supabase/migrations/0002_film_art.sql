-- Wide backdrop image and tagline for the redesigned pick card and film sheet.
-- Existing films pick these up the next time they are opened or picked.
alter table public.films
  add column if not exists backdrop_path text,
  add column if not exists tagline text;
