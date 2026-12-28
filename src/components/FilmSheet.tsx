"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, Check, Play, Send, ThumbsDown, ThumbsUp, Trash2, UserPlus, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus, type MyFilm } from "@/lib/filmStatus";
import { useCanRecommend } from "@/lib/recommend";
import type { LibRec } from "@/lib/useLibrary";
import type { Film } from "@/lib/types";
import { Backdrop } from "./Backdrop";
import { FilmMeta } from "./FilmMeta";
import { Poster } from "./Poster";
import { Providers } from "./Providers";
import { RecNotes } from "./RecNotes";
import { RecommendPrompt } from "./RecommendPrompt";
import { WhyWatch } from "./WhyWatch";
import { ImdbLink, TrailerButton } from "./TrailerButton";

// Bottom sheet with everything about one film and what you can do with it.
export function FilmSheet({
  film: initialFilm,
  recs,
  mine,
  meId,
  onClose,
  onChanged,
  start,
}: {
  film: Film;
  recs: LibRec[];
  mine?: MyFilm;
  meId: string;
  onClose: () => void;
  onChanged: () => void;
  // Open straight on "Did you like it?" or the recommend form.
  start?: "rate" | "recommend";
}) {
  const supabase = useMemo(() => createClient(), []);
  const [film, setFilm] = useState(initialFilm);
  const [rating, setRating] = useState(start === "rate");
  // How the recommend form was opened: after a 👍, or from a Recommend button.
  const [recommending, setRecommending] = useState<"loved" | "button" | null>(start === "recommend" ? "button" : null);
  const [sent, setSent] = useState(false);
  const canRecommend = useCanRecommend(film.id, meId);
  const [vouching, setVouching] = useState(false);
  const [busy, setBusy] = useState(false);

  // Refresh India availability (and backdrop) in the background if stale.
  useEffect(() => {
    let live = true;
    fetch("/api/films", { method: "POST", body: JSON.stringify({ titleId: initialFilm.id }) })
      .then((r) => r.json())
      .then((d) => live && d.film && setFilm(d.film))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initialFilm.id]);

  // Once something has been saved, closing also refreshes the page underneath.
  const close = useCallback(() => {
    if (sent) onChanged();
    onClose();
  }, [sent, onChanged, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [close]);

  async function act(fn: () => PromiseLike<unknown>) {
    setBusy(true);
    await fn();
    setBusy(false);
    setRating(false);
    onChanged();
  }

  async function set(status: Parameters<typeof setFilmStatus>[3], reaction: -1 | 1 | null = null) {
    setBusy(true);
    await setFilmStatus(supabase, meId, film.id, status, reaction);
    setBusy(false);
    setRating(false);
    // A fresh 👍 is the moment to share it.
    if (status === "watched" && reaction === 1 && mine?.reaction !== 1) return setRecommending("loved");
    onChanged();
  }

  const myRecs = recs.filter((r) => r.recommended_by === meId);
  // Groups where someone recommended this and you haven't yet: you can add your vote.
  const vouchGroups = [...new Set(recs.map((r) => r.group_id))].filter(
    (g) => !myRecs.some((r) => r.group_id === g),
  );
  const prompting = !!recommending || vouching || rating || sent;

  function promptDone(recommended: boolean) {
    if (recommended) return setSent(true);
    // "Not now" after a 👍 still has the rating to show; otherwise go back to the title.
    if (recommending === "loved") onChanged();
    setRecommending(null);
    setVouching(false);
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal aria-label={film.title}>
      <button className="absolute inset-0 animate-fade bg-black/70 backdrop-blur-sm" onClick={close} aria-label="Close" />
      <div className="relative max-h-[92dvh] w-full max-w-xl animate-sheet overflow-y-auto rounded-t-[28px] border border-b-0 border-line bg-surface pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <Backdrop film={film} className="h-56" />
        <button
          onClick={close}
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
          <div className="mt-4 flex flex-wrap gap-2">
            <TrailerButton trailerKey={film.trailer_key} />
            <ImdbLink imdbId={film.imdb_id} title={film.title} year={film.release_year} />
            {canRecommend && !prompting && (
              <button
                className="inline-flex items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-3.5 py-1.5 text-sm font-medium text-accent transition hover:bg-accent/15"
                onClick={() => setRecommending("button")}
                disabled={busy}
              >
                <Send className="h-3.5 w-3.5" /> Recommend
              </button>
            )}
          </div>
          {film.tagline && <p className="display mt-4 text-lg text-accent/90 italic">{film.tagline}</p>}
          {film.overview && <p className="mt-3 text-[15px] leading-relaxed text-muted">{film.overview}</p>}
          {/* Only useful before you've seen it. key: a new title starts fresh. */}
          {mine?.status !== "watched" && <WhyWatch key={film.id} titleId={film.id} />}

          {recs.length > 0 && (
            <div className="mt-6 border-t border-line pt-5">
              <p className="eyebrow mb-3">
                Recommended by {recs.length > 1 ? `${recs.length} people` : ""}
              </p>
              <RecNotes recs={recs} meId={meId} />
            </div>
          )}

          <div className="mt-6 border-t border-line pt-5">
            <Providers providers={film.providers_in} film={film} onUpdated={setFilm} />
          </div>

          <div className="mt-6 space-y-2">
            {sent ? (
              <div className="animate-rise text-center" role="status">
                <p className="display text-[28px] leading-tight">
                  Recommended<span className="text-accent italic">.</span>
                </p>
                <p className="mt-1 text-sm text-muted">Your friends will see it in the group.</p>
                <button className="btn-primary mt-4 w-full" onClick={close}>
                  Done
                </button>
              </div>
            ) : recommending ? (
              <RecommendPrompt titleId={film.id} meId={meId} loved={recommending === "loved"} onDone={promptDone} />
            ) : vouching ? (
              <RecommendPrompt titleId={film.id} meId={meId} vouchIn={vouchGroups} onDone={promptDone} />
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
            ) : mine?.status === "watching" ? (
              <>
                <p className="eyebrow mb-1 text-center text-accent/80">You&apos;re watching this</p>
                <div className="grid grid-cols-2 gap-2">
                  <button className="btn-primary" onClick={() => setRating(true)} disabled={busy}>
                    <Check className="h-4 w-4" /> Finished it
                  </button>
                  <button className="btn-ghost" onClick={() => set("watchlist")} disabled={busy}>
                    Back to my list
                  </button>
                </div>
              </>
            ) : mine?.status === "watchlist" ? (
              <div className="grid grid-cols-3 gap-2 [&>button]:px-2 [&>button]:text-sm">
                <button className="btn-primary" onClick={() => set("watching")} disabled={busy}>
                  <Play className="h-4 w-4" /> Start
                </button>
                <button className="btn-ghost" onClick={() => setRating(true)} disabled={busy}>
                  <Check className="h-4 w-4" /> Seen it
                </button>
                <button className="btn-ghost" onClick={() => set(null)} disabled={busy}>
                  Remove
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2 [&>button]:px-2 [&>button]:text-sm">
                <button className="btn-primary" onClick={() => set("watchlist")} disabled={busy}>
                  <Bookmark className="h-4 w-4" /> My list
                </button>
                <button className="btn-ghost" onClick={() => set("watching")} disabled={busy}>
                  <Play className="h-4 w-4" /> Watching
                </button>
                <button className="btn-ghost" onClick={() => setRating(true)} disabled={busy}>
                  <Check className="h-4 w-4" /> Seen it
                </button>
              </div>
            )}
            {!prompting && vouchGroups.length > 0 && (
              <button className="btn-ghost w-full border-accent/40 text-accent" onClick={() => setVouching(true)} disabled={busy}>
                <UserPlus className="h-4 w-4" /> Vouch for it too
              </button>
            )}
            {!prompting && myRecs.map((r) => (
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
          <p className="mt-6 text-center text-[10px] text-faint">Data from TMDB</p>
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
