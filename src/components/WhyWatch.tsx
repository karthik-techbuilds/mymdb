"use client";

import { useState } from "react";
import { Loader2, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import type { Source, WhyWatch as Answer } from "@/lib/ai/whyWatch";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; answer: Answer; sources: Source[]; model?: string }
  | { status: "error"; message: string };

// On demand, not on open: each answer is a model call, and free tiers are small.
export function WhyWatch({ titleId }: { titleId: string }) {
  const [state, setState] = useState<State>({ status: "idle" });

  async function load(refresh = false) {
    setState({ status: "loading" });
    const res = await fetch("/api/ai/why", { method: "POST", body: JSON.stringify({ titleId, refresh }) })
      .then((r) => r.json().catch(() => ({ error: r.status === 504 ? "That took too long" : "Something went wrong" })))
      .catch(() => ({ error: "Couldn't reach the server" }));
    setState(res.answer ? { status: "done", answer: res.answer, sources: res.sources, model: res.model } : { status: "error", message: res.error });
  }

  if (state.status === "idle") {
    return (
      <button className="btn-ghost mt-4 w-full border-accent/40 text-accent" onClick={() => load()}>
        <Sparkles className="h-4 w-4" /> Why would I like this?
      </button>
    );
  }
  if (state.status === "loading") {
    return (
      <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Reading what your friends said…
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <p className="mt-4 text-center text-sm text-bad">
        {state.message}{" "}
        <button className="text-accent underline" onClick={() => load()}>
          Try again
        </button>
      </p>
    );
  }

  const { answer, sources } = state;
  const label = new Map(sources.map((s) => [s.id, s.label]));
  return (
    <div className="mt-4 animate-rise rounded-2xl border border-accent/30 bg-accent/5 p-4">
      <p className="eyebrow mb-2 flex items-center gap-1.5 text-accent">
        <Sparkles className="h-3.5 w-3.5" /> Why you might like it
      </p>
      <p className="display text-lg leading-snug">{answer.verdict}</p>
      {answer.reasons.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {answer.reasons.map((r, i) => (
            <li key={i} className="text-[15px] leading-snug text-text/90">
              {r.text}
              <span className="mt-1 flex flex-wrap gap-1">
                {r.sources.map((id) => (
                  <span key={id} className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
                    {label.get(id) ?? id}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {answer.watch_out && (
        <p className="mt-3 flex gap-1.5 text-sm text-muted">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {answer.watch_out}
        </p>
      )}
      <div className="mt-3 flex items-center justify-between text-[11px] text-faint">
        <span>
          Written by {state.model ? state.model.split("/").pop() : "AI"} from the sources shown. It can be wrong.
        </span>
        <button className="flex items-center gap-1 text-accent" onClick={() => load(true)} aria-label="Write it again">
          <RefreshCw className="h-3 w-3" /> Again
        </button>
      </div>
    </div>
  );
}
