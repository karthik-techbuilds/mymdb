"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send, Sparkles } from "lucide-react";
import { openGroups, type OpenGroup } from "@/lib/recommend";
import { createClient } from "@/lib/supabase/client";
import { MoodPicker } from "./MoodPicker";

// Shares a title with your groups: after a 👍 ("Loved it? Recommend it."), or from a
// Recommend button (`loved` off).
// As a "vouch", it adds you as another recommender in groups where someone
// already recommended it: each extra recommender is a vote and makes it more
// likely to be picked.
export function RecommendPrompt({
  titleId,
  meId,
  onDone,
  vouchIn,
  loved = true,
}: {
  titleId: string;
  meId: string;
  onDone: (recommended: boolean) => void;
  vouchIn?: string[]; // group ids to limit to; set when vouching
  loved?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [groups, setGroups] = useState<OpenGroup[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [moods, setMoods] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggested, setSuggested] = useState(false);

  // AI suggests moods from the title and your note; you keep the final say.
  async function suggest() {
    setSuggesting(true);
    const res = await fetch("/api/ai/moods", { method: "POST", body: JSON.stringify({ titleId, note }) })
      .then((r) => r.json())
      .catch(() => ({}));
    setSuggesting(false);
    if (!res.suggestions?.length) return setError(res.error ?? "No suggestions this time.");
    setError(null);
    setMoods(res.suggestions.map((s: { mood: string }) => s.mood));
    setSuggested(true);
  }

  useEffect(() => {
    (async () => {
      const open = (await openGroups(supabase, titleId, meId)).filter((x) => !vouchIn || vouchIn.includes(x.id));
      setGroups(open);
      if (open.length === 1) setChosen([open[0].id]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- vouchIn is a fresh array each render
  }, [meId, supabase, titleId]);

  // The form can open below the fold, at the end of a long title sheet.
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (groups?.length) void form.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [groups]);

  // Nowhere left to recommend it (no groups, or already recommended everywhere).
  const skipped = useRef(false);
  useEffect(() => {
    if (groups && groups.length === 0 && !skipped.current) {
      skipped.current = true;
      onDone(false);
    }
  }, [groups, onDone]);

  async function send() {
    if (!chosen.length) return setError("Pick the group(s) to share it with.");
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("recommendations").insert(
      chosen.map((group_id) => ({ group_id, title_id: titleId, recommended_by: meId, note: note.trim() || null, moods })),
    );
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    // Recommending means you've seen it; keep any status you already set.
    await supabase
      .from("user_films")
      .upsert(
        { user_id: meId, title_id: titleId, status: "watched", updated_at: new Date().toISOString() },
        { onConflict: "user_id,title_id", ignoreDuplicates: true },
      );
    setBusy(false);
    onDone(true);
  }

  if (!groups?.length) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-faint" />;

  return (
    <div ref={form} className="animate-rise space-y-4">
      <div className="text-center">
        {vouchIn ? (
          <>
            <p className="display text-[28px] leading-tight">
              Vouch for it <span className="text-accent italic">too.</span>
            </p>
            <p className="mt-1 text-sm text-muted">Add your name. Titles more people vouch for get picked more often.</p>
          </>
        ) : (
          <>
            <p className="display text-[28px] leading-tight">
              {loved ? "Loved it?" : "Worth watching?"} <span className="text-accent italic">Recommend it.</span>
            </p>
            <p className="mt-1 text-sm text-muted">Your friends will see it, with your note.</p>
          </>
        )}
      </div>
      {groups.length > 1 && (
        <div className="flex flex-wrap justify-center gap-2">
          {groups.map((g) => {
            const on = chosen.includes(g.id);
            return (
              <button
                key={g.id}
                className={on ? "chip-on" : "chip"}
                onClick={() => {
                  setChosen(on ? chosen.filter((x) => x !== g.id) : [...chosen, g.id]);
                  setError(null);
                }}
              >
                {g.name}
              </button>
            );
          })}
        </div>
      )}
      <textarea
        className="input display min-h-24 text-lg leading-snug italic"
        maxLength={280}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={vouchIn ? "Add your own note (optional)" : "Why should they watch it? (optional)"}
      />
      <MoodPicker
        value={moods}
        onChange={(v) => {
          setMoods(v);
          setSuggested(false);
        }}
        hint={suggested ? "suggested by AI from your note, tap to change" : undefined}
        action={
          <button
            type="button"
            className="flex min-h-9 shrink-0 items-center gap-1 text-[13px] text-accent disabled:opacity-50"
            onClick={suggest}
            disabled={suggesting}
          >
            {suggesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Suggest
          </button>
        }
      />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={() => onDone(false)} disabled={busy}>
          Not now
        </button>
        <button className="btn-primary" onClick={send} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {vouchIn ? "Vouch" : "Recommend"}
        </button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
    </div>
  );
}
