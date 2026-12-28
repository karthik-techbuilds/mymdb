"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getPushChoices, hideNudge, PUSH_OFF, pushSupport, setPushChoices, type PushChoices, type PushSupport } from "@/lib/push/client";

const KINDS: { key: keyof PushChoices; label: string; hint: string }[] = [
  { key: "recommendations", label: "New recommendations", hint: "When a friend recommends something" },
  { key: "verdicts", label: "How your picks landed", hint: "When a friend rates something you recommended" },
];

const EXPLAIN: Partial<Record<PushSupport, string>> = {
  install: "To get notifications on iPhone, open MyMDb from your Home Screen: tap Share in Safari, then Add to Home Screen.",
  blocked: "Notifications are blocked for MyMDb. Allow them in your phone or browser settings, then come back here.",
  unsupported: "This browser doesn't support notifications.",
};

export function NotificationSettings() {
  const supabase = useMemo(() => createClient(), []);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [choices, setChoices] = useState<PushChoices | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const s = pushSupport();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only check after mount
    setSupport(s);
    if (s !== "ready") return;
    getPushChoices(supabase)
      .then(setChoices)
      .catch(() => {
        setChoices(PUSH_OFF);
        setError("Couldn't load your notification settings.");
      });
  }, [supabase]);

  async function toggle(key: keyof PushChoices) {
    if (!choices) return;
    const next = { ...choices, [key]: !choices[key] };
    setBusy(true);
    setError(null);
    try {
      if (await setPushChoices(supabase, next)) {
        setChoices(next);
        if (!next.recommendations && !next.verdicts) hideNudge(); // their choice; don't ask again on Home
      } else setSupport(pushSupport()); // said no: explain how to undo that if it's now blocked
    } catch (e) {
      console.error(e);
      setError("Couldn't save that. Try again.");
    }
    setBusy(false);
  }

  if (!support || support === "off") return null;
  return (
    <>
      <h2 className="display mt-10 text-[26px]">Notifications</h2>
      {support === "ready" ? (
        <>
          <p className="mb-3 text-[13px] text-muted">For this device.</p>
          <div className="card divide-y divide-line">
            {KINDS.map(({ key, label, hint }) => {
              const on = choices?.[key] ?? false;
              return (
                <button
                  key={key}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left disabled:opacity-60"
                  onClick={() => toggle(key)}
                  disabled={busy || !choices}
                  role="switch"
                  aria-checked={on}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px]">{label}</span>
                    <span className="block text-[13px] text-muted">{hint}</span>
                  </span>
                  <span className={`relative h-6 w-10 shrink-0 rounded-full transition ${on ? "bg-accent" : "bg-surface-3"}`}>
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-text transition-all ${on ? "left-[18px]" : "left-0.5"}`}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">{EXPLAIN[support]}</p>
      )}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
    </>
  );
}
