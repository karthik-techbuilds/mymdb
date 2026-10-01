import type { SupabaseClient } from "@supabase/supabase-js";
import type { FilmStatus } from "./types";

export type MyFilm = { status: FilmStatus; reaction: -1 | 1 | null };

// Set (or clear, with status null) the signed-in person's state for one film.
export async function setFilmStatus(
  supabase: SupabaseClient,
  userId: string,
  titleId: string,
  status: FilmStatus | null,
  reaction: -1 | 1 | null = null,
) {
  if (status === null) {
    return supabase.from("user_films").delete().eq("user_id", userId).eq("title_id", titleId);
  }
  return supabase
    .from("user_films")
    .upsert({ user_id: userId, title_id: titleId, status, reaction, updated_at: new Date().toISOString() });
}
