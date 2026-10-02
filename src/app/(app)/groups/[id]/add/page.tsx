"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Loader2, Send, ThumbsUp } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useMe } from "@/lib/useMe";
import { languageName } from "@/lib/format";
import type { Film, SearchResult } from "@/lib/types";
import { FilmSearch } from "@/components/FilmSearch";
import { MoodPicker } from "@/components/MoodPicker";
import { Poster } from "@/components/Poster";

type Seen = { title_id: string; reaction: -1 | 1 | null; updated_at: string; films: Film };
type MyRec = { group_id: string; title_id: string; note: string | null; moods: string[]; created_at: string };

// How many of your seen titles to show before "Show all".
const LIST_PREVIEW = 12;

const toResult = (f: Film): SearchResult => ({
  id: f.id,
  media_type: f.media_type,
  tmdb_id: f.tmdb_id,
  title: f.title,
  original_title: f.original_title ?? f.title,
  release_year: f.release_year,
  original_language: f.original_language ?? "",
  poster_path: f.poster_path,
});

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

  // Your seen titles, to recommend without searching again.
  const [seen, setSeen] = useState<Seen[] | null>(null);
  const [myRecs, setMyRecs] = useState<MyRec[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    supabase
      .from("groups")
      .select("name")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => setGroupName(data?.name ?? ""));
  }, [id, supabase]);

  useEffect(() => {
    if (!me) return;
    (async () => {
      const [s, r] = await Promise.all([
        supabase
          .from("user_films")
          .select("title_id, reaction, updated_at, films(*)")
          .eq("user_id", me.id)
          .eq("status", "watched")
          // .neq would also drop unrated rows (null), so spell out "not disliked".
          .or("reaction.is.null,reaction.eq.1")
          .order("updated_at", { ascending: false }),
        supabase
          .from("recommendations")
          .select("group_id, title_id, note, moods, created_at")
          .eq("recommended_by", me.id)
          .order("created_at", { ascending: false }),
      ]);
      setSeen((s.data as unknown as Seen[]) ?? []);
      setMyRecs((r.data as MyRec[]) ?? []);
    })();
  }, [me, supabase]);

  // Your latest note and moods for each title, from any group, to reuse here.
  const prior = useMemo(() => {
    const m = new Map<string, MyRec>();
    for (const r of myRecs) if (!m.has(r.title_id)) m.set(r.title_id, r);
    return m;
  }, [myRecs]);

  // Loved first, then most recently seen; minus what you've already recommended here.
  const fromList = useMemo(() => {
    const here = new Set(myRecs.filter((r) => r.group_id === id).map((r) => r.title_id));
    return (seen ?? [])
      .filter((s) => s.films && !here.has(s.title_id))
      .sort((a, b) => (b.reaction ?? 0) - (a.reaction ?? 0) || b.updated_at.localeCompare(a.updated_at));
  }, [seen, myRecs, id]);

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

  function choose(r: SearchResult) {
    const before = prior.get(r.id);
    setChosen(r);
    setNote(before?.note ?? "");
    setMoods(before?.moods ?? []);
    setError(null);
  }

  // You recommended it, so you've seen it: keep it out of your own picks.
  async function markSeen(titleIds: string[]) {
    await supabase.from("user_films").upsert(
      titleIds.map((t) => ({ user_id: me!.id, title_id: t, status: "watched", updated_at: new Date().toISOString() })),
      { onConflict: "user_id,title_id", ignoreDuplicates: true },
    );
  }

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
    await markSeen([chosen.id]);
    router.replace(`/groups/${id}`);
  }

  // Several at once from your list: no new notes, but your earlier ones come along.
  async function recommendPicked() {
    if (!me || !picked.length) return;
    if (picked.length === 1) {
      const s = fromList.find((x) => x.title_id === picked[0]);
      if (s) choose(toResult(s.films));
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("recommendations").insert(
      picked.map((t) => ({
        group_id: id,
        title_id: t,
        recommended_by: me.id,
        note: prior.get(t)?.note ?? null,
        moods: prior.get(t)?.moods ?? [],
      })),
    );
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    router.replace(`/groups/${id}`);
  }

  const toggle = (t: string) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));
  const shown = showAll ? fromList : fromList.slice(0, LIST_PREVIEW);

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
              <span>
                {prior.has(chosen.id) ? "Your note from another group. Edit it if you like." : "Optional, but it's the first thing friends read."}
              </span>
              <span>{note.length}/280</span>
            </p>
          </div>
          <MoodPicker value={moods} onChange={setMoods} />
          <button className="btn-primary w-full py-4" disabled={busy || mineAlready}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {busy ? "Adding…" : already.length > 0 && !mineAlready ? "Add my vote" : "Recommend"}
          </button>
        </form>
      ) : seen === null ? (
        <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-faint" />
      ) : (
        <>
          {fromList.length > 0 && (
            <div className="mt-6">
              <div className="flex items-baseline justify-between">
                <p className="eyebrow">From what you&apos;ve seen</p>
                <p className="text-xs text-faint">Tap one or several</p>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2.5">
                {shown.map((s) => {
                  const on = picked.includes(s.title_id);
                  return (
                    <button
                      key={s.title_id}
                      className="text-left"
                      onClick={() => toggle(s.title_id)}
                      aria-pressed={on}
                      aria-label={s.films.title}
                    >
                      <div className={`relative transition ${on ? "scale-[0.96]" : ""}`}>
                        <Poster
                          path={s.films.poster_path}
                          title={s.films.title}
                          size="w185"
                          className={on ? "ring-2 ring-accent" : ""}
                        />
                        {on ? (
                          <span className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-ink">
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </span>
                        ) : (
                          s.reaction === 1 && (
                            <span className="absolute top-1 right-1 rounded-full bg-black/70 p-1 text-good" aria-label="You loved it">
                              <ThumbsUp className="h-2.5 w-2.5" />
                            </span>
                          )
                        )}
                      </div>
                      <p className="mt-1 line-clamp-1 text-[11px] text-muted">{s.films.title}</p>
                    </button>
                  );
                })}
              </div>
              {fromList.length > LIST_PREVIEW && (
                <button className="btn-quiet mx-auto mt-2 flex" onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show fewer" : `Show all ${fromList.length}`}
                </button>
              )}
              {picked.length > 0 && (
                <div className="sticky bottom-28 z-20 mt-4 flex animate-rise items-center gap-3 rounded-2xl bg-accent px-4 py-3 text-accent-ink shadow-lg">
                  <p className="min-w-0 flex-1 text-sm font-semibold">
                    {picked.length} selected
                    {picked.length > 1 && <span className="font-normal"> · your earlier notes come along</span>}
                  </p>
                  <button
                    className="min-h-10 shrink-0 rounded-xl bg-accent-ink px-3.5 text-[13px] font-semibold text-accent"
                    onClick={recommendPicked}
                    disabled={busy}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : picked.length === 1 ? "Next" : `Recommend ${picked.length}`}
                  </button>
                </div>
              )}
              <p className="eyebrow mt-8">Or search for anything</p>
            </div>
          )}
          <FilmSearch
            onChoose={choose}
            autoFocus={fromList.length === 0}
            placeholder={fromList.length ? "Search for another title" : undefined}
          />
        </>
      )}

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
    </section>
  );
}
