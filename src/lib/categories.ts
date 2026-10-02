import type { Film } from "./types";

// Library categories. TMDB has no "anime" label, so anime = animated and originally Japanese;
// other animation (Pixar, Indian animation…) is "Animation". Films and Series include those too.
export const CATEGORIES = [
  { value: "movie", label: "Films" },
  { value: "tv", label: "Series" },
  { value: "anime", label: "Anime" },
  { value: "animation", label: "Animation" },
  { value: "documentary", label: "Documentaries" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];

type F = Pick<Film, "media_type" | "genres" | "original_language">;
const animated = (f: F) => f.genres.includes("Animation");

export function inCategory(f: F, c: Category) {
  switch (c) {
    case "movie":
    case "tv":
      return f.media_type === c;
    case "anime":
      return animated(f) && f.original_language === "ja";
    case "animation":
      return animated(f) && f.original_language !== "ja";
    case "documentary":
      return f.genres.includes("Documentary");
  }
}
