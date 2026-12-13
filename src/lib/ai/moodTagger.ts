import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MOODS } from "@/lib/moods";
import { getLlm, type JsonSchema } from "./llm";
import spec from "./prompts/mood_tagger.json";

// Suggest moods for a recommendation: classification into a fixed label set.
//
// The prompt lives in prompts/mood_tagger.json so that ai/eval_moods.py runs the exact
// same prompt; change it there, bump "version", and re-run the eval before shipping.
// "shots" > 0 adds that many tagged recommendations from the person's own groups as
// examples (few-shot). The eval decides whether that's worth the extra tokens.
//
// The model only suggests: the person sees the moods pre-selected and can change them.

const LABELS = Object.keys(spec.moods);
// The prompt's mood list must stay in step with the app's.
if (LABELS.join() !== MOODS.map((m) => m.value).join()) {
  throw new Error("prompts/mood_tagger.json moods are out of sync with src/lib/moods.ts");
}

const SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    moods: {
      type: "array",
      items: {
        type: "object",
        properties: { mood: { type: "string", enum: LABELS }, evidence: { type: "string" } },
        required: ["mood", "evidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["moods"],
  additionalProperties: false,
};

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
const clean = (s: string) => s.replace(/<\/?(title|note|example)\b[^>]*>/gi, "");

export type MoodSuggestion = { mood: string; evidence: string };

export async function suggestMoods(supabase: SupabaseClient, titleId: string, note: string): Promise<MoodSuggestion[]> {
  const llm = getLlm("moods");
  if (!llm) throw new Error("No LLM is configured (set the API key for the model chosen by LLM in .env.example)");

  const { data: doc } = await supabase.from("search_docs").select("content").eq("doc_key", `title:${titleId}`).maybeSingle();
  const title = doc?.content as string | undefined;
  if (!title) throw new Error("Unknown title");

  let examples = "";
  if (spec.shots > 0) {
    // Recent tagged recommendations from your groups (RLS), other titles only.
    const { data: recs } = await supabase
      .from("recommendations")
      .select("title_id, note, moods")
      .neq("title_id", titleId)
      .not("note", "is", null)
      .neq("moods", "{}")
      .order("created_at", { ascending: false })
      .limit(spec.shots);
    const ids = (recs ?? []).map((r) => `title:${r.title_id}`);
    const { data: docs } = ids.length
      ? await supabase.from("search_docs").select("doc_key, content").in("doc_key", ids)
      : { data: [] };
    const byKey = new Map((docs ?? []).map((d) => [d.doc_key as string, d.content as string]));
    const shown = (recs ?? []).filter((r) => byKey.has(`title:${r.title_id}`));
    if (shown.length) {
      examples =
        spec.examples_header +
        shown
          .map((r) =>
            fill(spec.example, {
              title: clean(byKey.get(`title:${r.title_id}`)!),
              note: clean(r.note as string),
              moods: (r.moods as string[]).join(", "),
            }),
          )
          .join("\n");
    }
  }

  const system = fill(spec.system, {
    max_moods: spec.max_moods,
    moods: Object.entries(spec.moods)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n"),
    examples,
  });
  const prompt = fill(spec.user, { title: clean(title), note: clean(note.trim()) || "(no note)" });
  const { data } = await llm.generateJson({ system, prompt, schema: SCHEMA, temperature: 0 });

  // Enforce what the schema asked for: known labels, no repeats, at most max_moods.
  const seen = new Set<string>();
  const raw = (data as { moods?: Partial<MoodSuggestion>[] })?.moods ?? [];
  return raw
    .filter((m) => typeof m?.mood === "string" && LABELS.includes(m.mood) && !seen.has(m.mood) && seen.add(m.mood))
    .slice(0, spec.max_moods)
    .map((m) => ({ mood: m.mood!, evidence: typeof m.evidence === "string" ? m.evidence : "" }));
}
