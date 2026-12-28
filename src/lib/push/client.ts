import type { SupabaseClient } from "@supabase/supabase-js";

// Notifications on this device. Choices are saved per device, so a phone can have them
// on while a laptop stays quiet.

export type PushChoices = { recommendations: boolean; verdicts: boolean };
export const PUSH_OFF: PushChoices = { recommendations: false, verdicts: false };

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

// Home's "turn on notifications" card, once dismissed or decided against on this device.
const NUDGE_KEY = "mymdb.notifications-nudge-hidden";
export function nudgeHidden() {
  try {
    return localStorage.getItem(NUDGE_KEY) === "1";
  } catch {
    return false;
  }
}
export function hideNudge() {
  try {
    localStorage.setItem(NUDGE_KEY, "1");
  } catch {}
}

export type PushSupport = "ready" | "blocked" | "install" | "unsupported" | "off";

export function pushSupport(): PushSupport {
  if (!PUBLIC_KEY) return "off"; // not set up on this deployment
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return Notification.permission === "denied" ? "blocked" : "ready";
  }
  // iPhones only offer push to apps on the Home Screen.
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  return ios && !standalone ? "install" : "unsupported";
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function getPushChoices(supabase: SupabaseClient): Promise<PushChoices> {
  const sub = await currentSubscription();
  if (!sub) return PUSH_OFF;
  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("recommendations, verdicts")
    .eq("endpoint", sub.endpoint)
    .maybeSingle();
  if (error) throw error;
  return data ?? PUSH_OFF;
}

// Call straight from a tap: iPhones only show the permission prompt then.
// Returns false if the person said no.
export async function setPushChoices(supabase: SupabaseClient, choices: PushChoices): Promise<boolean> {
  if (!choices.recommendations && !choices.verdicts) {
    await turnOffPush(supabase);
    return true;
  }
  if ((await Notification.requestPermission()) !== "granted") return false;
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY });
  const { p256dh, auth } = sub.toJSON().keys ?? {};
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_recommendations: choices.recommendations,
    p_verdicts: choices.verdicts,
  });
  if (error) throw error;
  return true;
}

// Also used on sign-out, so the next person on this device doesn't get your notifications.
export async function turnOffPush(supabase: SupabaseClient) {
  if (!("serviceWorker" in navigator)) return;
  const sub = await currentSubscription();
  if (!sub) return;
  const { error } = await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  // Unsubscribing alone also stops them; the server drops the dead row on its next send.
  const stopped = await sub.unsubscribe();
  if (error && !stopped) throw error;
}
