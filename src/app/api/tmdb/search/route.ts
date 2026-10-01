import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { searchTitles } from "@/lib/tmdb";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return NextResponse.json({ results: [] });

  try {
    return NextResponse.json({ results: await searchTitles(q) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Film search is unavailable right now" }, { status: 502 });
  }
}
