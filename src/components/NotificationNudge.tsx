"use client";

import { useEffect, useMemo, useState } from "react";
import { Bell, Check, Loader2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getPushChoices, hideNudge, nudgeHidden, pushSupport, setPushChoices } from "@/lib/push/client";

// Home's offer to turn on phone notifications, since the setting under You is easy to miss.
// Shown only while this device could get them and has none on. Goes away for good once
// they're on, dismissed, or switched off by choice under You.
export function NotificationNudge() {
  const supabase = useMemo(() => createClient(), []);
  const [state, setState] = useState<"hidden" | "offer" | "busy" | "on">("hidden");
  const [error, setError] = useState(false);

  useEffect(() => {
    if (nudgeHidden() || pushSupport() !== "ready") return;
    let live = true;
    getPushChoices(supabase)
      .then((c) => live && !c.recommendations && !c.verdicts && setState("offer"))
      .catch(() => {}); // can't tell: say nothing
    return () => {
      live = false;
    };
  }, [supabase]);

  async function turnOn() {
    setState("busy");
    setError(false);
    try {
      if (await setPushChoices(supabase, { recommendations: true, verdicts: true })) return setState("on");
      // They said no. If the browser now blocks us, asking again can't work.
      setState(pushSupport() === "ready" ? "offer" : "hidden");
    } catch (e) {
      console.error(e);
      setError(true);
      setState("offer");
    }
  }

  if (state === "hidden") return null;
  return (
    <div className="card mb-6 flex animate-rise items-center gap-3 p-3.5 text-sm" role="status">
      <span className="rounded-xl bg-accent/15 p-2 text-accent" aria-hidden>
        {state === "on" ? <Check className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
      </span>
      <p className="min-w-0 flex-1 text-muted">
        {state === "on" ? (
          <>
            <strong className="text-text">Notifications are on.</strong> Change them any time under You.
          </>
        ) : error ? (
          "Couldn't turn them on. Try again, or use You → Notifications."
        ) : (
          "Hear when a friend recommends something or rates your pick."
        )}
      </p>
      {state !== "on" && (
        <button
          className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[13px] font-semibold text-accent-ink"
          onClick={turnOn}
          disabled={state === "busy"}
        >
          {state === "busy" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Turn on
        </button>
      )}
      <button
        className="-mr-1 p-1 text-muted"
        aria-label="Dismiss"
        onClick={() => {
          hideNudge();
          setState("hidden");
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
