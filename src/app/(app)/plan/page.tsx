"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { FilmSheet } from "@/components/FilmSheet";
import { Poster } from "@/components/Poster";
import { useLibrary, type LibRec } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Film } from "@/lib/types";

// "Plan tonight": chat with an agent that picks from your groups and list
// (POST /api/ai/plan, streamed as newline-delimited JSON events).

type TitleRef = { id: string; title: string };
type Item = { role: "user" | "assistant"; text: string; titles?: TitleRef[] };
type Pending = { id: string; tool: string; args: Record<string, unknown>; title: string | null };

const STARTERS = [
  "Something light, under 2 hours",
  "Anything in Malayalam?",
  "A short series for this weekend",
  "Based on what I liked lately, what next?",
];

// What the assistant is doing, while it works.
const STEP_LABEL: Record<string, string> = {
  pick_title: "Picking from your groups and list",
  search_library: "Searching by description",
  title_details: "Reading what friends said",
  my_history: "Looking at what you've watched",
  set_status: "Updating your list",
};

export default function PlanPage() {
  const { me } = useMe();
  const { films, mine, list, reload } = useLibrary();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<{ film: Film; recs: LibRec[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // Restore the latest conversation.
  useEffect(() => {
    fetch("/api/ai/plan")
      .then((r) => r.json())
      .then((res) => {
        if (res.error) setError(res.error === "Not set up yet" ? "Plan tonight isn't set up yet." : res.error);
        setThreadId(res.threadId ?? null);
        setItems(res.items ?? []);
        setPending(res.pending ?? []);
      })
      .catch(() => setError("Couldn't reach the server"))
      .finally(() => setLoaded(true));
  }, []);

  // Braces matter: scrollIntoView returns a Promise in current browsers, and an effect
  // must return nothing (or a cleanup function).
  useEffect(() => {
    void end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items, pending, step]);

  const send = useCallback(
    async (body: { message?: string; decisions?: Record<string, boolean> }) => {
      setBusy(true);
      setError(null);
      setStep(null);
      setPending([]);
      if (body.message) setItems((xs) => [...xs, { role: "user", text: body.message! }]);

      // The reply streams in; each model message gets its own id, and only the latest is shown
      // (text written before a tool call is replaced by the final answer).
      let replyId: string | null = null;
      let reply = "";
      let shown = false; // has this turn's reply bubble been added yet?
      const showReply = (text: string, titles?: TitleRef[]) => {
        const item: Item = { role: "assistant", text, titles };
        setItems((xs) => (shown ? [...xs.slice(0, -1), item] : [...xs, item]));
        shown = true;
      };

      try {
        const res = await fetch("/api/ai/plan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, ...body }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          setError(data.error ?? "Something went wrong. Try again in a moment.");
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const e = JSON.parse(line);
            if (e.type === "thread") setThreadId(e.id);
            else if (e.type === "step") setStep(STEP_LABEL[e.tool] ?? "Working on it");
            else if (e.type === "text") {
              if (e.id !== replyId) {
                replyId = e.id;
                reply = "";
              }
              reply += e.delta;
              setStep(null);
              showReply(reply);
            } else if (e.type === "approval") setPending(e.pending);
            else if (e.type === "done" && e.answer) showReply(e.answer, e.titles); else if (e.type === "error") setError(e.message);
          }
        }
      } catch {
        setError("Couldn't reach the server");
      } finally {
        setBusy(false);
        setStep(null);
        if (body.decisions) void reload(); // the list may have changed
      }
    },
    [threadId, reload],
  );

  function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setDraft("");
    void send({ message: q });
  }

  async function startOver() {
    if (busy) return;
    if (threadId) await fetch(`/api/ai/plan?threadId=${threadId}`, { method: "DELETE" }).catch(() => {});
    setThreadId(null);
    setItems([]);
    setPending([]);
    setError(null);
  }

  // Titles the agent offers come from your groups and list, which the library already has.
  const lookup = (id: string): { film: Film; recs: LibRec[] } | null => {
    const g = films?.find((f) => f.film.id === id);
    if (g) return { film: g.film, recs: g.recs };
    const l = list?.find((e) => e.film.id === id);
    return l ? { film: l.film, recs: [] } : null;
  };

  return (
    <section className="flex min-h-[calc(100dvh-9rem)] flex-col">
      <div className="-mt-2 flex items-center justify-between">
        <Link href="/" className="-ml-2.5 rounded-full p-2.5 text-text" aria-label="Close">
          <X className="h-5 w-5" />
        </Link>
        <p className="eyebrow">Plan tonight</p>
        <button
          className="-mr-2.5 rounded-full p-2.5 text-muted disabled:opacity-40"
          onClick={startOver}
          disabled={busy || (!items.length && !threadId)}
          aria-label="Start over"
        >
          <RotateCcw className="h-[18px] w-[18px]" />
        </button>
      </div>

      <div className="flex-1 space-y-3 pb-4 pt-3">
        {loaded && !items.length && (
          <div className="card p-[18px]">
            <h1 className="display text-[26px]">What are you in the mood for?</h1>
            <p className="mt-1.5 text-sm text-muted">
              I pick from your groups and your list, and tell you what friends said. I&apos;ll ask before changing anything.
            </p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              {STARTERS.map((s) => (
                <button key={s} className="chip min-h-10" onClick={() => ask(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {items.map((item, i) =>
          item.role === "user" ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] rounded-[18px] rounded-br-md bg-accent/15 px-3.5 py-2.5 text-[15px]">
              {item.text}
            </p>
          ) : (
            <div key={i} className="max-w-[92%]">
              <p className="whitespace-pre-line text-[15px] leading-relaxed">{item.text}</p>
              {item.titles?.map((t) => {
                const found = lookup(t.id);
                return (
                  <button
                    key={t.id}
                    className="mt-2 flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-2 text-left transition active:scale-[0.99]"
                    onClick={() => found && setOpen(found)}
                    disabled={!found}
                  >
                    <Poster path={found?.film.poster_path ?? null} title={t.title} className="w-11 shrink-0" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{t.title}</span>
                      {found && <span className="text-xs text-muted">{found.film.release_year ?? ""}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ),
        )}

        {pending.map((p) => (
          <div key={p.id} className="card p-4">
            <p className="text-sm">
              Add <span className="font-medium">{p.title ?? String(p.args.title_id)}</span> to your list
              {p.args.status === "watching" ? " as watching" : ""}?
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className="btn-ghost" onClick={() => send({ decisions: { [p.id]: false } })} disabled={busy}>
                No
              </button>
              <button className="btn-primary" onClick={() => send({ decisions: { [p.id]: true } })} disabled={busy}>
                <Check className="h-4 w-4" /> Add
              </button>
            </div>
          </div>
        ))}

        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> {step ?? "Thinking"}
          </p>
        )}
        {error && <p className="text-sm text-bad">{error}</p>}
        <div ref={end} />
      </div>

      <form
        className="sticky bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] flex items-end gap-2 rounded-[22px] border border-line bg-surface p-1.5 pl-4"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask(draft);
            }
          }}
          rows={1}
          maxLength={500}
          placeholder={pending.length ? "Answer above first" : "Ask for something to watch"}
          disabled={busy || pending.length > 0}
          className="max-h-32 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15px] outline-none placeholder:text-faint"
        />
        <button
          type="submit"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-40"
          disabled={busy || !draft.trim() || pending.length > 0}
          aria-label="Send"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      </form>
      <p className="mt-1.5 flex items-center justify-center gap-1 text-[11px] text-faint">
        <Sparkles className="h-3 w-3" /> AI picks from your people&apos;s recommendations. It can be wrong.
      </p>

      {open && me && (
        <FilmSheet
          film={open.film}
          recs={open.recs}
          mine={mine.get(open.film.id)}
          meId={me.id}
          onClose={() => setOpen(null)}
          onChanged={() => void reload()}
        />
      )}
    </section>
  );
}
