"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowLeft, Bookmark, Check, Loader2, Play, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { setFilmStatus } from "@/lib/filmStatus";
import { languageName } from "@/lib/format";
import { useCanRecommend } from "@/lib/recommend";
import { useMe } from "@/lib/useMe";
import type { SearchResult } from "@/lib/types";
import { FilmSearch } from "@/components/FilmSearch";
import { Rate } from "@/components/FilmSheet";
import { Poster } from "@/components/Poster";
import { RecommendPrompt } from "@/components/RecommendPrompt";

// Add any film or series to your own list, no group needed: to watch, watching now, or seen.
export default function AddToListPage() {
  const router = useRouter();
  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const [chosen, setChosen] = useState<SearchResult | null>(null);
  const [step, setStep] = useState<"choose" | "rate" | "recommend" | "share">("choose");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const canRecommend = useCanRecommend(chosen?.id, me?.id);

  // The film has to be in the shared cache before it can go on a list.
  async function cache(): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/films", { method: "POST", body: JSON.stringify({ titleId: chosen!.id }) })
      .then((r) => r.json())
      .catch(() => ({}));
    if (res.film) return true;
    setBusy(false);
    setError(res.error ?? "Could not load this title");
    return false;
  }

  async function save(status: "watchlist" | "watching" | "watched", reaction: -1 | 1 | null = null) {
    if (!chosen || !me || !(await cache())) return;
    const { error } = await setFilmStatus(supabase, me.id, chosen.id, status, reaction);
    setBusy(false);
    if (error) return setError(error.message);
    if (status === "watched" && reaction === 1) return setStep("recommend");
    finish(
      status === "watchlist" ? "Added to your list" : status === "watching" ? "Added to Watching now" : "Marked as watched",
    );
  }

  async function share() {
    if (!(await cache())) return;
    setBusy(false);
    setStep("share");
  }

  // Stay on the page so adding several films in a row is quick.
  function finish(message: string) {
    setAdded(`${message}: ${chosen?.title}`);
    setChosen(null);
    setStep("choose");
  }

  return (
    <section>
      <Link href="/library?mode=mine" className="btn-quiet -ml-3">
        <ArrowLeft className="h-4 w-4" /> My list
      </Link>
      <p className="eyebrow mt-3">Your own list · private to you</p>
      <h1 className="display mt-1 text-[40px] leading-[1.02]">
        {chosen ? (
          <>
            {step === "share" ? "Share it" : "Where are you"} <span className="text-accent italic">{step === "share" ? "with friends." : "with it?"}</span>
          </>
        ) : (
          "Add a title"
        )}
      </h1>

      {added && !chosen && (
        <p className="mt-4 flex animate-rise items-center gap-2 rounded-2xl border border-good/30 bg-good/10 px-4 py-3 text-sm text-good">
          <Check className="h-4 w-4 shrink-0" /> {added}
          <button className="ml-auto text-xs underline underline-offset-2" onClick={() => router.push("/library?mode=mine&tab=watchlist")}>
            View list
          </button>
        </p>
      )}

      {chosen ? (
        <div className="mt-6 animate-rise space-y-5">
          <div className="card flex items-center gap-4 p-3">
            <Poster path={chosen.poster_path} title={chosen.title} size="w185" className="w-16 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="display text-2xl leading-tight">{chosen.title}</p>
              <p className="text-sm text-faint">
                {[chosen.release_year, languageName(chosen.original_language)].filter(Boolean).join("  ·  ")}
              </p>
            </div>
            {step === "choose" && (
              <button type="button" className="btn-quiet text-accent" onClick={() => setChosen(null)}>
                Change
              </button>
            )}
          </div>

          {step === "choose" && (
            <div className="grid gap-2">
              <button className="btn-primary py-4" onClick={() => save("watchlist")} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bookmark className="h-4 w-4" />} I want to watch it
              </button>
              <button className="btn-ghost" onClick={() => save("watching")} disabled={busy}>
                <Play className="h-4 w-4" /> I&apos;m watching it now
              </button>
              <button className="btn-ghost" onClick={() => setStep("rate")} disabled={busy}>
                <Check className="h-4 w-4" /> I&apos;ve already seen it
              </button>
              {canRecommend && (
                <button className="btn-ghost border-accent/40 text-accent" onClick={share} disabled={busy}>
                  <Send className="h-4 w-4" /> Recommend it to a group
                </button>
              )}
            </div>
          )}
          {step === "rate" && <Rate onRate={(r) => save("watched", r)} busy={busy} />}
          {step === "recommend" && me && (
            <RecommendPrompt
              titleId={chosen.id}
              meId={me.id}
              onDone={(shared) => finish(shared ? "Watched and recommended" : "Marked as watched")}
            />
          )}
          {step === "share" && me && (
            <RecommendPrompt
              titleId={chosen.id}
              meId={me.id}
              loved={false}
              onDone={(shared) => (shared ? finish("Recommended") : setStep("choose"))}
            />
          )}
        </div>
      ) : (
        <FilmSearch onChoose={(f) => { setAdded(null); setChosen(f); }} />
      )}

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
    </section>
  );
}
