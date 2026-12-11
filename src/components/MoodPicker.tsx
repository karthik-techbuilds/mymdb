import type { ReactNode } from "react";
import { MAX_MOODS, MOODS } from "@/lib/moods";

// Up to MAX_MOODS mood tags for a recommendation.
export function MoodPicker({
  value,
  onChange,
  action,
  hint,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  action?: ReactNode; // e.g. a "Suggest" button, shown beside the heading
  hint?: string; // replaces the default help text
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="eyebrow">
          Mood{" "}
          <span className="normal-case tracking-normal text-faint">
            · {hint ?? `up to ${MAX_MOODS}, helps friends filter picks`}
          </span>
        </p>
        {action}
      </div>
      <div className="flex flex-wrap gap-2">
        {MOODS.map((m) => {
          const on = value.includes(m.value);
          return (
            <button
              type="button"
              key={m.value}
              className={on ? "chip-on" : "chip"}
              disabled={!on && value.length >= MAX_MOODS}
              onClick={() => onChange(on ? value.filter((v) => v !== m.value) : [...value, m.value])}
            >
              {m.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MoodTags({ moods }: { moods: string[] | null | undefined }) {
  if (!moods?.length) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {moods.map((m) => (
        <span key={m} className="rounded-full border border-accent/30 px-2 py-0.5 text-[11px] text-accent/90">
          {MOODS.find((x) => x.value === m)?.label ?? m}
        </span>
      ))}
    </span>
  );
}
