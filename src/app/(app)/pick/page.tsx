"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Dices, Eye, Play, RotateCcw, Send, SlidersHorizontal, Timer, Tv, X, type LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { CATEGORIES, inCategory, type Category } from "@/lib/categories";
import { setFilmStatus } from "@/lib/filmStatus";
import { useMe } from "@/lib/useMe";
import { languageName } from "@/lib/format";
import { moodLabel } from "@/lib/moods";
import { useCanRecommend } from "@/lib/recommend";
import type { Film, FilmStatus } from "@/lib/types";
import { Backdrop } from "@/components/Backdrop";
import { FilmMeta } from "@/components/FilmMeta";
import { Rate } from "@/components/FilmSheet";
import { Poster } from "@/components/Poster";
import { Providers } from "@/components/Providers";
import { RecNotes } from "@/components/RecNotes";
import { RecommendPrompt } from "@/components/RecommendPrompt";
import { ImdbLink, TrailerButton } from "@/components/TrailerButton";

// One re-roll is the point: the app decides, so you don't have to.
const REROLLS = 1;
// Long enough to feel like a draw, short enough not to annoy.
const SHUFFLE_MS = 1100;

// "What": everything, or one of Library's categories (films, series, anime, animation, documentaries).
const KINDS: { label: string; value: Category | null }[] = [
  { label: "Anything", value: null },
  ...CATEGORIES.map((c) => ({ label: c.label, value: c.value })),
];

// Film length (minutes); doesn't limit series.
const RUNTIMES = [
  { label: "Any length", value: null },
  { label: "Under 2h", value: 120 },
  { label: "Under 2½h", value: 150 },
] as const;

// Series size; doesn't limit films.
const SEASONS = [
  { label: "Any size", value: null },
  { label: "1 season", value: 1 },
  { label: "Up to 3 seasons", value: 3 },
] as const;

const SOURCES = [
  { label: "Groups + my list", value: "both" },
  { label: "Groups only", value: "groups" },
  { label: "My list only", value: "list" },
] as const;
type Source = (typeof SOURCES)[number]["value"];
const SOURCE_KEY = "mymdb.pick-source";

const REWATCH = [
  { label: "New only", value: "no" },
  { label: "Include rewatches", value: "also" },
  { label: "Rewatch only", value: "only" },
] as const;
type Rewatch = (typeof REWATCH)[number]["value"];

type Filters = {
  source: Source;
  group: string | null;
  kind: Category | null;
  maxRuntime: number | null;
  maxSeasons: number | null;
  language: string | null;
  genre: string | null;
  mood: string | null;
  rewatch: Rewatch;
};
const NO_FILTERS: Omit<Filters, "source"> = {
  group: null,
  kind: null,
  maxRuntime: null,
  maxSeasons: null,
  language: null,
  genre: null,
  mood: null,
  rewatch: "no",
};

// One-tap shortcuts, also linked from Home. Each one is a fresh set of filters.
type QuickId = "surprise" | "quick" | "series" | "rewatch" | "list";
const QUICK: { id: QuickId; label: string; Icon: LucideIcon; summary: string; set: (source: Source) => Filters }[] = [
  { id: "surprise", label: "Surprise me", Icon: Dices, summary: "Anything you haven't seen", set: (source) => ({ ...NO_FILTERS, source }) },
  {
    id: "quick",
    label: "Quick film",
    Icon: Timer,
    summary: "Films under 2 hours",
    set: (source) => ({ ...NO_FILTERS, source, kind: "movie", maxRuntime: 120 }),
  },
  { id: "series", label: "A series", Icon: Tv, summary: "Series only", set: (source) => ({ ...NO_FILTERS, source, kind: "tv" }) },
  {
    id: "rewatch",
    label: "Rewatch a favourite",
    Icon: RotateCcw,
    summary: "Only titles you've seen and didn't dislike; loved ones come up more",
    set: (source) => ({ ...NO_FILTERS, source, rewatch: "only" }),
  },
  { id: "list", label: "From my list", Icon: Bookmark, summary: "Only titles you added yourself", set: () => ({ ...NO_FILTERS, source: "list" }) },
];
const isQuick = (v: string | null): v is QuickId => QUICK.some((q) => q.id === v);

type PoolFilm = Pick<Film, "media_type" | "original_language" | "genres" | "poster_path"> | null;
type Pool = { title_id: string; moods: string[]; films: PoolFilm };
type ListPool = { title_id: string; status: "watchlist" | "watched"; reaction: -1 | 1 | null; films: PoolFilm };
type Rec = {
  note: string | null;
  moods: string[];
  recommended_by: string;
  profiles: { display_name: string | null } | null;
  groups: { name: string } | null;
};
type Choice = { film: Film; recs: Rec[]; mine: { status: FilmStatus; reaction: -1 | 1 | null } | null };

function savedSource(): Source {
  try {
    const saved = localStorage.getItem(SOURCE_KEY);
    if (saved === "both" || saved === "groups" || saved === "list") return saved;
  } catch {}
  return "both";
}

function Pick() {
  const params = useSearchParams();
  const { me, loading } = useMe();
  const supabase = useMemo(() => createClient(), []);

  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [pool, setPool] = useState<Pool[]>([]);
  const [listPool, setListPool] = useState<ListPool[]>([]);

  const [f, setF] = useState<Filters>({ ...NO_FILTERS, source: "both" });
  const [quick, setQuick] = useState<QuickId | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const [pick, setPick] = useState<Choice | null>(null);
  const [seen, setSeen] = useState<string[]>([]); // re-rolled this round
  const [rerollsLeft, setRerollsLeft] = useState(REROLLS);
  const [state, setState] = useState<"idle" | "picking" | "empty" | "chosen" | "rate" | "recommend" | "share">("idle");
  const [sharedId, setSharedId] = useState<string | null>(null);
  const canRecommend = useCanRecommend(pick?.film.id, me?.id);
  const [shuffle, setShuffle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shuffleTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const started = useRef(false);
  const chipRow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!me) return;
    (async () => {
      const [g, p, l] = await Promise.all([
        supabase.from("groups").select("id, name").order("name"),
        supabase.from("recommendations").select("title_id, moods, films(media_type, original_language, genres, poster_path)"),
        supabase
          .from("user_films")
          .select("title_id, status, reaction, films(media_type, original_language, genres, poster_path)")
          .eq("user_id", me.id)
          .in("status", ["watchlist", "watched"]),
      ]);
      setPool((p.data as unknown as Pool[]) ?? []);
      setListPool((l.data as unknown as ListPool[]) ?? []);
      setGroups(g.data ?? []);
    })();
  }, [me, supabase]);

  useEffect(
    () => () => {
      if (shuffleTimer.current) clearInterval(shuffleTimer.current);
    },
    [],
  );

  // Arriving from a Home shortcut: apply it and draw straight away.
  useEffect(() => {
    if (!groups || started.current) return;
    started.current = true;
    const mode = params.get("mode");
    // No groups yet: your own list is the only place to pick from.
    const source = groups.length ? savedSource() : "list";
    /* eslint-disable react-hooks/set-state-in-effect -- one-time setup once data has loaded */
    if (isQuick(mode)) applyQuick(mode, source);
    else {
      setF({ ...NO_FILTERS, source });
      if (mode === "more") setShowFilters(true);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when groups arrive
  }, [groups]);

  // Keep the active shortcut visible; "Rewatch a favourite" sits off-screen on a phone.
  useEffect(() => {
    chipRow.current?.querySelector("[data-on]")?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [quick]);

  // Filter chips come from what's actually in the chosen source, most common first.
  const { languages, genres, moods, posters, size, kinds } = useMemo(() => {
    const lang = new Map<string, number>();
    const gen = new Map<string, number>();
    const md = new Map<string, number>();
    const posters = new Set<string>();
    const toWatch = listPool.filter((l) => l.status === "watchlist");
    const rewatchable = listPool.filter((l) => l.status === "watched" && l.reaction !== -1);
    const rows: { films: PoolFilm; moods: string[] }[] = [
      ...(f.rewatch !== "only" && f.source !== "list" ? pool : []),
      ...(f.rewatch !== "only" && f.source !== "groups" ? toWatch.map((l) => ({ ...l, moods: [] })) : []),
      ...(f.rewatch !== "no" ? rewatchable.map((l) => ({ ...l, moods: [] })) : []),
    ];
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (const r of rows) {
      if (r.films?.original_language) bump(lang, r.films.original_language);
      for (const g of r.films?.genres ?? []) bump(gen, g);
      for (const m of r.moods) bump(md, m);
      if (r.films?.poster_path) posters.add(r.films.poster_path);
    }
    const sort = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    // Films and Series always; anime, animation and documentaries only when there's one to pick.
    const kinds = KINDS.filter(
      (k) =>
        k.value === null ||
        k.value === "movie" ||
        k.value === "tv" ||
        rows.some((r) => r.films && inCategory(r.films, k.value!)),
    );
    return { languages: sort(lang), genres: sort(gen), moods: sort(md), posters: [...posters], size: rows.length, kinds };
  }, [pool, listPool, f.source, f.rewatch]);

  function startShuffle() {
    if (!posters.length) return;
    const next = () => setShuffle(posters[Math.floor(Math.random() * posters.length)]);
    next();
    shuffleTimer.current = setInterval(next, 110);
  }

  function stopShuffle() {
    if (shuffleTimer.current) clearInterval(shuffleTimer.current);
    shuffleTimer.current = null;
    setShuffle(null);
  }

  async function draw(exclude: string[], filters: Filters = f) {
    setState("picking");
    setError(null);
    setPick(null);
    setShowFilters(false);
    startShuffle();
    const minDelay = new Promise((r) => setTimeout(r, SHUFFLE_MS));

    const { data: titleId, error } = await supabase.rpc("pick_film", {
      p_source: filters.source,
      p_group: filters.source === "list" ? null : filters.group,
      p_kind: filters.kind,
      p_max_runtime: filters.kind === "tv" ? null : filters.maxRuntime,
      p_max_seasons: filters.kind === "movie" ? null : filters.maxSeasons,
      p_language: filters.language,
      p_genre: filters.genre,
      p_mood: filters.mood,
      p_exclude: exclude,
      p_rewatch: filters.rewatch,
    });
    if (error || !titleId) {
      await minDelay;
      stopShuffle();
      if (error) setError(error.message);
      return setState(error ? "idle" : "empty");
    }
    const [filmRes, recs, mineRes] = await Promise.all([
      fetch("/api/films", { method: "POST", body: JSON.stringify({ titleId }) }).then((r) => r.json()),
      supabase
        .from("recommendations")
        .select("note, moods, recommended_by, profiles(display_name), groups(name)")
        .eq("title_id", titleId)
        .order("created_at"),
      supabase.from("user_films").select("status, reaction").eq("user_id", me!.id).eq("title_id", titleId).maybeSingle(),
      minDelay,
    ]);
    stopShuffle();
    if (!filmRes.film) {
      setError(filmRes.error ?? "Could not load this title");
      return setState("idle");
    }
    setPick({
      film: filmRes.film,
      recs: (recs.data as unknown as Rec[]) ?? [],
      mine: (mineRes.data as Choice["mine"]) ?? null,
    });
    setState("idle");
  }

  function applyQuick(id: QuickId, source: Source = groups?.length ? savedSource() : "list") {
    const next = QUICK.find((q) => q.id === id)!.set(source);
    setF(next);
    setQuick(id);
    setSeen([]);
    setRerollsLeft(REROLLS);
    void draw([], next);
  }

  // A new filter means a new round: drop the current pick and restore the re-roll.
  function newRound() {
    setPick(null);
    setSeen([]);
    setRerollsLeft(REROLLS);
    setState("idle");
  }
  function filter<K extends keyof Filters>(key: K) {
    return (v: Filters[K]) => {
      setF((cur) => ({ ...cur, [key]: v }));
      setQuick(null);
      newRound();
    };
  }

  function clearFilters() {
    setF((cur) => ({ ...NO_FILTERS, source: cur.source }));
    setQuick(null);
    newRound();
  }

  function chooseSource(v: Source) {
    try {
      localStorage.setItem(SOURCE_KEY, v);
    } catch {}
    filter("source")(v);
  }

  function startOver() {
    setSeen([]);
    setRerollsLeft(REROLLS);
    void draw([]);
  }

  function reroll() {
    if (!pick || rerollsLeft <= 0) return;
    const next = [...seen, pick.film.id];
    setSeen(next);
    setRerollsLeft((n) => n - 1);
    void draw(next);
  }

  async function mark(status: FilmStatus, reaction: -1 | 1 | null = null) {
    if (!pick || !me) return;
    const { error } = await setFilmStatus(supabase, me.id, pick.film.id, status, reaction);
    if (error) return setError(error.message);
    if (status === "watching") return setState("chosen");
    if (status === "watched" && reaction === 1) return setState("recommend");
    // Seen it / not for me: those never come back, so draw again without spending a re-roll.
    void draw(seen);
  }

  if (loading || !groups) {
    return <div className="mx-auto mt-24 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />;
  }

  if (groups.length === 0 && listPool.length === 0) {
    return (
      <section className="animate-rise pt-16 text-center">
        <p className="display text-3xl">Nothing to pick from yet</p>
        <p className="mt-2 text-muted">Add titles to your list, or join a group to get your friends&apos; must-watches.</p>
        <Link href="/" className="btn-ghost mt-6">
          Back home
        </Link>
      </section>
    );
  }

  const isRewatch = pick?.mine?.status === "watched";
  const activeFilters =
    [f.group, f.kind, f.maxRuntime, f.maxSeasons, f.language, f.genre, f.mood].filter((v) => v !== null).length +
    (f.rewatch !== "no" ? 1 : 0);

  const filterSummary = [
    f.rewatch !== "no" && REWATCH.find((x) => x.value === f.rewatch)?.label,
    f.rewatch !== "only" && f.source !== "both" && SOURCES.find((x) => x.value === f.source)?.label,
    f.source !== "list" && f.group && groups.find((g) => g.id === f.group)?.name,
    f.kind && KINDS.find((k) => k.value === f.kind)?.label,
    f.kind !== "tv" && f.maxRuntime && RUNTIMES.find((r) => r.value === f.maxRuntime)?.label,
    f.kind !== "movie" && f.maxSeasons && SEASONS.find((x) => x.value === f.maxSeasons)?.label,
    f.language && languageName(f.language),
    f.genre,
    f.mood && moodLabel(f.mood),
  ].filter(Boolean);
  const summary = quick
    ? QUICK.find((q) => q.id === quick)!.summary
    : filterSummary.join(" · ") || "Anything you haven't seen";

  return (
    <section>
      <div className="-mt-2 flex items-center justify-between">
        <Link href="/" className="-ml-2.5 rounded-full p-2.5 text-text" aria-label="Close">
          <X className="h-5 w-5" />
        </Link>
        <p className="eyebrow">Pick for me</p>
        <span className="w-10" />
      </div>

      {/* Shortcuts, then the full filters */}
      <div ref={chipRow} className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4">
        {QUICK.map(({ id, label, Icon }) => (
          <button
            key={id}
            data-on={quick === id || undefined}
            className={`${quick === id ? "chip-on" : "chip"} flex min-h-10 items-center gap-1.5`}
            onClick={() => applyQuick(id)}
            disabled={state === "picking"}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
        <button
          className={`${!quick && activeFilters ? "chip-on" : "chip"} flex min-h-10 items-center gap-1.5`}
          onClick={() => setShowFilters(!showFilters)}
          aria-expanded={showFilters}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" /> More filters
        </button>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-faint">{summary}</p>
        {(activeFilters > 0 || quick) && (
          <button className="text-xs text-muted underline underline-offset-2" onClick={clearFilters}>
            Clear
          </button>
        )}
      </div>

      {showFilters && (
        <div className="card mt-3 animate-rise space-y-4 p-4">
          <FilterRow label="Rewatches">
            <Chips
              options={REWATCH.map((x) => ({ label: x.label, value: x.value }))}
              value={f.rewatch}
              onChange={filter("rewatch")}
            />
          </FilterRow>
          {f.rewatch !== "only" && groups.length > 0 && (
            <FilterRow label="Pick from">
              <Chips
                options={SOURCES.map((x) => ({ label: x.label, value: x.value }))}
                value={f.source}
                onChange={chooseSource}
              />
            </FilterRow>
          )}
          {f.rewatch !== "only" && f.source !== "list" && groups.length > 1 && (
            <FilterRow label="Which group">
              <Chips
                options={[{ label: "All groups", value: null }, ...groups.map((g) => ({ label: g.name, value: g.id }))]}
                value={f.group}
                onChange={filter("group")}
              />
            </FilterRow>
          )}
          <FilterRow label="What">
            <Chips options={kinds} value={f.kind} onChange={filter("kind")} />
          </FilterRow>
          {f.kind !== "tv" && (
            <FilterRow label={f.kind === "movie" ? "Length" : "Film length"}>
              <Chips
                options={RUNTIMES.map((r) => ({ label: r.label, value: r.value }))}
                value={f.maxRuntime}
                onChange={filter("maxRuntime")}
              />
            </FilterRow>
          )}
          {f.kind !== "movie" && (
            <FilterRow label={f.kind === "tv" ? "Seasons" : "Series size"}>
              <Chips
                options={SEASONS.map((x) => ({ label: x.label, value: x.value }))}
                value={f.maxSeasons}
                onChange={filter("maxSeasons")}
              />
            </FilterRow>
          )}
          {languages.length > 1 && (
            <FilterRow label="Language">
              <Chips
                options={[{ label: "Any", value: null }, ...languages.map((l) => ({ label: languageName(l), value: l }))]}
                value={f.language}
                onChange={filter("language")}
              />
            </FilterRow>
          )}
          {moods.length > 0 && (
            <FilterRow label="Mood">
              <Chips
                options={[{ label: "Any", value: null }, ...moods.map((m) => ({ label: moodLabel(m), value: m }))]}
                value={f.mood}
                onChange={filter("mood")}
              />
            </FilterRow>
          )}
          {genres.length > 1 && (
            <FilterRow label="Genre">
              <Chips
                options={[{ label: "Any", value: null }, ...genres.map((g) => ({ label: g, value: g }))]}
                value={f.genre}
                onChange={filter("genre")}
              />
            </FilterRow>
          )}
        </div>
      )}

      {/* The draw */}
      {!pick && state !== "empty" && (
        <div className="mt-10">
          <div className="relative mx-auto aspect-[2/3] w-48">
            {state === "picking" && shuffle ? (
              <Poster path={shuffle} title="" className="h-full w-full -rotate-2" />
            ) : (
              <StackedPosters posters={posters} />
            )}
          </div>
          <button className="btn-primary mt-10 w-full py-5 text-lg" onClick={startOver} disabled={state === "picking"}>
            <Dices className={`h-5 w-5 ${state === "picking" ? "animate-spin" : ""}`} />
            {state === "picking" ? "Picking…" : "Pick for me"}
          </button>
          <p className="mt-3 text-center text-xs text-faint">
            {size} {size === 1 ? "title" : "titles"} to pick from · one re-roll per pick
          </p>
        </div>
      )}

      {state === "empty" && (
        <div className="card mt-8 animate-rise p-8 text-center">
          <p className="display text-3xl">That&apos;s everything.</p>
          <p className="mt-2 text-sm text-muted">
            {f.rewatch === "only"
              ? "Nothing to rewatch yet. Titles you mark as seen (and didn't dislike) show up here."
              : `Nothing left to pick${activeFilters ? " with these filters" : ""}. Titles you've seen or skipped don't come back.`}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {(activeFilters > 0 || quick) && (
              <button className="btn-ghost" onClick={clearFilters}>
                Clear filters
              </button>
            )}
            <button className="btn-ghost" onClick={startOver}>
              Try again
            </button>
          </div>
        </div>
      )}

      {pick && (
        <article className="card relative mt-6 animate-reveal overflow-hidden">
          <Backdrop film={pick.film} className="h-52" />
          <div className="relative px-5 pt-24">
            <p className="eyebrow mb-3 text-accent/80">{isRewatch ? "Tonight's rewatch" : "Tonight's pick"}</p>
            <div className="flex items-end gap-4">
              <Poster path={pick.film.poster_path} title={pick.film.title} className="w-28 shrink-0" />
              <div className="min-w-0 pb-1">
                <h2 className="display text-[34px] leading-[1.02]">{pick.film.title}</h2>
                {pick.film.original_title && pick.film.original_title !== pick.film.title && (
                  <p className="mt-1 text-sm text-faint">{pick.film.original_title}</p>
                )}
              </div>
            </div>
            <FilmMeta film={pick.film} className="mt-4" />
            <div className="mt-4 flex flex-wrap gap-2">
              <TrailerButton trailerKey={pick.film.trailer_key} />
              <ImdbLink imdbId={pick.film.imdb_id} title={pick.film.title} year={pick.film.release_year} />
              {/* A rewatch is something you've seen, so you can vouch for it to friends. */}
              {isRewatch && state === "idle" && canRecommend && sharedId !== pick.film.id && (
                <button
                  className="inline-flex items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-3.5 py-1.5 text-sm font-medium text-accent transition hover:bg-accent/15"
                  onClick={() => setState("share")}
                >
                  <Send className="h-3.5 w-3.5" /> Recommend
                </button>
              )}
            </div>
          </div>

          <div className="relative mx-5 mt-5 border-t border-line pt-5">
            {isRewatch && (
              <p className={`text-sm ${pick.recs.length ? "mb-4" : ""} text-accent`}>
                {pick.mine?.reaction === 1 ? "Rewatch · you loved this one." : "Rewatch · you've seen this one."}
              </p>
            )}
            {pick.recs.length > 0 ? (
              <RecNotes recs={pick.recs} meId={me?.id} />
            ) : (
              !isRewatch && <p className="text-sm text-muted">From your list. You added this one yourself.</p>
            )}
          </div>

          {pick.film.overview && (
            <p className="relative mx-5 mt-5 line-clamp-4 border-t border-line pt-5 text-[15px] leading-relaxed text-muted">
              {pick.film.overview}
            </p>
          )}

          <div className="relative mx-5 mt-5 border-t border-line pt-5">
            <Providers
              providers={pick.film.providers_in}
              film={pick.film}
              onUpdated={(film) => setPick((p) => (p ? { ...p, film } : p))}
            />
          </div>

          <div className="relative p-5">
            {state === "chosen" ? (
              <div className="animate-rise text-center">
                <p className="display text-3xl">Enjoy 🍿</p>
                <p className="mt-1 text-sm text-muted">
                  It&apos;s under Continue watching on Home. Tap Finished? when you&apos;re done.
                </p>
                <Link href="/" className="btn-ghost mt-4">
                  Done
                </Link>
              </div>
            ) : state === "rate" ? (
              <Rate onRate={(r) => mark("watched", r)} />
            ) : state === "recommend" && me ? (
              <RecommendPrompt titleId={pick.film.id} meId={me.id} onDone={() => void draw(seen)} />
            ) : state === "share" && me ? (
              <RecommendPrompt
                titleId={pick.film.id}
                meId={me.id}
                loved={false}
                onDone={(shared) => {
                  if (shared) setSharedId(pick.film.id);
                  setState("idle");
                }}
              />
            ) : (
              <div className="space-y-2">
                <button
                  className="btn-primary w-full py-4"
                  // A rewatch keeps your earlier rating until you rate it again.
                  onClick={() => mark("watching", isRewatch ? (pick.mine?.reaction ?? null) : null)}
                  disabled={state === "picking"}
                >
                  <Play className="h-4 w-4" fill="currentColor" /> I&apos;ll watch this
                </button>
                {isRewatch ? (
                  <button className="btn-ghost w-full" onClick={reroll} disabled={rerollsLeft <= 0 || state === "picking"}>
                    <RotateCcw className="h-4 w-4" /> {rerollsLeft > 0 ? "Re-roll" : "Re-roll used"}
                  </button>
                ) : (
                  <div className="grid grid-cols-3 gap-2 [&>button]:gap-1.5 [&>button]:px-1 [&>button]:text-[13px] [&>button]:whitespace-nowrap">
                    <button className="btn-ghost" onClick={() => setState("rate")} disabled={state === "picking"}>
                      <Eye className="h-4 w-4" /> Seen it
                    </button>
                    <button className="btn-ghost" onClick={() => mark("dismissed")} disabled={state === "picking"}>
                      <X className="h-4 w-4" /> Not for me
                    </button>
                    <button className="btn-ghost" onClick={reroll} disabled={rerollsLeft <= 0 || state === "picking"}>
                      <RotateCcw className="h-4 w-4" /> {rerollsLeft > 0 ? "Re-roll" : "Used"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </article>
      )}

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
    </section>
  );
}

// Up to three fanned posters from the pool, like a hand of cards waiting to be drawn.
function StackedPosters({ posters }: { posters: string[] }) {
  const hand = posters.slice(0, 3);
  if (!hand.length) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-line text-faint">
        <Dices className="h-10 w-10" />
      </div>
    );
  }
  const poses = [
    "-translate-x-12 -rotate-[10deg] scale-[0.88] opacity-55",
    "translate-x-12 rotate-[10deg] scale-[0.88] opacity-55",
    "-rotate-2",
  ];
  // The last poster is the front card; earlier ones fan out behind it.
  const posed = hand.map((p, i) => ({ p, pose: i === hand.length - 1 ? poses[2] : poses[i] }));
  return (
    <>
      {posed.map(({ p, pose }) => (
        <div key={p} className={`absolute inset-0 ${pose}`}>
          <Poster path={p} title="" className="h-full w-full" />
        </div>
      ))}
    </>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="eyebrow mb-2">{label}</p>
      {children}
    </div>
  );
}

function Chips<T extends string | number | null>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
      {options.map((o) => (
        <button key={String(o.value)} className={o.value === value ? "chip-on" : "chip"} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function PickPage() {
  return (
    <Suspense>
      <Pick />
    </Suspense>
  );
}
