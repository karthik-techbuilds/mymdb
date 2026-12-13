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

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

export function makeTools(supabase: SupabaseClient, userId: string) {
  async function film(titleId: string): Promise<Film | null> {
    const { data } = await supabase.from("films").select("*").eq("id", titleId).maybeSingle();
    return (data as Film | null) ?? null;
  }

  const impl: Record<string, (a: Args) => Promise<ToolResult>> = {
    async pick_title(a) {
      const kind = str(a.kind);
      const { data: titleId, error } = await supabase.rpc("pick_film", {
        p_source: str(a.source) ?? "both",
        p_kind: kind,
        p_max_runtime: kind === "tv" ? null : int(a.max_minutes),
        p_max_seasons: kind === "movie" ? null : int(a.max_seasons),
        p_language: str(a.language),
        p_genre: str(a.genre),
        p_mood: str(a.mood),
        p_exclude: Array.isArray(a.exclude) ? a.exclude.filter((x): x is string => typeof x === "string") : [],
        p_rewatch: str(a.rewatch) ?? "no",
      });
      if (error) throw error;
      if (!titleId) return { result: "Nothing matches these filters. Try loosening one (mood and genre are the strictest)." };
      const f = await film(titleId as string);
      return f ? summary(f) : { error: `${titleId} not found` };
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
      const { data } = await supabase.from("films").select("*").in("id", hits.map((h) => h.titleId));
      const byId = new Map(((data ?? []) as Film[]).map((f) => [f.id, f]));
      return hits.flatMap((h) => {
        const f = byId.get(h.titleId);
        return f ? [{ ...summary(f), matched_friend_note: h.bestNote }] : [];
      });
    },

    async title_details(a) {
      const titleId = str(a.title_id) ?? "";
      const f = await film(titleId);
      if (!f) return { error: `No title '${titleId}'. Use a title_id returned by another tool, like 'movie:123'.` };
      const [{ data: sources }, { data: mine }] = await Promise.all([
        supabase.rpc("why_watch_sources", { p_title_id: titleId, p_model: null }),
        supabase.from("user_films").select("status, reaction").eq("user_id", userId).eq("title_id", titleId).maybeSingle(),
      ]);
      type Src = { kind: string; label: string; content: string };
      return {
        ...summary(f),
        overview: f.overview,
        tagline: f.tagline,
        friends_say: ((sources ?? []) as Src[])
          .filter((s) => s.kind === "note" || s.kind === "verdict")
          .map((s) => `${s.label}: ${s.content}`),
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
