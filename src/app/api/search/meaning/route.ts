import { after, NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getEmbedder } from "@/lib/ai/embeddings";
import { embedPending } from "@/lib/ai/indexer";
import { searchLibrary } from "@/lib/ai/search";
import type { Film } from "@/lib/types";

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

  // After answering, embed whatever is new or changed (see indexer.ts).
  const embedder = getEmbedder();
  if (embedder) after(() => embedPending(embedder).catch((e) => console.error("embedPending", e)));

  let found;
  try {
    found = await searchLibrary(supabase, q, { limit: MAX_RESULTS });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Search is unavailable right now" }, { status: 502 });
  }
  const { hits, mode } = found;
  if (!hits.length) return NextResponse.json({ results: [], mode });

  const { data: films } = await supabase
    .from("films")
    .select("*")
    .in(
      "id",
      hits.map((h) => h.titleId),
    );
  const byId = new Map(((films ?? []) as Film[]).map((f) => [f.id, f]));

  const results: MeaningMatch[] = hits.flatMap((h) => {
    const film = byId.get(h.titleId);
    return film ? [{ film, score: h.score, similarity: h.similarity, matched: h.bestKind, note: h.bestNote }] : [];
  });
  return NextResponse.json({ results, mode });
}
