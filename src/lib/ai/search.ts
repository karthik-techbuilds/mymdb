import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEmbedder } from "./embeddings";

// Hybrid search over the reader's groups and list (search_titles, migration 0010), used by
// the search page (/api/search/meaning) and the agent's search_library tool.

// Results matched only by meaning (no keyword hit) below this cosine similarity are
// dropped, so a search doesn't come back padded with unrelated titles.
// Tune with ai/evaluate.py, which prints the similarities it sees.
export const MIN_SIMILARITY = 0.55;

export type SearchHit = {
  titleId: string;
  score: number;
  keywordRank: number | null;
  similarity: number | null;
  bestKind: "title" | "note";
  bestNote: string | null;
};

export type SearchFilters = { kind?: "movie" | "tv" | null; language?: string | null; maxRuntime?: number | null };

export async function searchLibrary(
  supabase: SupabaseClient,
  query: string,
  { filters = {}, limit = 8 }: { filters?: SearchFilters; limit?: number } = {},
): Promise<{ hits: SearchHit[]; mode: "hybrid" | "keyword" }> {
  // Without a working embedder, keyword search still answers.
  const embedder = getEmbedder();
  let embedding: number[] | null = null;
  if (embedder) {
    try {
      [embedding] = await embedder.embed([query], "query");
    } catch (e) {
      console.error(e);
    }
  }
  const mode = embedding ? "hybrid" : "keyword";

  const { data, error } = await supabase.rpc("search_titles", {
    p_query: query,
    p_embedding: embedding ? JSON.stringify(embedding) : null,
    p_model: embedder?.key ?? null,
    p_mode: mode,
    p_kind: filters.kind ?? null,
    p_language: filters.language ?? null,
    p_max_runtime: filters.maxRuntime ?? null,
    p_limit: 20,
  });
  if (error) throw error;

  type Row = {
    title_id: string;
    score: number;
    keyword_rank: number | null;
    similarity: number | null;
    best_kind: "title" | "note";
    best_note: string | null;
  };
  const hits = ((data ?? []) as Row[])
    .filter((r) => r.keyword_rank != null || (r.similarity ?? 0) >= MIN_SIMILARITY)
    .slice(0, limit)
    .map((r) => ({
      titleId: r.title_id,
      score: r.score,
      keywordRank: r.keyword_rank,
      similarity: r.similarity,
      bestKind: r.best_kind,
      bestNote: r.best_note,
    }));
  return { hits, mode };
}
