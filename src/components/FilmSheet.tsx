"use client";

import { useEffect, useMemo, useState } from "react";
import { Bookmark, Check, ThumbsDown, ThumbsUp, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus, type MyFilm } from "@/lib/filmStatus";
import type { LibRec } from "@/lib/useLibrary";
import type { Film } from "@/lib/types";
import { Backdrop } from "./Backdrop";
import { FilmMeta } from "./FilmMeta";
import { Poster } from "./Poster";
import { Providers } from "./Providers";
import { RecNotes } from "./RecNotes";
import { RecommendPrompt } from "./RecommendPrompt";
import { TrailerButton } from "./TrailerButton";

// Bottom sheet with everything about one film and what you can do with it.
export function FilmSheet({
  film: initialFilm,
  recs,
  mine,
  meId,
  onClose,
  onChanged,
}: {
  film: Film;
  recs: LibRec[];
  mine?: MyFilm;
  meId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [film, setFilm] = useState(initialFilm);
  const [rating, setRating] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [busy, setBusy] = useState(false);

  // Refresh India availability (and backdrop) in the background if stale.
  useEffect(() => {
    let live = true;
    fetch("/api/films", { method: "POST", body: JSON.stringify({ tmdbId: initialFilm.tmdb_id }) })
      .then((r) => r.json())
      .then((d) => live && d.film && setFilm(d.film))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initialFilm.tmdb_id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function act(fn: () => PromiseLike<unknown>) {
    setBusy(true);
    await fn();
    setBusy(false);
    setRating(false);
    onChanged();
  }

  async function set(status: Parameters<typeof setFilmStatus>[3], reaction: -1 | 1 | null = null) {
    setBusy(true);
    await setFilmStatus(supabase, meId, film.tmdb_id, status, reaction);
    setBusy(false);
    setRating(false);
    // A fresh 👍 is the moment to share it.
    if (status === "watched" && reaction === 1 && mine?.reaction !== 1) return setRecommending(true);
    onChanged();
  }

  const myRecs = recs.filter((r) => r.recommended_by === meId);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal aria-label={film.title}>
      <button className="absolute inset-0 animate-fade bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <div className="relative max-h-[92dvh] w-full max-w-xl animate-sheet overflow-y-auto rounded-t-[28px] border border-b-0 border-line bg-surface pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <Backdrop film={film} className="h-56" />
        <button
          onClick={onClose}
          className="absolute top-4 right-4 z-10 rounded-full bg-black/50 p-2 text-text backdrop-blur"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="relative mx-auto mt-2 h-1 w-10 rounded-full bg-white/25" />

        <div className="relative px-5 pt-24">
          <div className="flex items-end gap-4">
            <Poster path={film.poster_path} title={film.title} className="w-28 shrink-0" />
            <div className="min-w-0 pb-1">
              <h2 className="display text-[32px] leading-[1.05]">{film.title}</h2>
              {film.original_title && film.original_title !== film.title && (
                <p className="mt-1 text-sm text-faint">{film.original_title}</p>
              )}
            </div>
          </div>
          <FilmMeta film={film} className="mt-4" />
          <TrailerButton trailerKey={film.trailer_key} className="mt-4" />
          {film.tagline && <p className="display mt-4 text-lg text-accent/90 italic">{film.tagline}</p>}
          {film.overview && <p className="mt-3 text-[15px] leading-relaxed text-muted">{film.overview}</p>}

          {recs.length > 0 && (
            <div className="mt-6 border-t border-line pt-5">
              <p className="eyebrow mb-3">Recommended by</p>
              <RecNotes recs={recs} meId={meId} />
            </div>
          )}

          <div className="mt-6 border-t border-line pt-5">
            <Providers providers={film.providers_in} />
          </div>

          <div className="mt-6 space-y-2">
            {recommending ? (
              <RecommendPrompt tmdbId={film.tmdb_id} meId={meId} onDone={onChanged} />
            ) : rating ? (
              <Rate onRate={(r) => set("watched", r)} busy={busy} />
            ) : mine?.status === "watched" ? (
              <>
                <p className="eyebrow mb-1 text-center">You&apos;ve seen this · how was it?</p>
                <div className="grid grid-cols-3 gap-2">
                  <button className={mine.reaction === 1 ? "btn-primary" : "btn-ghost"} onClick={() => set("watched", 1)} disabled={busy}>
                    <ThumbsUp className="h-4 w-4" />
                  </button>
                  <button className={mine.reaction === -1 ? "btn-primary" : "btn-ghost"} onClick={() => set("watched", -1)} disabled={busy}>
                    <ThumbsDown className="h-4 w-4" />
                  </button>
                  <button className="btn-ghost text-sm" onClick={() => set("watchlist")} disabled={busy}>
                    Not yet
                  </button>
                </div>
              </>
            ) : mine?.status === "watchlist" ? (
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-primary" onClick={() => setRating(true)} disabled={busy}>
                  <Check className="h-4 w-4" /> Watched it
                </button>
                <button className="btn-ghost" onClick={() => set(null)} disabled={busy}>
                  Remove from list
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-primary" onClick={() => set("watchlist")} disabled={busy}>
                  <Bookmark className="h-4 w-4" /> Add to my list
                </button>
                <button className="btn-ghost" onClick={() => setRating(true)} disabled={busy}>
                  Seen it
                </button>
              </div>
            )}
            {!recommending && myRecs.map((r) => (
              <button
                key={r.id}
                className="btn-quiet w-full"
                disabled={busy}
                onClick={() => {
                  if (confirm(`Remove your recommendation from ${r.groups?.name}?`)) {
                    void act(() => supabase.from("recommendations").delete().eq("id", r.id));
                  }
                }}
              >
                <Trash2 className="h-4 w-4" /> Remove my recommendation from {r.groups?.name}
              </button>
            ))}
          </div>
          <p className="mt-6 text-center text-[10px] text-faint">Film data from TMDB</p>
        </div>
      </div>
    </div>
  );
}

export function Rate({ onRate, busy }: { onRate: (r: -1 | 1 | null) => void; busy?: boolean }) {
  return (
    <div className="animate-rise">
      <p className="display mb-3 text-center text-2xl">Did you like it?</p>
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-ghost" onClick={() => onRate(1)} disabled={busy}>
          <ThumbsUp className="h-4 w-4 text-good" /> Yes
        </button>
        <button className="btn-ghost" onClick={() => onRate(-1)} disabled={busy}>
          <ThumbsDown className="h-4 w-4 text-bad" /> No
        </button>
        <button className="btn-ghost text-sm text-muted" onClick={() => onRate(null)} disabled={busy}>
          Skip
        </button>
      </div>
    </div>
  );
}
