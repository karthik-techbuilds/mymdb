import { after, NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getEmbedder } from "@/lib/ai/embeddings";
import { embedPending } from "@/lib/ai/indexer";
import type { Film } from "@/lib/types";

// Results matched only by meaning (no keyword hit) below this cosine similarity are
// dropped, so a title search doesn't come back padded with unrelated films.
// Tune with ai/evaluate.py, which prints the similarities it sees.
const MIN_SIMILARITY = 0.55;
const MAX_RESULTS = 8;

export type MeaningMatch = {
  film: Film;
  score: number;
  similarity: number | null;
  matched: "title" | "note";
  note: string | null;
};

// Titles from your groups and list that fit a description, e.g. "slow quiet romance".
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 300) ?? "";
  if (q.length < 3) return NextResponse.json({ results: [] });

  // Without a working embedder, keyword search still answers.
  const embedder = getEmbedder();
  let embedding: number[] | null = null;
  if (embedder) {
    try {
      [embedding] = await embedder.embed([q], "query");
    } catch (e) {
      console.error(e);
    }
    after(() => embedPending(embedder).catch((e) => console.error("embedPending", e)));
  }

  const { data, error } = await supabase.rpc("search_titles", {
    p_query: q,
    p_embedding: embedding ? JSON.stringify(embedding) : null,
    p_model: embedder?.key ?? null,
    p_mode: embedding ? "hybrid" : "keyword",
    p_limit: 20,
  });
  if (error) {
    console.error(error);
    return NextResponse.json({ error: "Search is unavailable right now" }, { status: 502 });
  }

  type Row = {
    title_id: string;
    score: number;
    keyword_rank: number | null;
    similarity: number | null;
    best_kind: "title" | "note";
    best_note: string | null;
  };
  const rows = ((data ?? []) as Row[])
    .filter((r) => r.keyword_rank != null || (r.similarity ?? 0) >= MIN_SIMILARITY)
    .slice(0, MAX_RESULTS);
  if (!rows.length) return NextResponse.json({ results: [], mode: embedding ? "hybrid" : "keyword" });

  const { data: films } = await supabase
    .from("films")
    .select("*")
    .in(
      "id",
      rows.map((r) => r.title_id),
    );
  const byId = new Map(((films ?? []) as Film[]).map((f) => [f.id, f]));

  const results: MeaningMatch[] = rows.flatMap((r) => {
    const film = byId.get(r.title_id);
    return film
      ? [{ film, score: r.score, similarity: r.similarity, matched: r.best_kind, note: r.best_note }]
      : [];
  });
  return NextResponse.json({ results, mode: embedding ? "hybrid" : "keyword" });
}
