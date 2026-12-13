import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { searchLibrary } from "../search";
import { TOOL_SPECS } from "./spec";
import type { Film } from "@/lib/types";

// The agent's tools, run with the signed-in person's Supabase client, so row-level
// security limits them to exactly what that person sees in the app (least privilege).
// Same behaviour as the Python versions in ai/agent_tools.py.
//
// Results are small JSON with only what the model needs. Failures come back as
// {error: "..."} with a hint, so the model can recover instead of the turn crashing.

type Args = Record<string, unknown>;
export type ToolResult = unknown;

// The few fields of a title the model needs to choose and explain.
function summary(f: Film) {
  const stream = f.providers_in?.stream?.map((p) => p.name).slice(0, 4) ?? [];
  const base = {
    title_id: f.id,
    title: f.title,
    year: f.release_year,
    type: f.media_type === "tv" ? "series" : "film",
    language: f.original_language,
    genres: f.genres,
    stream_in_india: stream.length ? stream : null,
    overview: f.overview ? f.overview.slice(0, 280) : null,
  };
  return f.media_type === "tv"
    ? { ...base, seasons: f.seasons, episode_minutes: f.runtime }
    : { ...base, minutes: f.runtime };
}

// Friends' notes and verdicts from why_watch_sources rows, optionally capped for list results.
function friendsSay(rows: unknown, max = Infinity, chars = Infinity): string[] {
  type Src = { kind: string; label: string; content: string };
  return ((rows ?? []) as Src[])
    .filter((s) => s.kind === "note" || s.kind === "verdict")
    .slice(0, max)
    .map((s) => `${s.label}: ${s.content.length > chars ? s.content.slice(0, chars) + "…" : s.content}`);
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

export function makeTools(supabase: SupabaseClient, userId: string) {
  async function film(titleId: string): Promise<Film | null> {
    const { data } = await supabase.from("films").select("*").eq("id", titleId).maybeSingle();
    return (data as Film | null) ?? null;
  }

  // Titles as the model needs them to recommend: the summary, what friends said and the
  // person's own status. Returned by pick_title and search_library directly, so the model
  // can answer from one call instead of a title_details round per title (each round is a
  // model call, several seconds).
  async function withNotes(ids: string[]) {
    const [{ data: films }, { data: mine }, notes] = await Promise.all([
      supabase.from("films").select("*").in("id", ids),
      supabase.from("user_films").select("title_id, status, reaction").eq("user_id", userId).in("title_id", ids),
      Promise.all(ids.map((id) => supabase.rpc("why_watch_sources", { p_title_id: id, p_model: null }))),
    ]);
    const byId = new Map(((films ?? []) as Film[]).map((f) => [f.id, f]));
    const status = new Map(((mine ?? []) as { title_id: string; status: string; reaction: number | null }[]).map((m) => [m.title_id, m]));
    return ids.flatMap((id, i) => {
      const f = byId.get(id);
      if (!f) return [];
      const m = status.get(id);
      return [{
        ...summary(f),
        friends_say: friendsSay(notes[i].data, 3, 200),
        my_status: m ? { status: m.status, reaction: m.reaction } : null,
      }];
    });
  }

  const impl: Record<string, (a: Args) => Promise<ToolResult>> = {
    async pick_title(a) {
      const kind = str(a.kind);
      const count = Math.min(Math.max(int(a.count) ?? 2, 1), 3);
      const exclude = Array.isArray(a.exclude) ? a.exclude.filter((x): x is string => typeof x === "string") : [];
      const asked = {
        mood: str(a.mood),
        genre: str(a.genre),
        maxRuntime: kind === "tv" ? null : int(a.max_minutes),
        maxSeasons: kind === "movie" ? null : int(a.max_seasons),
        rewatch: str(a.rewatch) ?? "no",
      };

      // One draw per option, each excluding the ones before, so the model gets its options
      // in one call instead of one model round per pick.
      async function draw(f: typeof asked): Promise<string[]> {
        const ids: string[] = [];
        for (let i = 0; i < count; i++) {
          const { data: titleId, error } = await supabase.rpc("pick_film", {
            p_source: str(a.source) ?? "both",
            p_kind: kind,
            p_max_runtime: f.maxRuntime,
            p_max_seasons: f.maxSeasons,
            p_language: str(a.language),
            p_genre: f.genre,
            p_mood: f.mood,
            p_exclude: [...exclude, ...ids],
            p_rewatch: f.rewatch,
          });
          if (error) throw error;
          if (!titleId) break;
          ids.push(titleId as string);
        }
        return ids;
      }

      // Nothing fits? Loosen the softer filters here, one at a time, rather than leave the
      // model to retry (each retry is another model round). Language and kind stay: those
      // are what the person asked for. Say what was loosened so the answer can be honest.
      const steps: [string, Partial<typeof asked>][] = [
        ["mood", { mood: null }],
        ["genre", { genre: null }],
        ["length", { maxRuntime: null, maxSeasons: null }],
        ["include titles they've seen", { rewatch: "also" }],
      ];
      let filters = asked;
      const relaxed: string[] = [];
      let ids = await draw(filters);
      for (const [label, change] of steps) {
        if (ids.length) break;
        const next = { ...filters, ...change };
        if (JSON.stringify(next) === JSON.stringify(filters)) continue; // that filter wasn't set
        filters = next;
        relaxed.push(label);
        ids = await draw(filters);
      }
      if (!ids.length) return { result: "Nothing matches, even with mood, genre, length and rewatches relaxed. Try search_library or another language or kind." };
      const titles = await withNotes(ids);
      return relaxed.length ? { note: `Nothing matched every filter, so these relax: ${relaxed.join(", ")}. Tell the person.`, titles } : titles;
    },

    async search_library(a) {
      const query = str(a.query);
      if (!query) return { error: "query is required, e.g. 'slow quiet romance'" };
      const kind = str(a.kind);
      const { hits } = await searchLibrary(supabase, query, {
        limit: 5,
        filters: {
          kind: kind === "movie" || kind === "tv" ? kind : null,
          language: str(a.language),
          maxRuntime: int(a.max_minutes),
        },
      });
      if (!hits.length) return { result: "No titles in your groups or list match that." };
      return withNotes(hits.map((h) => h.titleId));
    },

    async title_details(a) {
      const titleId = str(a.title_id) ?? "";
      const f = await film(titleId);
      if (!f) return { error: `No title '${titleId}'. Use a title_id returned by another tool, like 'movie:123'.` };
      const [{ data: sources }, { data: mine }] = await Promise.all([
        supabase.rpc("why_watch_sources", { p_title_id: titleId, p_model: null }),
        supabase.from("user_films").select("status, reaction").eq("user_id", userId).eq("title_id", titleId).maybeSingle(),
      ]);
      return {
        ...summary(f),
        overview: f.overview,
        tagline: f.tagline,
        friends_say: friendsSay(sources),
        my_status: mine ?? null,
      };
    },

    async my_history(a) {
      const limit = Math.min(Math.max(int(a.limit) ?? 15, 1), 40);
      const { data, error } = await supabase
        .from("user_films")
        .select("status, reaction, updated_at, films(id, title, genres, original_language, runtime, media_type)")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      type Row = { status: string; reaction: number | null; films: Pick<Film, "id" | "title" | "genres" | "original_language"> | null };
      const verdict = (r: number | null) => (r === 1 ? "liked" : r === -1 ? "disliked" : null);
      return ((data ?? []) as unknown as Row[]).flatMap((r) =>
        r.films
          ? [{ title_id: r.films.id, title: r.films.title, status: r.status, verdict: verdict(r.reaction), genres: r.films.genres, language: r.films.original_language }]
          : [],
      );
    },

    async set_status(a) {
      const titleId = str(a.title_id) ?? "";
      const status = str(a.status);
      if (status !== "watchlist" && status !== "watching") return { error: "status must be 'watchlist' or 'watching'" };
      const { data: current } = await supabase
        .from("user_films")
        .select("status")
        .eq("user_id", userId)
        .eq("title_id", titleId)
        .maybeSingle();
      if (current?.status === "watched") return { error: "Already marked as watched; leaving it alone." };
      if (!(await film(titleId))) return { error: `No title '${titleId}'.` };
      const { error } = await supabase
        .from("user_films")
        .upsert(
          { user_id: userId, title_id: titleId, status, updated_at: new Date().toISOString() },
          { onConflict: "user_id,title_id" },
        );
      if (error) throw error;
      return { result: `${titleId} is now '${status}' on your list.` };
    },
  };

  // Run a tool with only its declared arguments; turn every failure into a message for the model.
  return async function runTool(name: string, args: Args): Promise<ToolResult> {
    const spec = TOOL_SPECS.find((t) => t.name === name);
    const fn = impl[name];
    if (!spec || !fn) return { error: `Unknown tool '${name}'. Available: ${TOOL_SPECS.map((t) => t.name).join(", ")}` };
    const allowed = new Set(Object.keys(spec.parameters.properties));
    const clean = Object.fromEntries(Object.entries(args ?? {}).filter(([k, v]) => allowed.has(k) && v != null));
    try {
      return await fn(clean);
    } catch (e) {
      const message = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : String(e);
      return { error: message };
    }
  };
}

export type RunTool = ReturnType<typeof makeTools>;
