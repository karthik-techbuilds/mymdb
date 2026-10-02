"use client";

import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { languageName } from "@/lib/format";
import type { SearchResult } from "@/lib/types";
import { SeriesTag } from "./FilmMeta";
import { Poster } from "./Poster";

// TMDB search box with results; calls onChoose with the tapped film.
export function FilmSearch({
  onChoose,
  autoFocus = true,
  placeholder = "Any film or series, any language",
}: {
  onChoose: (film: SearchResult) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const t = setTimeout(async () => {
      setSearching(true);
      const res = await fetch(`/api/tmdb/search?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .catch(() => ({ error: "Film search is unavailable right now" }));
      setSearching(false);
      if (res.error) return setError(res.error);
      setError(null);
      setResults(res.results);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <div className="relative mt-6">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-faint" />
        <input
          className="input pl-11"
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value.trim().length < 2) setResults([]);
          }}
          placeholder={placeholder}
          enterKeyHint="search"
        />
        {searching && <Loader2 className="absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2 animate-spin text-faint" />}
      </div>
      {error && <p className="mt-3 text-sm text-bad">{error}</p>}
      <ul className="mt-4 space-y-1">
        {results.map((r, i) => (
          <li key={r.id} className="animate-rise" style={{ animationDelay: `${i * 25}ms` }}>
            <button
              className="flex w-full items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-surface active:bg-surface-2"
              onClick={() => onChoose(r)}
            >
              <Poster path={r.poster_path} title={r.title} size="w185" className="w-12 shrink-0" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.title}</span>
                {r.original_title !== r.title && <span className="block truncate text-sm text-faint">{r.original_title}</span>}
                <span className="block text-xs text-faint">
                  {r.media_type === "tv" && <SeriesTag className="mr-1.5" />}
                  {[r.release_year, languageName(r.original_language)].filter(Boolean).join("  ·  ")}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-center text-[10px] text-faint">Film data from TMDB</p>
    </>
  );
}
