"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, SlidersHorizontal, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus, type MyFilm } from "@/lib/filmStatus";
import { CATEGORIES, inCategory, type Category } from "@/lib/categories";
import { languageName } from "@/lib/format";
import { moodLabel } from "@/lib/moods";
import { useLibrary, type LibraryFilm } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import { FilmSheet } from "@/components/FilmSheet";
import { PosterTile } from "@/components/PosterTile";
import { Sheet } from "@/components/Sheet";
import { Shelf } from "@/components/Shelf";

type View = "language" | "genre" | "mood" | "recent";
type Source = "all" | "groups" | "list";
const SOURCES: { value: Source; label: string }[] = [
  { value: "all", label: "All" },
  { value: "groups", label: "From groups" },
  { value: "list", label: "My list" },
];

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
  const source = (params.get("source") as Source) ?? "all";

  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine: saved, list, reload } = useLibrary(groupId);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [hideSeen, setHideSeen] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [open, setOpen] = useState<LibraryFilm | null>(null);
  // "Mark what you've seen": ticks apply instantly and save in the background.
  const [marking, setMarking] = useState(false);
  const [ticks, setTicks] = useState<Map<string, MyFilm | undefined>>(new Map());
  const before = useRef(new Map<string, MyFilm | undefined>());
  const mine = useMemo(() => {
    if (!ticks.size) return saved;
    const m = new Map(saved);
    for (const [id, v] of ticks) {
      if (v) m.set(id, v);
      else m.delete(id);
    }
    return m;
  }, [saved, ticks]);

  useEffect(() => {
    supabase
      .from("groups")
      .select("id, name")
      .order("name")
      .then(({ data }) => setGroups(data ?? []));
  }, [supabase]);

  function setParams(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(`${pathname}?${next}`, { scroll: false });
  }
  const setParam = (key: string, value: string | null) => setParams({ [key]: value });

  // Group recommendations plus your own list, as one library.
  const all = useMemo(() => {
    if (films === null || list === null) return null;
    const seen = new Set(films.map((f) => f.film.id));
    // A group view shows only that group's titles.
    const own = groupId
      ? []
      : list.filter((e) => !seen.has(e.film.id)).map((e) => ({ film: e.film, recs: [], latest: e.updated_at }));
    return [...films, ...own] as LibraryFilm[];
  }, [films, list, groupId]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    const onList = new Set((list ?? []).map((e) => e.film.id));
    return (all ?? []).filter(
      (f) =>
        (source !== "groups" || f.recs.length > 0) &&
        (source !== "list" || onList.has(f.film.id)) &&
        (!hideSeen || mine.get(f.film.id)?.status !== "watched") &&
        (!category || inCategory(f.film, category)) &&
        (!term ||
          f.film.title.toLowerCase().includes(term) ||
          f.film.original_title?.toLowerCase().includes(term)),
    );
  }, [all, list, source, mine, q, hideSeen, category]);

  // Films and Series always; the rest only when the library has something in them.
  const categories = useMemo(
    () => CATEGORIES.filter((c) => c.value === "movie" || c.value === "tv" || (all ?? []).some((f) => inCategory(f.film, c.value))),
    [all],
  );

  const rows = useMemo(() => {
    if (view === "language") return shelves(visible, (f) => [languageName(f.film.original_language)]);
    if (view === "genre") return shelves(visible, (f) => (f.film.genres.length ? f.film.genres : ["Other"]));
    if (view === "mood") return shelves(visible, (f) => [...new Set(f.recs.flatMap((r) => r.moods ?? []))].map(moodLabel));
    return [];
  }, [visible, view]);

  async function toggleSeen(id: string) {
    if (!me) return;
    if (!before.current.has(id)) before.current.set(id, saved.get(id));
    const was = before.current.get(id);
    // Unticking puts back what it was before you started ticking (or clears it if it was already "seen").
    const next: MyFilm | undefined =
      mine.get(id)?.status === "watched"
        ? was?.status === "watched"
          ? undefined
          : was
        : { status: "watched", reaction: null };
    setTicks((t) => new Map(t).set(id, next));
    const { error } = await setFilmStatus(supabase, me.id, id, next?.status ?? null, next?.reaction ?? null);
    if (error) alert(`Couldn't save that: ${error.message}`);
  }

  function stopMarking() {
    setMarking(false);
    before.current.clear();
    void reload().then(() => setTicks(new Map()));
  }

  const tile = (f: LibraryFilm) => (
    <PosterTile
      key={f.film.id}
      film={f.film}
      count={f.recs.length}
      mine={mine.get(f.film.id)}
      marking={marking}
      onOpen={() => (marking ? void toggleSeen(f.film.id) : setOpen(f))}
    />
  );
  // Active filters, each removable from the chip row.
  const active = [
    source !== "all" && { key: "source", label: SOURCES.find((x) => x.value === source)!.label, clear: () => setParam("source", null) },
    groupId && { key: "group", label: groups.find((g) => g.id === groupId)?.name ?? "Group", clear: () => setParam("group", null) },
    category && { key: "category", label: CATEGORIES.find((c) => c.value === category)!.label, clear: () => setCategory(null) },
    hideSeen && { key: "seen", label: "Hiding seen", clear: () => setHideSeen(false) },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];
  function clearAll() {
    setParams({ source: null, group: null });
    setCategory(null);
    setHideSeen(false);
  }

  const unseen = visible.filter((f) => mine.get(f.film.id)?.status !== "watched").length;
  const ticked = [...ticks.values()].filter((v) => v?.status === "watched").length;

  return (
    <section>
      <p className="eyebrow">Your groups and your list</p>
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

      {/* One Filters button; what's active shows as removable chips */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          className={`${active.length ? "chip-on" : "chip"} flex min-h-9 items-center gap-1.5`}
          onClick={() => setFiltering(true)}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" /> Filters{active.length ? ` · ${active.length}` : ""}
        </button>
        {active.map((f) => (
          <button
            key={f.key}
            className="chip flex min-h-9 items-center gap-1 text-text"
            onClick={f.clear}
            aria-label={`Remove filter ${f.label}`}
          >
            {f.label} <X className="h-3.5 w-3.5 text-muted" />
          </button>
        ))}
      </div>

      {filtering && (
        <Sheet
          title="Filters"
          onClose={() => setFiltering(false)}
          footer={
            <div className="flex gap-2">
              <button className="btn-ghost flex-1" onClick={clearAll} disabled={!active.length}>
                Clear all
              </button>
              <button className="btn-primary flex-[2]" onClick={() => setFiltering(false)}>
                Show {visible.length} {visible.length === 1 ? "title" : "titles"}
              </button>
            </div>
          }
        >
          <p className="eyebrow mb-2">Show</p>
          <div className="grid grid-cols-3 rounded-2xl border border-line bg-surface-2/60 p-1">
            {SOURCES.map((x) => (
              <button
                key={x.value}
                onClick={() => setParams({ source: x.value === "all" ? null : x.value, ...(x.value === "list" ? { group: null } : {}) })}
                className={`rounded-xl py-2 text-sm font-medium transition ${
                  source === x.value ? "bg-surface-3 text-text shadow" : "text-muted"
                }`}
              >
                {x.label}
              </button>
            ))}
          </div>

          {groups.length > 1 && source !== "list" && (
            <>
              <p className="eyebrow mt-6 mb-1">Group</p>
              <ul className="divide-y divide-line">
                {[{ id: null, name: "All groups" }, ...groups].map((g) => {
                  const on = (groupId ?? null) === g.id;
                  return (
                    <li key={g.id ?? "all"}>
                      <button
                        className="flex min-h-12 w-full items-center gap-3 text-left text-[15px]"
                        onClick={() => setParams({ group: g.id })}
                        aria-pressed={on}
                      >
                        <span className={`min-w-0 flex-1 truncate ${on ? "font-semibold text-text" : "text-muted"}`}>{g.name}</span>
                        {on && <Check className="h-4 w-4 shrink-0 text-accent" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <p className="eyebrow mt-6 mb-2">Type</p>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c.value}
                className={category === c.value ? "chip-on" : "chip"}
                onClick={() => setCategory(category === c.value ? null : c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>

          <button
            className="mt-6 flex min-h-12 w-full items-center justify-between rounded-2xl border border-line bg-surface-2/60 px-4 text-left text-[15px]"
            onClick={() => setHideSeen(!hideSeen)}
            role="switch"
            aria-checked={hideSeen}
          >
            Hide titles I&apos;ve seen
            <span className={`relative h-6 w-10 rounded-full transition ${hideSeen ? "bg-accent" : "bg-surface-3"}`}>
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-text transition-all ${hideSeen ? "left-[18px]" : "left-0.5"}`}
              />
            </span>
          </button>
        </Sheet>
      )}

      {all && all.length > 0 && !marking && unseen > 0 && (
        <div className="mt-5 flex items-center gap-3 rounded-[18px] border border-accent/35 bg-accent/8 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Seen some of these already?</p>
            <p className="mt-0.5 text-xs text-muted">Tick them so picks only suggest new ones.</p>
          </div>
          <button
            className="min-h-10 shrink-0 rounded-xl bg-accent px-3.5 text-[13px] font-semibold text-accent-ink"
            onClick={() => setMarking(true)}
          >
            Mark seen
          </button>
        </div>
      )}
      {marking && (
        <div className="sticky top-[max(0.75rem,env(safe-area-inset-top))] z-20 mt-5 flex items-center gap-3 rounded-[18px] bg-accent px-4 py-3 text-accent-ink shadow-lg">
          <p className="min-w-0 flex-1 text-sm font-semibold">
            Tap posters you&apos;ve seen{ticked ? ` · ${ticked} ticked` : ""}
          </p>
          <button className="min-h-10 shrink-0 rounded-xl bg-accent-ink px-3.5 text-[13px] font-semibold text-accent" onClick={stopMarking}>
            Done
          </button>
        </div>
      )}

      <div className="mt-8 space-y-8">
        {all === null && <ShelfSkeleton />}
        {all && all.length === 0 && (
          <div className="card p-8 text-center">
            <p className="display text-2xl">Nothing here yet</p>
            <p className="mt-2 text-sm text-muted">
              Recommend something in one of your groups, or add titles to your own list.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Link href="/groups" className="btn-primary">
                Go to groups
              </Link>
              <Link href="/search" className="btn-ghost">
                Find a title
              </Link>
            </div>
          </div>
        )}
        {all && all.length > 0 && visible.length === 0 && (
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
