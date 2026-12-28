import { NextResponse, type NextRequest } from "next/server";
import { sendNotification, WebPushError } from "web-push";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { isPushService, pushMessage, pushPayload, type NotificationRow } from "@/lib/push/message";

// A phone that was off gets it when it's back, unless the news is days old.
const TTL_SECONDS = 3 * 24 * 60 * 60;
const TIMEOUT_MS = 8000;

const Body = z.object({ ids: z.array(z.uuid()).min(1).max(200) });
type Device = { endpoint: string; user_id: string; p256dh: string; auth: string; recommendations: boolean; verdicts: boolean };

// Called by the database (migration 0013) with the ids of new notifications. No sign-in:
// the ids are random, and claiming a row marks it sent, so all a caller can do is deliver
// something that was due anyway. The response says nothing about what was sent.
export async function POST(request: NextRequest) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return NextResponse.json({ error: "Notifications aren't set up" }, { status: 503 });

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Expected { ids: [uuid] }" }, { status: 400 });

  const admin = createAdminClient();
  const { data: claimed, error } = await admin
    .from("notifications")
    .update({ sent_at: new Date().toISOString() })
    .in("id", body.data.ids)
    .is("sent_at", null)
    .select("id, user_id, actor_id, kind, title_ids, note, reaction");
  if (error) {
    console.error("push: could not load notifications", error);
    return NextResponse.json({ error: "Could not load notifications" }, { status: 500 });
  }
  const rows = claimed as NotificationRow[];
  if (!rows.length) return NextResponse.json({ ok: true });

  const [people, films, subs] = await Promise.all([
    admin.from("profiles").select("id, display_name").in("id", [...new Set(rows.map((n) => n.actor_id))]),
    admin.from("films").select("id, title").in("id", [...new Set(rows.flatMap((n) => n.title_ids))]),
    admin.from("push_subscriptions").select("*").in("user_id", [...new Set(rows.map((n) => n.user_id))]),
  ]);
  const failed = people.error ?? films.error ?? subs.error;
  if (failed) {
    console.error("push: could not load details", failed);
    return NextResponse.json({ error: "Could not load notifications" }, { status: 500 });
  }
  const names = new Map(people.data!.map((p) => [p.id as string, p.display_name as string | null]));
  const titles = new Map(films.data!.map((f) => [f.id as string, f.title as string]));

  // Push services ask for a contact; the app's own address will do.
  const origin = request.nextUrl.origin;
  const vapidDetails = {
    subject: origin.startsWith("https://") ? origin : "https://localhost",
    publicKey,
    privateKey,
  };

  await Promise.all(
    rows.flatMap((n) => {
      const payload = pushPayload(pushMessage(n, names.get(n.actor_id) ?? null, titles), origin);
      return (subs.data as Device[])
        .filter((d) => d.user_id === n.user_id && (n.kind === "verdict" ? d.verdicts : d.recommendations))
        .filter((d) => isPushService(d.endpoint))
        .map(async (d) => {
          try {
            await sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, {
              vapidDetails,
              TTL: TTL_SECONDS,
              timeout: TIMEOUT_MS,
            });
          } catch (e) {
            // Gone: the app was removed or notifications were blocked on that device.
            if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) {
              await admin.from("push_subscriptions").delete().eq("endpoint", d.endpoint);
            } else {
              console.error("push: send failed", e instanceof WebPushError ? `${e.statusCode} ${e.body}` : e);
            }
          }
        });
    }),
  );
  return NextResponse.json({ ok: true });
}
