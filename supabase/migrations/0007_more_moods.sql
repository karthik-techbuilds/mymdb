-- More mood tags (great music, romantic, stunning visuals, inspiring) and up to 5 per recommendation.
-- Must match src/lib/moods.ts.
alter table public.recommendations drop constraint if exists recommendations_moods_check;
alter table public.recommendations
  add constraint recommendations_moods_check check (
    moods <@ array['feel_good', 'edge_of_seat', 'mind_bending', 'tearjerker', 'funny', 'family', 'slow_burn',
                   'comfort', 'great_music', 'romantic', 'stunning_visuals', 'inspiring']::text[]
    and cardinality(moods) <= 5
  );
