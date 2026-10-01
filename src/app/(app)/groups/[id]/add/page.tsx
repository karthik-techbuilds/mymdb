"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Loader2, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useMe } from "@/lib/useMe";
import { languageName } from "@/lib/format";
import type { SearchResult } from "@/lib/types";
import { FilmSearch } from "@/components/FilmSearch";
import { MoodPicker } from "@/components/MoodPicker";
import { Poster } from "@/components/Poster";

export default function AddPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);

  const [groupName, setGroupName] = useState("");
  const [chosen, setChosen] = useState<SearchResult | null>(null);
  const [note, setNote] = useState("");
  const [moods, setMoods] = useState<string[]>([]);
  const [already, setAlready] = useState<{ recommended_by: string; profiles: { display_name: string | null } | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from("groups")
      .select("name")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => setGroupName(data?.name ?? ""));
  }, [id, supabase]);

  // Someone may have recommended it here already; adding yours counts as a vote.
  useEffect(() => {
    if (!chosen) return;
    supabase
      .from("recommendations")
      .select("recommended_by, profiles(display_name)")
      .eq("group_id", id)
      .eq("title_id", chosen.id)
      .then(({ data }) => setAlready((data as unknown as typeof already) ?? []));
  }, [chosen, id, supabase]);
  const mineAlready = already.some((r) => r.recommended_by === me?.id);

  async function recommend(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen || !me) return;
    setBusy(true);
    setError(null);
    const film = await fetch("/api/films", {
      method: "POST",
      body: JSON.stringify({ titleId: chosen.id }),
    }).then((r) => r.json());
    if (!film.film) {
      setBusy(false);
      return setError(film.error ?? "Could not load this title");
    }
    const { error } = await supabase.from("recommendations").insert({
      group_id: id,
      title_id: chosen.id,
      recommended_by: me.id,
      note: note.trim() || null,
      moods,
    });
    if (error) {
      setBusy(false);
      return setError(error.code === "23505" ? "You've already recommended this in this group." : error.message);
    }
    // You recommended it, so you've seen it: keep it out of your own picks.
    await supabase
      .from("user_films")
      .upsert(
        { user_id: me.id, title_id: chosen.id, status: "watched", updated_at: new Date().toISOString() },
        { onConflict: "user_id,title_id", ignoreDuplicates: true },
      );
    router.replace(`/groups/${id}`);
  }

  return (
    <section>
      <Link href={`/groups/${id}`} className="btn-quiet -ml-3">
        <ArrowLeft className="h-4 w-4" /> {groupName || "Back"}
      </Link>
      <p className="eyebrow mt-3">Recommend to {groupName || "the group"}</p>
      <h1 className="display mt-1 text-[40px] leading-[1.02]">
        {chosen ? (
          <>
            Why should they <span className="text-accent italic">watch it?</span>
          </>
        ) : (
          "Which film or series?"
        )}
      </h1>

      {chosen ? (
        <form onSubmit={recommend} className="mt-6 animate-rise space-y-5">
          <div className="card flex items-center gap-4 p-3">
            <Poster path={chosen.poster_path} title={chosen.title} size="w185" className="w-16 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="display text-2xl leading-tight">{chosen.title}</p>
              <p className="text-sm text-faint">
                {[chosen.release_year, languageName(chosen.original_language)].filter(Boolean).join("  ·  ")}
              </p>
            </div>
            <button type="button" className="btn-quiet text-accent" onClick={() => setChosen(null)}>
              Change
            </button>
          </div>
          {already.length > 0 && (
            <p className="rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-accent">
              {mineAlready
                ? "You've already recommended this here."
                : `Already recommended here by ${already.map((r) => r.profiles?.display_name ?? "someone").join(", ")}. Yours adds a vote, so it gets picked more often.`}
            </p>
          )}
          <div>
            <textarea
              id="note"
              className="input display min-h-32 text-xl leading-snug italic"
              maxLength={280}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Go in blind. The last 20 minutes are unreal."
              autoFocus
            />
            <p className="mt-1.5 flex justify-between text-xs text-faint">
              <span>Optional, but it&apos;s the first thing friends read.</span>
              <span>{note.length}/280</span>
            </p>
          </div>
          <MoodPicker value={moods} onChange={setMoods} />
          <button className="btn-primary w-full py-4" disabled={busy || mineAlready}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {busy ? "Adding…" : already.length > 0 && !mineAlready ? "Add my vote" : "Recommend"}
          </button>
        </form>
      ) : (
        <FilmSearch onChoose={setChosen} />
      )}

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
    </section>
  );
}
