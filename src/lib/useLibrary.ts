"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { MyFilm } from "@/lib/filmStatus";
import type { Film, FilmStatus } from "@/lib/types";

export type LibRec = {
  id: string;
  note: string | null;
  group_id: string;
  recommended_by: string;
  created_at: string;
  moods: string[];
  profiles: { display_name: string | null } | null;
  groups: { name: string } | null;
};

// One film with every recommendation of it you can see.
export type LibraryFilm = { film: Film; recs: LibRec[]; latest: string };

// Every film recommended in your groups (RLS limits it to groups you're in),
// optionally narrowed to one group, plus your own watch state for each.
export function useLibrary(groupId?: string | null) {
  const supabase = useMemo(() => createClient(), []);
  const [films, setFilms] = useState<LibraryFilm[] | null>(null);
  const [mine, setMine] = useState<Map<number, MyFilm>>(new Map());

  const reload = useCallback(async () => {
    let q = supabase
      .from("recommendations")
      .select("id, note, group_id, recommended_by, created_at, moods, profiles(display_name), groups(name), films(*)")
      .order("created_at", { ascending: false });
    if (groupId) q = q.eq("group_id", groupId);
    const [recs, uf] = await Promise.all([q, supabase.from("user_films").select("tmdb_id, status, reaction")]);

    const byFilm = new Map<number, LibraryFilm>();
    for (const r of (recs.data ?? []) as unknown as (LibRec & { films: Film })[]) {
      const { films: film, ...rec } = r;
      const entry = byFilm.get(film.tmdb_id) ?? { film, recs: [], latest: rec.created_at };
      entry.recs.push(rec);
      byFilm.set(film.tmdb_id, entry);
    }
    setFilms([...byFilm.values()]);
    setMine(
      new Map(
        (uf.data ?? []).map((x) => [
          x.tmdb_id as number,
          { status: x.status as FilmStatus, reaction: x.reaction as -1 | 1 | null },
        ]),
      ),
    );
  }, [groupId, supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void reload();
  }, [reload]);

  return { films, mine, reload };
}
