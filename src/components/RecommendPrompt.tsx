"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { MoodPicker } from "./MoodPicker";

type G = { id: string; name: string };

// "Loved it? Recommend it." Shown after a 👍; one tap shares the film with a group.
export function RecommendPrompt({
  tmdbId,
  meId,
  onDone,
}: {
  tmdbId: number;
  meId: string;
  onDone: (recommended: boolean) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [groups, setGroups] = useState<G[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [moods, setMoods] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [g, mine] = await Promise.all([
        supabase.from("groups").select("id, name").order("name"),
        supabase.from("recommendations").select("group_id").eq("tmdb_id", tmdbId).eq("recommended_by", meId),
      ]);
      const already = new Set((mine.data ?? []).map((r) => r.group_id as string));
      const open = (g.data ?? []).filter((x) => !already.has(x.id));
      setGroups(open);
      if (open.length === 1) setChosen([open[0].id]);
    })();
  }, [meId, supabase, tmdbId]);

  // Nowhere left to recommend it (no groups, or already recommended everywhere).
  const skipped = useRef(false);
  useEffect(() => {
    if (groups && groups.length === 0 && !skipped.current) {
      skipped.current = true;
      onDone(false);
    }
  }, [groups, onDone]);

  async function send() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("recommendations").insert(
      chosen.map((group_id) => ({ group_id, tmdb_id: tmdbId, recommended_by: meId, note: note.trim() || null, moods })),
    );
    setBusy(false);
    if (error) return setError(error.message);
    onDone(true);
  }

  if (!groups?.length) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-faint" />;

  return (
    <div className="animate-rise space-y-4">
      <div className="text-center">
        <p className="display text-[28px] leading-tight">
          Loved it? <span className="text-accent italic">Recommend it.</span>
        </p>
        <p className="mt-1 text-sm text-muted">Your friends will see it, with your note.</p>
      </div>
      {groups.length > 1 && (
        <div className="flex flex-wrap justify-center gap-2">
          {groups.map((g) => {
            const on = chosen.includes(g.id);
            return (
              <button
                key={g.id}
                className={on ? "chip-on" : "chip"}
                onClick={() => setChosen(on ? chosen.filter((x) => x !== g.id) : [...chosen, g.id])}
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
        placeholder="Why should they watch it? (optional)"
      />
      <MoodPicker value={moods} onChange={setMoods} />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={() => onDone(false)} disabled={busy}>
          Not now
        </button>
        <button className="btn-primary" onClick={send} disabled={busy || chosen.length === 0}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Recommend
        </button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
    </div>
  );
}
