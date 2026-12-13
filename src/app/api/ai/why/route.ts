import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { NotConfigured, whyWatch } from "@/lib/ai/whyWatch";
import { TITLE_ID_RE } from "@/lib/types";

// A model call can outlast Vercel's default 10s on a cold start.
export const maxDuration = 60;

// A short, cited case for watching one title, from what this person's friends said,
// what they themselves liked, and TMDB. Cached per person until the sources change.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

  const { titleId, refresh } = (await request.json().catch(() => ({}))) as { titleId?: unknown; refresh?: unknown };
  if (typeof titleId !== "string" || !TITLE_ID_RE.test(titleId)) {
    return NextResponse.json({ error: "Bad titleId" }, { status: 400 });
  }

  try {
    return NextResponse.json(await whyWatch(supabase, userId, titleId, { refresh: refresh === true }));
  } catch (e) {
    console.error(e);
    if (e instanceof NotConfigured) return NextResponse.json({ error: "Not set up yet" }, { status: 503 });
    return NextResponse.json({ error: "Couldn't put this together right now" }, { status: 502 });
  }
}
