"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dices, Eye, Play, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus } from "@/lib/filmStatus";
import { useMe } from "@/lib/useMe";
import { languageName } from "@/lib/format";
import { moodLabel } from "@/lib/moods";
import type { Film, FilmStatus } from "@/lib/types";
import { Backdrop } from "@/components/Backdrop";
import { FilmMeta } from "@/components/FilmMeta";
import { Rate } from "@/components/FilmSheet";
import { InstallHint } from "@/components/InstallHint";
import { NameForm } from "@/components/NameForm";
import { Poster } from "@/components/Poster";
import { Providers } from "@/components/Providers";
import { RecNotes } from "@/components/RecNotes";
import { RecommendPrompt } from "@/components/RecommendPrompt";
import { TrailerButton } from "@/components/TrailerButton";

// One re-roll is the point: the app decides, so you don't have to.
const REROLLS = 1;
// Long enough to feel like a draw, short enough not to annoy.
const SHUFFLE_MS = 1100;

const KINDS = [
  { label: "Films or series", value: null },
  { label: "Films", value: "movie" },
  { label: "Series", value: "tv" },
] as const;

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
const SOURCE_KEY = "reelpick.pick-source";

type PoolFilm = Pick<Film, "media_type" | "original_language" | "genres" | "poster_path"> | null;
type Pool = { title_id: string; moods: string[]; films: PoolFilm };
type ListPool = { title_id: string; status: "watchlist" | "watched"; reaction: -1 | 1 | null; films: PoolFilm };

const REWATCH = [
  { label: "New only", value: "no" },
  { label: "Include rewatches", value: "also" },
  { label: "Rewatch only", value: "only" },
] as const;
type Rewatch = (typeof REWATCH)[number]["value"];
type Rec = {
  note: string | null;
  moods: string[];
  recommended_by: string;
  profiles: { display_name: string | null } | null;
  groups: { name: string } | null;
};
type Choice = { film: Film; recs: Rec[]; mine: { status: FilmStatus; reaction: -1 | 1 | null } | null };

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export default function PickPage() {
  const { me, loading, reload } = useMe();
  const supabase = useMemo(() => createClient(), []);

  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [pool, setPool] = useState<Pool[]>([]);
  const [listPool, setListPool] = useState<ListPool[]>([]);

  const [group, setGroup] = useState<string | null>(null);
  const [kind, setKind] = useState<"movie" | "tv" | null>(null);
  const [maxRuntime, setMaxRuntime] = useState<number | null>(null);
  const [maxSeasons, setMaxSeasons] = useState<number | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [genre, setGenre] = useState<string | null>(null);
  const [mood, setMood] = useState<string | null>(null);
  const [source, setSource] = useState<Source>("both");
  const [rewatch, setRewatch] = useState<Rewatch>("no");
  const [showFilters, setShowFilters] = useState(false);

  const [pick, setPick] = useState<Choice | null>(null);
  const [seen, setSeen] = useState<string[]>([]); // re-rolled this round
  const [rerollsLeft, setRerollsLeft] = useState(REROLLS);
  const [state, setState] = useState<"idle" | "picking" | "empty" | "chosen" | "rate" | "recommend">("idle");
  const [shuffle, setShuffle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shuffleTimer = useRef<ReturnType<typeof setInterval> | null>(null);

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
      setGroups(g.data ?? []);
      // No groups yet: your own list is the only place to pick from.
      if (!g.data?.length) setSource("list");
      setPool((p.data as unknown as Pool[]) ?? []);
      setListPool((l.data as unknown as ListPool[]) ?? []);
    })();
  }, [me, supabase]);

  // Remember where this person likes to pick from.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SOURCE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore a per-device preference after mount
      if (saved === "both" || saved === "groups" || saved === "list") setSource(saved);
    } catch {}
  }, []);

  useEffect(
    () => () => {
      if (shuffleTimer.current) clearInterval(shuffleTimer.current);
    },
    [],
  );

  // Filter chips come from what's actually in the chosen source, most common first.
  const { languages, genres, moods, posters, size } = useMemo(() => {
    const lang = new Map<string, number>();
    const gen = new Map<string, number>();
    const md = new Map<string, number>();
    const posters = new Set<string>();
    const toWatch = listPool.filter((l) => l.status === "watchlist");
    const rewatchable = listPool.filter((l) => l.status === "watched" && l.reaction !== -1);
    const rows: { films: PoolFilm; moods: string[] }[] = [
      ...(rewatch !== "only" && source !== "list" ? pool : []),
      ...(rewatch !== "only" && source !== "groups" ? toWatch.map((l) => ({ ...l, moods: [] })) : []),
      ...(rewatch !== "no" ? rewatchable.map((l) => ({ ...l, moods: [] })) : []),
    ];
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (const r of rows) {
      if (r.films?.original_language) bump(lang, r.films.original_language);
      for (const g of r.films?.genres ?? []) bump(gen, g);
      for (const m of r.moods) bump(md, m);
      if (r.films?.poster_path) posters.add(r.films.poster_path);
    }
    const sort = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    return { languages: sort(lang), genres: sort(gen), moods: sort(md), posters: [...posters], size: rows.length };
  }, [pool, listPool, source, rewatch]);

  const activeFilters = [group, kind, maxRuntime, maxSeasons, language, genre, mood].filter((v) => v !== null).length;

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

  async function draw(exclude: string[]) {
    setState("picking");
    setError(null);
    setPick(null);
    setShowFilters(false);
    startShuffle();
    const minDelay = new Promise((r) => setTimeout(r, SHUFFLE_MS));

    const { data: titleId, error } = await supabase.rpc("pick_film", {
      p_source: source,
      p_group: source === "list" ? null : group,
      p_kind: kind,
      p_max_runtime: kind === "tv" ? null : maxRuntime,
      p_max_seasons: kind === "movie" ? null : maxSeasons,
      p_language: language,
      p_genre: genre,
      p_mood: mood,
      p_exclude: exclude,
      p_rewatch: rewatch,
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

  // A new filter means a new round: drop the current pick and restore the re-roll.
  function newRound() {
    setPick(null);
    setSeen([]);
    setRerollsLeft(REROLLS);
    setState("idle");
  }
  function filter<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      newRound();
    };
  }

  function clearFilters() {
    setGroup(null);
    setMaxRuntime(null);
    setLanguage(null);
    setGenre(null);
    setMood(null);
    setRewatch("no");
    setKind(null);
    setMaxSeasons(null);
    newRound();
  }

  function chooseSource(v: Source) {
    setSource(v);
    try {
      localStorage.setItem(SOURCE_KEY, v);
    } catch {}
    newRound();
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

  if (loading) {
    return <div className="mx-auto mt-24 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />;
  }

  if (me && !me.display_name) {
    return (
      <section className="animate-rise pt-16">
        <p className="eyebrow">Welcome to Reelpick</p>
        <h1 className="display mt-2 text-[44px] leading-[1.02]">What should friends call you?</h1>
        <p className="mt-3 mb-8 text-muted">Your name appears next to what you recommend.</p>
        <NameForm userId={me.id} onSaved={reload} />
      </section>
    );
  }

  if (groups && groups.length === 0 && listPool.length === 0) {
    return (
      <section className="animate-rise pt-16">
        <InstallHint />
        <p className="eyebrow">Hi {me?.display_name}</p>
        <h1 className="display mt-2 text-[44px] leading-[1.02]">
          Give Reelpick something <span className="text-accent italic">to pick from.</span>
        </h1>
        <p className="mt-4 text-muted">
          Add films you&apos;ve been meaning to watch, or join a group to get your friends&apos; must-watch films.
        </p>
        <div className="mt-8 grid gap-2">
          <Link href="/me/add" className="btn-primary w-full">
            Add films to my list
          </Link>
          <Link href="/groups" className="btn-ghost w-full">
            Start or join a group
          </Link>
        </div>
      </section>
    );
  }

  const isRewatch = pick?.mine?.status === "watched";

  const filterSummary = [
    rewatch !== "no" && REWATCH.find((x) => x.value === rewatch)?.label,
    rewatch !== "only" && source !== "both" && SOURCES.find((x) => x.value === source)?.label,
    source !== "list" && group && groups?.find((g) => g.id === group)?.name,
    kind && KINDS.find((k) => k.value === kind)?.label,
    kind !== "tv" && maxRuntime && RUNTIMES.find((r) => r.value === maxRuntime)?.label,
    kind !== "movie" && maxSeasons && SEASONS.find((x) => x.value === maxSeasons)?.label,
    language && languageName(language),
    genre,
    mood && moodLabel(mood),
  ].filter(Boolean);

  return (
    <section>
      <InstallHint />
      <p className="eyebrow">
        {greeting()}, {me?.display_name}
      </p>
      <h1 className="display mt-2 text-[44px] leading-[1.02]">
        What are we watching <span className="text-accent italic">tonight?</span>
      </h1>

      {/* Mood / filters */}
      <div className="mt-6">
        <div className="flex items-center gap-2">
          <button className={filterSummary.length ? "chip-on" : "chip"} onClick={() => setShowFilters(!showFilters)}>
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {filterSummary.length ? filterSummary.join(" · ") : "Any mood"}
            </span>
          </button>
          {activeFilters > 0 && (
            <button className="rounded-full p-1.5 text-faint hover:text-text" onClick={clearFilters} aria-label="Clear filters">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        {showFilters && (
          <div className="card mt-3 animate-rise space-y-4 p-4">
            <FilterRow label="Rewatches">
              <Chips
                options={REWATCH.map((x) => ({ label: x.label, value: x.value }))}
                value={rewatch}
                onChange={filter(setRewatch)}
              />
            </FilterRow>
            {rewatch !== "only" && groups && groups.length > 0 && (
              <FilterRow label="Pick from">
                <Chips
                  options={SOURCES.map((x) => ({ label: x.label, value: x.value }))}
                  value={source}
                  onChange={chooseSource}
                />
              </FilterRow>
            )}
            {rewatch !== "only" && source !== "list" && groups && groups.length > 1 && (
              <FilterRow label="Which group">
                <Chips
                  options={[{ label: "All groups", value: null }, ...groups.map((g) => ({ label: g.name, value: g.id }))]}
                  value={group}
                  onChange={filter(setGroup)}
                />
              </FilterRow>
            )}
            <FilterRow label="What">
              <Chips options={KINDS.map((k) => ({ label: k.label, value: k.value }))} value={kind} onChange={filter(setKind)} />
            </FilterRow>
            {kind !== "tv" && (
              <FilterRow label={kind ? "Length" : "Film length"}>
                <Chips
                  options={RUNTIMES.map((r) => ({ label: r.label, value: r.value }))}
                  value={maxRuntime}
                  onChange={filter(setMaxRuntime)}
                />
              </FilterRow>
            )}
            {kind !== "movie" && (
              <FilterRow label={kind ? "Seasons" : "Series size"}>
                <Chips
                  options={SEASONS.map((x) => ({ label: x.label, value: x.value }))}
                  value={maxSeasons}
                  onChange={filter(setMaxSeasons)}
                />
              </FilterRow>
            )}
            {languages.length > 1 && (
              <FilterRow label="Language">
                <Chips
                  options={[{ label: "Any", value: null }, ...languages.map((l) => ({ label: languageName(l), value: l }))]}
                  value={language}
                  onChange={filter(setLanguage)}
                />
              </FilterRow>
            )}
            {moods.length > 0 && (
              <FilterRow label="Mood">
                <Chips
                  options={[{ label: "Any", value: null }, ...moods.map((m) => ({ label: moodLabel(m), value: m }))]}
                  value={mood}
                  onChange={filter(setMood)}
                />
              </FilterRow>
            )}
            {genres.length > 1 && (
              <FilterRow label="Genre">
                <Chips
                  options={[{ label: "Any", value: null }, ...genres.map((g) => ({ label: g, value: g }))]}
                  value={genre}
                  onChange={filter(setGenre)}
                />
              </FilterRow>
            )}
          </div>
        )}
      </div>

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
            Nothing left to pick{activeFilters ? " with these filters" : ""}. Films you&apos;ve seen or skipped don&apos;t
            come back. Nudge your groups for more.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {activeFilters > 0 && (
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
        <article className="card relative mt-8 animate-reveal overflow-hidden">
          <Backdrop film={pick.film} className="h-52" />
          <div className="relative px-5 pt-24">
            <p className="eyebrow mb-3 text-accent/80">
              {isRewatch ? "Tonight's rewatch" : "Tonight's pick"}
            </p>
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
            <TrailerButton trailerKey={pick.film.trailer_key} className="mt-4" />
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
            <Providers providers={pick.film.providers_in} />
          </div>

          <div className="relative p-5">
            {state === "chosen" ? (
              <div className="animate-rise text-center">
                <p className="display text-3xl">Enjoy 🍿</p>
                <p className="mt-1 text-sm text-muted">
                  It&apos;s under Watching now in My list. Mark it finished there and rate it.
                </p>
                <button className="btn-ghost mt-4" onClick={newRound}>
                  Done
                </button>
              </div>
            ) : state === "rate" ? (
              <Rate onRate={(r) => mark("watched", r)} />
            ) : state === "recommend" && me ? (
              <RecommendPrompt titleId={pick.film.id} meId={me.id} onDone={() => void draw(seen)} />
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
