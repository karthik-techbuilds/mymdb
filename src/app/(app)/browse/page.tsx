"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { languageName } from "@/lib/format";
import { moodLabel } from "@/lib/moods";
import { useLibrary, type LibraryFilm } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import { FilmSheet } from "@/components/FilmSheet";
import { PosterTile } from "@/components/PosterTile";
import { Shelf } from "@/components/Shelf";

type View = "language" | "genre" | "mood" | "recent";
const VIEWS: { value: View; label: string }[] = [
  { value: "language", label: "Languages" },
  { value: "genre", label: "Genres" },
  { value: "mood", label: "Moods" },
  { value: "recent", label: "Recent" },
];

// Bucket films into shelves, biggest shelf first. A film can sit on several genre shelves.
function shelves(films: LibraryFilm[], keys: (f: LibraryFilm) => string[]) {
  const map = new Map<string, LibraryFilm[]>();
  for (const f of films) for (const k of keys(f)) map.set(k, [...(map.get(k) ?? []), f]);
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

function Browse() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const groupId = params.get("group");
  const view = (params.get("view") as View) ?? "language";

  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine, reload } = useLibrary(groupId);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [hideSeen, setHideSeen] = useState(false);
  const [kind, setKind] = useState<"movie" | "tv" | null>(null);
  const [open, setOpen] = useState<LibraryFilm | null>(null);

  useEffect(() => {
    supabase
      .from("groups")
      .select("id, name")
      .order("name")
      .then(({ data }) => setGroups(data ?? []));
  }, [supabase]);

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next}`, { scroll: false });
  }

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (films ?? []).filter(
      (f) =>
        (!hideSeen || mine.get(f.film.id)?.status !== "watched") &&
        (!kind || f.film.media_type === kind) &&
        (!term ||
          f.film.title.toLowerCase().includes(term) ||
          f.film.original_title?.toLowerCase().includes(term)),
    );
  }, [films, mine, q, hideSeen, kind]);

  const rows = useMemo(() => {
    if (view === "language") return shelves(visible, (f) => [languageName(f.film.original_language)]);
    if (view === "genre") return shelves(visible, (f) => (f.film.genres.length ? f.film.genres : ["Other"]));
    if (view === "mood") return shelves(visible, (f) => [...new Set(f.recs.flatMap((r) => r.moods ?? []))].map(moodLabel));
    return [];
  }, [visible, view]);

  const tile = (f: LibraryFilm) => (
    <PosterTile
      key={f.film.id}
      film={f.film}
      count={f.recs.length}
      mine={mine.get(f.film.id)}
      onOpen={() => setOpen(f)}
    />
  );

  return (
    <section>
      <p className="eyebrow">Your groups&apos; library</p>
      <h1 className="display mt-1 text-[40px] leading-none">Browse</h1>

      <div className="relative mt-5">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-faint" />
        <input className="input pl-11" placeholder="Find a title" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="mt-4 grid grid-cols-4 rounded-2xl border border-line bg-surface p-1">
        {VIEWS.map((v) => (
          <button
            key={v.value}
            onClick={() => setParam("view", v.value === "language" ? null : v.value)}
            className={`rounded-xl py-2 text-sm font-medium transition ${
              view === v.value ? "bg-surface-3 text-text shadow" : "text-faint"
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
        {groups.length > 1 && (
          <>
            <button className={!groupId ? "chip-on" : "chip"} onClick={() => setParam("group", null)}>
              All groups
            </button>
            {groups.map((g) => (
              <button key={g.id} className={groupId === g.id ? "chip-on" : "chip"} onClick={() => setParam("group", g.id)}>
                {g.name}
              </button>
            ))}
            <span className="w-px shrink-0 bg-line" />
          </>
        )}
        {(["movie", "tv"] as const).map((k) => (
          <button key={k} className={kind === k ? "chip-on" : "chip"} onClick={() => setKind(kind === k ? null : k)}>
            {k === "movie" ? "Films" : "Series"}
          </button>
        ))}
        <button className={hideSeen ? "chip-on" : "chip"} onClick={() => setHideSeen(!hideSeen)}>
          Hide seen
        </button>
      </div>

      <div className="mt-8 space-y-8">
        {films === null && <ShelfSkeleton />}
        {films && films.length === 0 && (
          <div className="card p-8 text-center">
            <p className="display text-2xl">Nothing here yet</p>
            <p className="mt-2 text-sm text-muted">Recommend a film or series in one of your groups to start the library.</p>
            <Link href="/groups" className="btn-primary mt-5">
              Go to groups
            </Link>
          </div>
        )}
        {films && films.length > 0 && visible.length === 0 && (
          <p className="text-center text-sm text-muted">Nothing matches.</p>
        )}
        {view === "mood" && visible.length > 0 && rows.length === 0 && (
          <p className="text-center text-sm text-muted">
            No mood tags yet. Add moods when you recommend a film and they&apos;ll be grouped here.
          </p>
        )}

        {view === "recent" ? (
          <div className="grid animate-rise grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4">
            {[...visible].sort((a, b) => b.latest.localeCompare(a.latest)).map(tile)}
          </div>
        ) : (
          rows.map(([title, list]) => (
            <Shelf key={title} title={title} count={list.length}>
              {list.map(tile)}
            </Shelf>
          ))
        )}
      </div>

      {open && me && (
        <FilmSheet
          film={open.film}
          recs={open.recs}
          mine={mine.get(open.film.id)}
          meId={me.id}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
    </section>
  );
}

function ShelfSkeleton() {
  return (
    <div className="space-y-8">
      {[0, 1].map((i) => (
        <div key={i}>
          <div className="mb-3 h-6 w-32 animate-pulse rounded bg-surface-2" />
          <div className="flex gap-3">
            {[0, 1, 2, 3].map((j) => (
              <div key={j} className="aspect-[2/3] w-[104px] shrink-0 animate-pulse rounded-xl bg-surface-2" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function BrowsePage() {
  return (
    <Suspense>
      <Browse />
    </Suspense>
  );
}
