"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Loader2, Search, Sparkles } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus } from "@/lib/filmStatus";
import { languageName } from "@/lib/format";
import { useLibrary, type LibRec } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Film, SearchResult } from "@/lib/types";
import type { MeaningMatch } from "@/app/api/search/meaning/route";
import { SeriesTag } from "@/components/FilmMeta";
import { FilmSheet } from "@/components/FilmSheet";
import { Poster } from "@/components/Poster";

type Open = { film: Film; recs: LibRec[]; start?: "recommend" };

const STATUS: Record<string, string> = {
  watchlist: "on your list",
  watching: "you're watching it",
  watched: "you've seen it",
  dismissed: "you skipped it",
};

// One search for everything: what your groups and list already have first, then all of TMDB.
export default function SearchPage() {
  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine, list, reload } = useLibrary();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Open | null>(null);
  const [meaning, setMeaning] = useState<MeaningMatch[]>([]);

  const term = q.trim().toLowerCase();

  useEffect(() => {
    if (term.length < 2) return;
    const t = setTimeout(async () => {
      setSearching(true);
      const res = await fetch(`/api/tmdb/search?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .catch(() => ({ error: "Search is unavailable right now" }));
      setSearching(false);
      if (res.error) return setError(res.error);
      setError(null);
      setResults(res.results);
    }, 350);
    return () => clearTimeout(t);
  }, [term]);

  // Titles from your groups and list that fit what you typed, by meaning as well as words
  // ("slow quiet romance"). Failures just hide the section; title search still works.
  useEffect(() => {
    if (term.length < 3) return;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/search/meaning?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .catch(() => ({}));
      setMeaning(res.results ?? []);
    }, 500);
    return () => clearTimeout(t);
  }, [term]);

  // Everything you can already see: group recommendations plus your own list.
  const known = useMemo(() => {
    const m = new Map<string, { film: Film; recs: LibRec[] }>();
    for (const f of films ?? []) m.set(f.film.id, { film: f.film, recs: f.recs });
    for (const e of list ?? []) if (!m.has(e.film.id)) m.set(e.film.id, { film: e.film, recs: [] });
    return m;
  }, [films, list]);

  const local = useMemo(() => {
    if (!term) return [];
    return [...known.values()].filter(
      ({ film }) => film.title.toLowerCase().includes(term) || film.original_title?.toLowerCase().includes(term),
    );
  }, [known, term]);

  const localIds = new Set(local.map((l) => l.film.id));
  const described = term.length < 3 ? [] : meaning.filter((m) => !localIds.has(m.film.id));

  const rest = term.length < 2 ? [] : results.filter((r) => !known.has(r.id));

  // The film must be in the shared cache before it can be listed or recommended.
  async function cache(id: string): Promise<Film | null> {
    const res = await fetch("/api/films", { method: "POST", body: JSON.stringify({ titleId: id }) })
      .then((r) => r.json())
      .catch(() => ({}));
    if (!res.film) setError(res.error ?? "Could not load this title");
    return res.film ?? null;
  }

  async function addToList(r: SearchResult) {
    if (!me) return;
    setBusy(r.id);
    const film = await cache(r.id);
    if (film) {
      const { error } = await setFilmStatus(supabase, me.id, r.id, "watchlist");
      if (error) setError(error.message);
      else setAdded(new Set(added).add(r.id));
    }
    setBusy(null);
  }

  async function openResult(r: SearchResult, start?: "recommend") {
    setBusy(r.id);
    const film = await cache(r.id);
    setBusy(null);
    if (film) setOpen({ film, recs: [], start });
  }

  const describe = (film: Film, recs: LibRec[]) => {
    const people = new Set(recs.map((r) => r.recommended_by)).size;
    const by =
      people > 1
        ? `${people} friends vouched`
        : people === 1
          ? recs[0].recommended_by === me?.id
            ? "you recommended it"
            : `recommended by ${recs[0].profiles?.display_name ?? "a friend"}`
          : null;
    const status = mine.get(film.id)?.status;
    return [film.release_year, languageName(film.original_language), by, status && !by?.startsWith("you") && STATUS[status]]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <section>
      <div className="flex items-center gap-2.5">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-faint" />
          <input
            className="input pl-11"
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              if (e.target.value.trim().length < 2) setResults([]);
              if (e.target.value.trim().length < 3) setMeaning([]);
            }}
            placeholder="Find a title, or describe a mood"
            aria-label="Find a film or series"
            enterKeyHint="search"
          />
          {searching && <Loader2 className="absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2 animate-spin text-faint" />}
        </label>
        <Link href="/" className="flex min-h-11 items-center text-sm text-accent">
          Cancel
        </Link>
      </div>

      {!term && (
        <p className="mt-8 text-center text-sm text-muted">
          Any film or series, any language. Or describe what you&apos;re in the mood for, like &ldquo;slow quiet
          romance&rdquo;, to search your groups and list by meaning.
        </p>
      )}

      {local.length > 0 && (
        <>
          <p className="eyebrow mt-7 mb-1.5">In your groups and list</p>
          <ul>
            {local.map(({ film, recs }) => (
              <li key={film.id}>
                <button
                  className="flex w-full items-center gap-3 rounded-2xl py-2 text-left transition active:bg-surface-2"
                  onClick={() => setOpen({ film, recs })}
                >
                  <Poster path={film.poster_path} title={film.title} size="w185" className="w-12 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{film.title}</span>
                    <span className="block text-xs text-faint">
                      {film.media_type === "tv" && <SeriesTag className="mr-1.5" />}
                      {describe(film, recs)}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-faint" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {described.length > 0 && (
        <>
          <p className="eyebrow mt-7 mb-1.5 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" /> Fits your description
          </p>
          <ul>
            {described.map(({ film, matched, note }) => {
              const recs = known.get(film.id)?.recs ?? [];
              return (
                <li key={film.id}>
                  <button
                    className="flex w-full items-center gap-3 rounded-2xl py-2 text-left transition active:bg-surface-2"
                    onClick={() => setOpen({ film, recs })}
                  >
                    <Poster path={film.poster_path} title={film.title} size="w185" className="w-12 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{film.title}</span>
                      <span className="block text-xs text-faint">
                        {film.media_type === "tv" && <SeriesTag className="mr-1.5" />}
                        {describe(film, recs)}
                      </span>
                      {matched === "note" && note && (
                        <span className="mt-0.5 block truncate text-xs text-muted italic">&ldquo;{note}&rdquo;</span>
                      )}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-faint" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {rest.length > 0 && (
        <>
          <p className="eyebrow mt-7 mb-1.5">{local.length || described.length ? "Everything else" : "Results"}</p>
          <ul>
            {rest.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => openResult(r)}>
                  <Poster path={r.poster_path} title={r.title} size="w185" className="w-12 shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{r.title}</span>
                    {r.original_title !== r.title && (
                      <span className="block truncate text-xs text-faint">{r.original_title}</span>
                    )}
                    <span className="block text-xs text-faint">
                      {r.media_type === "tv" && <SeriesTag className="mr-1.5" />}
                      {[r.release_year, languageName(r.original_language)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
                {busy === r.id ? (
                  <Loader2 className="mx-3 h-4 w-4 shrink-0 animate-spin text-faint" />
                ) : added.has(r.id) ? (
                  <span className="flex shrink-0 items-center gap-1 px-2 text-[13px] text-good">
                    <Check className="h-4 w-4" /> Listed
                  </span>
                ) : (
                  <>
                    <button
                      className="min-h-10 shrink-0 rounded-xl border border-line bg-surface-2 px-3 text-[13px] font-medium"
                      onClick={() => addToList(r)}
                      aria-label={`Add ${r.title} to my list`}
                    >
                      + List
                    </button>
                    <button
                      className="min-h-10 shrink-0 rounded-xl border border-accent/50 bg-accent/10 px-3 text-[13px] font-medium text-accent"
                      onClick={() => openResult(r, "recommend")}
                    >
                      Recommend
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {term.length >= 2 && !searching && !local.length && !described.length && !rest.length && !error && (
        <p className="mt-8 text-center text-sm text-muted">No matches.</p>
      )}
      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
      {term.length >= 2 && <p className="mt-8 text-center text-[10px] text-faint">Data from TMDB</p>}

      {open && me && (
        <FilmSheet
          film={open.film}
          recs={open.recs}
          mine={mine.get(open.film.id)}
          meId={me.id}
          start={open.start}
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
