import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { suggestMoods } from "@/lib/ai/moodTagger";
import { TITLE_ID_RE } from "@/lib/types";

// A model call can outlast Vercel's default 10s on a cold start.
export const maxDuration = 60;

// Mood suggestions for a recommendation being written. The person confirms or edits them.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const { titleId, note } = (await request.json().catch(() => ({}))) as { titleId?: unknown; note?: unknown };
  if (typeof titleId !== "string" || !TITLE_ID_RE.test(titleId)) {
    return NextResponse.json({ error: "Bad titleId" }, { status: 400 });
  }

  try {
    const suggestions = await suggestMoods(supabase, titleId, typeof note === "string" ? note.slice(0, 280) : "");
    return NextResponse.json({ suggestions });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Couldn't suggest moods right now" }, { status: 502 });
  }
}
