"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cacheGet, cacheSet } from "@/lib/clientCache";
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

// A title on your own list (anything you've marked, except "not for me").
export type ListEntry = MyFilm & { film: Film; updated_at: string };

// Every film recommended in your groups (RLS limits it to groups you're in),
// optionally narrowed to one group, plus your own watch state for each and
// your own list.
export function useLibrary(groupId?: string | null) {
  const supabase = useMemo(() => createClient(), []);
  const key = `library:${groupId ?? ""}`;
  type Data = { films: LibraryFilm[]; mine: Map<string, MyFilm>; list: ListEntry[] };
  const cached = cacheGet<Data>(key);
  const [films, setFilms] = useState<LibraryFilm[] | null>(cached?.films ?? null);
  const [mine, setMine] = useState<Map<string, MyFilm>>(cached?.mine ?? new Map());
  const [list, setList] = useState<ListEntry[] | null>(cached?.list ?? null);

  const reload = useCallback(async () => {
    let q = supabase
      .from("recommendations")
      .select("id, note, group_id, recommended_by, created_at, moods, profiles(display_name), groups(name), films(*)")
      .order("created_at", { ascending: false });
    if (groupId) q = q.eq("group_id", groupId);
    // Read on the device, so the queries below don't wait on the auth server.
    const { data: auth } = await supabase.auth.getClaims();
    // Group-mates' rows are readable too (for "how your picks landed"), so filter to yours.
    const [recs, uf] = await Promise.all([
      q,
      supabase
        .from("user_films")
        .select("title_id, status, reaction, updated_at, films(*)")
        .eq("user_id", auth?.claims.sub ?? "")
        .order("updated_at", { ascending: false }),
    ]);

    const byFilm = new Map<string, LibraryFilm>();
    for (const r of (recs.data ?? []) as unknown as (LibRec & { films: Film })[]) {
      const { films: film, ...rec } = r;
      const entry = byFilm.get(film.id) ?? { film, recs: [], latest: rec.created_at };
      entry.recs.push(rec);
      byFilm.set(film.id, entry);
    }
    type Row = { title_id: string; status: FilmStatus; reaction: -1 | 1 | null; updated_at: string; films: Film };
    const rows = (uf.data ?? []) as unknown as Row[];
    const next: Data = {
      films: [...byFilm.values()],
      mine: new Map(rows.map((x) => [x.title_id, { status: x.status, reaction: x.reaction }])),
      list: rows
        .filter((x) => x.status !== "dismissed" && x.films)
        .map((x) => ({ status: x.status, reaction: x.reaction, updated_at: x.updated_at, film: x.films })),
    };
    cacheSet(key, next);
    setFilms(next.films);
    setMine(next.mine);
    setList(next.list);
  }, [groupId, key, supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void reload();
  }, [reload]);

  return { films, mine, list, reload };
}
