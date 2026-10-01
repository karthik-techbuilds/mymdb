import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DETAILS_VERSION, fetchFilm } from "@/lib/tmdb";

// Streaming catalogues change; refresh India availability when older than this.
const PROVIDERS_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

// Makes sure a film is in the shared cache with fresh India availability, and
// returns it. Called before recommending a film and when a film is picked.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const { tmdbId } = (await request.json().catch(() => ({}))) as { tmdbId?: unknown };
  if (!Number.isInteger(tmdbId) || (tmdbId as number) <= 0) {
    return NextResponse.json({ error: "tmdbId must be a positive integer" }, { status: 400 });
  }

  const { data: cached } = await supabase.from("films").select("*").eq("tmdb_id", tmdbId).maybeSingle();
  const fresh =
    cached?.providers_updated_at &&
    Date.now() - new Date(cached.providers_updated_at).getTime() < PROVIDERS_MAX_AGE_MS &&
    (cached.details_version ?? 0) >= DETAILS_VERSION;
  if (fresh) return NextResponse.json({ film: cached });

  try {
    const film = { ...(await fetchFilm(tmdbId as number)), providers_updated_at: new Date().toISOString() };
    const { data, error } = await createAdminClient().from("films").upsert(film).select().single();
    if (error) throw error;
    return NextResponse.json({ film: data });
  } catch (e) {
    console.error(e);
    // A stale record still beats nothing when TMDB is down.
    if (cached) return NextResponse.json({ film: cached });
    return NextResponse.json({ error: "Could not load this film" }, { status: 502 });
  }
}
