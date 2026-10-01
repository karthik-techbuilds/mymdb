// Must match recommendations_moods_check (latest in migration 0007).
export const MOODS = [
  { value: "feel_good", label: "Feel-good" },
  { value: "edge_of_seat", label: "Edge-of-seat" },
  { value: "mind_bending", label: "Mind-bending" },
  { value: "tearjerker", label: "Tearjerker" },
  { value: "funny", label: "Laugh-out-loud" },
  { value: "family", label: "Family-friendly" },
  { value: "slow_burn", label: "Slow burn" },
  { value: "comfort", label: "Comfort watch" },
  { value: "great_music", label: "Great music" },
  { value: "romantic", label: "Romantic" },
  { value: "stunning_visuals", label: "Stunning visuals" },
  { value: "inspiring", label: "Inspiring" },
] as const;

export type Mood = (typeof MOODS)[number]["value"];
export const MAX_MOODS = 5;

export const moodLabel = (m: string) => MOODS.find((x) => x.value === m)?.label ?? m;
