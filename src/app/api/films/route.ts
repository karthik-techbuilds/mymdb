import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DETAILS_VERSION, fetchTitle } from "@/lib/tmdb";
import { TITLE_ID_RE, type MediaType } from "@/lib/types";

// Streaming catalogues change; refresh India availability when older than this.
const PROVIDERS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// "Refresh" can force it sooner, but not more than once per title in this window.
const FORCE_MIN_AGE_MS = 10 * 60 * 1000;

// Makes sure a film or series is in the shared cache with fresh India availability,
// and returns it. Called before recommending or listing a title and when one is picked.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const { titleId, force } = (await request.json().catch(() => ({}))) as { titleId?: unknown; force?: unknown };
  const match = typeof titleId === "string" ? TITLE_ID_RE.exec(titleId) : null;
  if (!match) {
    return NextResponse.json({ error: 'titleId must look like "movie:123" or "tv:456"' }, { status: 400 });
  }

  const { data: cached } = await supabase.from("films").select("*").eq("id", titleId).maybeSingle();
  const age = cached?.providers_updated_at ? Date.now() - new Date(cached.providers_updated_at).getTime() : Infinity;
  const fresh =
    age < (force === true ? FORCE_MIN_AGE_MS : PROVIDERS_MAX_AGE_MS) && (cached?.details_version ?? 0) >= DETAILS_VERSION;
  if (fresh) return NextResponse.json({ film: cached });

  try {
    const film = { ...(await fetchTitle(match[1] as MediaType, Number(match[2]))), providers_updated_at: new Date().toISOString() };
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
