"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Check, Dices, Plus, Search, SlidersHorizontal, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus, type MyFilm } from "@/lib/filmStatus";
import { CATEGORIES, inCategory, type Category } from "@/lib/categories";
import { languageName } from "@/lib/format";
import { moodLabel } from "@/lib/moods";
import { useLibrary, type LibraryFilm, type ListEntry } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Film } from "@/lib/types";
import { FilmSheet } from "@/components/FilmSheet";
import { PosterTile } from "@/components/PosterTile";
import { Sheet } from "@/components/Sheet";
import { Shelf } from "@/components/Shelf";

// One place for every title: what your groups recommend, and your own list.
type Mode = "recs" | "mine";
type View = "language" | "genre" | "mood" | "recent";
type Tab = "watching" | "watchlist" | "watched";

const VIEWS: { value: View; label: string }[] = [
  { value: "language", label: "Languages" },
  { value: "genre", label: "Genres" },
  { value: "mood", label: "Moods" },
  { value: "recent", label: "Recent" },
];
const TABS: { value: Tab; label: string }[] = [
  { value: "watching", label: "Watching" },
  { value: "watchlist", label: "To watch" },
  { value: "watched", label: "Watched" },
];

// Bucket films into shelves, biggest shelf first. A film can sit on several genre shelves.
function shelves(films: LibraryFilm[], keys: (f: LibraryFilm) => string[]) {
  const map = new Map<string, LibraryFilm[]>();
  for (const f of films) for (const k of keys(f)) map.set(k, [...(map.get(k) ?? []), f]);
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

const matches = (film: Film, term: string) =>
  !term || film.title.toLowerCase().includes(term) || !!film.original_title?.toLowerCase().includes(term);

function Library() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const mode: Mode = params.get("mode") === "mine" ? "mine" : "recs";
  const groupId = mode === "recs" ? params.get("group") : null;
  const view = (params.get("view") as View) ?? "language";

  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine: saved, list, reload } = useLibrary(groupId);
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [hideSeen, setHideSeen] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [open, setOpen] = useState<{ film: Film; recs: LibraryFilm["recs"] } | null>(null);
  // Opened from a notification: /library?title=movie:123 shows that title.
  const linkedId = params.get("title");
  const linked = linkedId ? films?.find((f) => f.film.id === linkedId) : undefined;
  const shown = open ?? linked;
  function closeSheet() {
    setOpen(null);
    if (linkedId) setParam("title", null);
  }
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

  function switchMode(m: Mode) {
    setParams({ mode: m === "mine" ? "mine" : null, group: null, view: null, tab: null });
    setCategory(null);
    setMarking(false);
  }

  const term = q.trim().toLowerCase();
  const recsFor = (id: string) => films?.find((f) => f.film.id === id)?.recs ?? [];

  // ---- Recommended: everything your groups recommend
  const recs = useMemo(
    () =>
      (films ?? []).filter(
        (f) =>
          (!hideSeen || mine.get(f.film.id)?.status !== "watched") &&
          (!category || inCategory(f.film, category)) &&
          matches(f.film, term),
      ),
    [films, mine, hideSeen, category, term],
  );
  const rows = useMemo(() => {
    if (view === "language") return shelves(recs, (f) => [languageName(f.film.original_language)]);
    if (view === "genre") return shelves(recs, (f) => (f.film.genres.length ? f.film.genres : ["Other"]));
    if (view === "mood") return shelves(recs, (f) => [...new Set(f.recs.flatMap((r) => r.moods ?? []))].map(moodLabel));
    return [];
  }, [recs, view]);

  // ---- My list: your titles by where you are with them
  const counts = {
    watching: (list ?? []).filter((e) => e.status === "watching").length,
    watchlist: (list ?? []).filter((e) => e.status === "watchlist").length,
    watched: (list ?? []).filter((e) => e.status === "watched").length,
  };
  const tabParam = params.get("tab") as Tab | null;
  // Open on what you're in the middle of, if anything.
  const tab: Tab = tabParam ?? (counts.watching ? "watching" : "watchlist");
  const own = (list ?? []).filter(
    (e) => e.status === tab && (!category || inCategory(e.film, category)) && matches(e.film, term),
  );

  // Films and Series always; the rest only when there's something in them.
  const pool: Film[] = mode === "recs" ? (films ?? []).map((f) => f.film) : (list ?? []).map((e) => e.film);
  const categories = CATEGORIES.filter(
    (c) => c.value === "movie" || c.value === "tv" || pool.some((f) => inCategory(f, c.value)),
  );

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

  const recTile = (f: LibraryFilm) => (
    <PosterTile
      key={f.film.id}
      film={f.film}
      count={f.recs.length}
      mine={mine.get(f.film.id)}
      marking={marking}
      onOpen={() => (marking ? void toggleSeen(f.film.id) : setOpen({ film: f.film, recs: f.recs }))}
    />
  );
  const ownTile = (e: ListEntry) => (
    <div key={e.film.id} className="relative">
      <PosterTile
        film={e.film}
        mine={e.status === "watched" ? { status: e.status, reaction: e.reaction } : undefined}
        onOpen={() => setOpen({ film: e.film, recs: recsFor(e.film.id) })}
      />
      {e.reaction !== null && (
        <span
          className={`absolute top-1.5 left-1.5 rounded-full bg-black/70 p-1 backdrop-blur ${e.reaction === 1 ? "text-good" : "text-bad"}`}
        >
          {e.reaction === 1 ? <ThumbsUp className="h-3 w-3" /> : <ThumbsDown className="h-3 w-3" />}
        </span>
      )}
    </div>
  );

  // Active filters, each removable from the chip row.
  const active = [
    groupId && { key: "group", label: groups.find((g) => g.id === groupId)?.name ?? "Group", clear: () => setParam("group", null) },
    category && { key: "category", label: CATEGORIES.find((c) => c.value === category)!.label, clear: () => setCategory(null) },
    mode === "recs" && hideSeen && { key: "seen", label: "Hiding seen", clear: () => setHideSeen(false) },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];
  function clearAll() {
    setParam("group", null);
    setCategory(null);
    setHideSeen(false);
  }
  const resultCount = mode === "recs" ? recs.length : own.length;

  const unseen = recs.filter((f) => mine.get(f.film.id)?.status !== "watched").length;
  const ticked = [...ticks.values()].filter((v) => v?.status === "watched").length;
  const loading = films === null || list === null;

  return (
    <section>
      <h1 className="display text-[40px] leading-none">Library</h1>

      {/* Two clear modes rather than one mixed grid */}
      <div className="mt-5 grid grid-cols-2 rounded-2xl border border-line bg-surface p-1">
        {(
          [
            { value: "recs", label: "Recommended", n: films?.length },
            { value: "mine", label: "My list", n: list?.length },
          ] as const
        ).map((m) => (
          <button
            key={m.value}
            onClick={() => switchMode(m.value)}
            aria-pressed={mode === m.value}
            className={`rounded-xl py-2.5 text-[15px] font-medium transition ${
              mode === m.value ? "bg-surface-3 text-text shadow" : "text-muted"
            }`}
          >
            {m.label} {m.n ? <span className="text-faint">{m.n}</span> : null}
          </button>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-faint" />
          <input
            className="input pl-11"
            placeholder={mode === "recs" ? "Find a recommended title" : "Find in my list"}
            aria-label="Find a title"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {mode === "mine" && (
          <Link href="/me/add" className="btn-ghost shrink-0 px-3.5" aria-label="Add a film or series">
            <Plus className="h-4 w-4" /> Add
          </Link>
        )}
      </div>

      {mode === "recs" ? (
        <div className="mt-3 grid grid-cols-4 rounded-2xl border border-line bg-surface p-1">
          {VIEWS.map((v) => (
            <button
              key={v.value}
              onClick={() => setParam("view", v.value === "language" ? null : v.value)}
              className={`rounded-xl py-2 text-sm font-medium transition ${
                view === v.value ? "bg-surface-3 text-text shadow" : "text-muted"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-3 rounded-2xl border border-line bg-surface p-1">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setParam("tab", t.value)}
              className={`rounded-xl py-2 text-sm font-medium transition ${
                tab === t.value ? "bg-surface-3 text-text shadow" : "text-muted"
              }`}
            >
              {t.label} <span className="text-faint">{counts[t.value]}</span>
            </button>
          ))}
        </div>
      )}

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
                Show {resultCount} {resultCount === 1 ? "title" : "titles"}
              </button>
            </div>
          }
        >
          {mode === "recs" && groups.length > 1 && (
            <>
              <p className="eyebrow mb-1">Group</p>
              <ul className="mb-6 divide-y divide-line">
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

          <p className="eyebrow mb-2">Type</p>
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

          {mode === "recs" && (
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
          )}
        </Sheet>
      )}

      {loading ? (
        <div className="mt-8">
          <ShelfSkeleton />
        </div>
      ) : mode === "recs" ? (
        <>
          {films!.length > 0 && !marking && unseen > 0 && (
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
              <button
                className="min-h-10 shrink-0 rounded-xl bg-accent-ink px-3.5 text-[13px] font-semibold text-accent"
                onClick={stopMarking}
              >
                Done
              </button>
            </div>
          )}

          <div className="mt-8 space-y-8">
            {films!.length === 0 && (
              <div className="card p-8 text-center">
                <p className="display text-2xl">No recommendations yet</p>
                <p className="mt-2 text-sm text-muted">When people in your groups recommend titles, they show up here.</p>
                <Link href="/groups" className="btn-primary mt-5">
                  Go to groups
                </Link>
              </div>
            )}
            {films!.length > 0 && recs.length === 0 && <p className="text-center text-sm text-muted">Nothing matches.</p>}
            {view === "mood" && recs.length > 0 && rows.length === 0 && (
              <p className="text-center text-sm text-muted">
                No mood tags yet. Add moods when you recommend a film and they&apos;ll be grouped here.
              </p>
            )}
            {view === "recent" ? (
              <div className="grid animate-rise grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4">
                {[...recs].sort((a, b) => b.latest.localeCompare(a.latest)).map(recTile)}
              </div>
            ) : (
              rows.map(([title, shelf]) => (
                <Shelf key={title} title={title} count={shelf.length}>
                  {shelf.map(recTile)}
                </Shelf>
              ))
            )}
          </div>
        </>
      ) : (
        <div className="mt-6">
          {own.length === 0 ? (
            term || category ? (
              <p className="text-center text-sm text-muted">Nothing matches.</p>
            ) : (
              <div className="rounded-3xl border border-dashed border-line p-8 text-center">
                <p className="display text-2xl">
                  {tab === "watching" ? "Nothing on the go" : tab === "watchlist" ? "Nothing queued" : "Nothing watched yet"}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {tab === "watching"
                    ? "Start a film or series and it waits here until you finish it."
                    : tab === "watchlist"
                      ? "Add films and series you've been meaning to watch, or let the app choose for you."
                      : "Titles you mark as seen show up here."}
                </p>
                {tab !== "watched" && (
                  <Link href="/pick" className="btn-primary mt-5">
                    <Dices className="h-4 w-4" /> Pick for me
                  </Link>
                )}
              </div>
            )
          ) : (
            <div className="grid animate-rise grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4">{own.map(ownTile)}</div>
          )}
        </div>
      )}

      {shown && me && (
        <FilmSheet
          key={shown.film.id}
          film={shown.film}
          recs={shown.recs}
          mine={mine.get(shown.film.id)}
          meId={me.id}
          onClose={closeSheet}
          onChanged={() => {
            closeSheet();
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

export default function LibraryPage() {
  return (
    <Suspense>
      <Library />
    </Suspense>
  );
}
