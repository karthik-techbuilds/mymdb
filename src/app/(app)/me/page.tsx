"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dices, LogOut, Pencil, Plus, ThumbsDown, ThumbsUp } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { CATEGORIES, inCategory, type Category } from "@/lib/categories";
import { useLibrary } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { MyFilm } from "@/lib/filmStatus";
import type { Film, FilmStatus } from "@/lib/types";
import { Avatar } from "@/components/Avatar";
import { FilmSheet } from "@/components/FilmSheet";
import { NameForm } from "@/components/NameForm";
import { PosterTile } from "@/components/PosterTile";

type Tab = "watching" | "watchlist" | "watched";
// Show category chips once a tab has this many titles.
const CATEGORY_MIN = 10;
const TABS: { value: Tab; label: string }[] = [
  { value: "watching", label: "Watching" },
  { value: "watchlist", label: "To watch" },
  { value: "watched", label: "Watched" },
];

type Entry = { title_id: string; status: FilmStatus; reaction: -1 | 1 | null; films: Film };
type Feedback = {
  title_id: string;
  user_id: string;
  reaction: -1 | 1 | null;
  profiles: { display_name: string | null } | null;
  films: { title: string } | null;
};

export default function MePage() {
  const router = useRouter();
  const { me, reload: reloadMe } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const library = useLibrary();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [open, setOpen] = useState<Entry | null>(null);
  const [editingName, setEditingName] = useState(false);

  const load = useCallback(async () => {
    if (!me) return;
    const { data } = await supabase
      .from("user_films")
      .select("title_id, status, reaction, films(*)")
      .eq("user_id", me.id)
      .neq("status", "dismissed")
      .order("updated_at", { ascending: false });
    setEntries((data as unknown as Entry[]) ?? []);

    // How your recommendations landed: group-mates who watched a title after you recommended it.
    const { data: mine } = await supabase
      .from("recommendations")
      .select("title_id, created_at")
      .eq("recommended_by", me.id);
    const since = new Map<string, string>(); // your first recommendation of each title
    for (const r of mine ?? []) {
      const t = r.title_id as string;
      if (!since.has(t) || r.created_at < since.get(t)!) since.set(t, r.created_at as string);
    }
    const ids = [...since.keys()];
    if (!ids.length) return setFeedback([]);
    const [{ data: fb }, { data: others }] = await Promise.all([
      supabase
        .from("user_films")
        .select("title_id, user_id, reaction, updated_at, profiles(display_name), films(title)")
        .in("title_id", ids)
        .neq("user_id", me.id)
        .eq("status", "watched")
        .order("updated_at", { ascending: false })
        .limit(100),
      supabase.from("recommendations").select("title_id, recommended_by").in("title_id", ids),
    ]);
    // Someone who recommended or vouched for it had seen it already; that isn't your pick landing.
    const vouched = new Set((others ?? []).map((r) => `${r.recommended_by}:${r.title_id}`));
    setFeedback(
      ((fb as unknown as (Feedback & { updated_at: string })[]) ?? [])
        .filter((f) => !vouched.has(`${f.user_id}:${f.title_id}`) && f.updated_at > since.get(f.title_id)!)
        .slice(0, 20),
    );
  }, [me, supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const counts = {
    watching: (entries ?? []).filter((e) => e.status === "watching").length,
    watchlist: (entries ?? []).filter((e) => e.status === "watchlist").length,
    watched: (entries ?? []).filter((e) => e.status === "watched").length,
  };
  // Open on what you're in the middle of, if anything.
  const activeTab: Tab = tab ?? (counts.watching ? "watching" : "watchlist");
  const inTab = (entries ?? []).filter((e) => e.status === activeTab);
  // Category chips only earn their place on a long tab that mixes kinds of titles.
  const tabCategories = CATEGORIES.filter((c) => inTab.some((e) => inCategory(e.films, c.value)));
  const showCategories = inTab.length >= CATEGORY_MIN && tabCategories.length >= 2;
  const shown = showCategories && category ? inTab.filter((e) => inCategory(e.films, category)) : inTab;
  const loved = (entries ?? []).filter((e) => e.reaction === 1).length;
  const recsFor = (titleId: string) => library.films?.find((f) => f.film.id === titleId)?.recs ?? [];
  const myState = (e: Entry): MyFilm => ({ status: e.status, reaction: e.reaction });

  return (
    <section>
      <div className="flex items-center gap-4">
        {me && <Avatar name={me.display_name} seed={me.id} size={56} />}
        <div className="min-w-0 flex-1">
          <h1 className="display truncate text-[36px] leading-none">{me?.display_name ?? "My list"}</h1>
          <p className="mt-1.5 text-xs text-faint">
            {me?.username && <span className="text-muted">@{me.username} · </span>}
            {[
              counts.watching && `${counts.watching} watching`,
              counts.watchlist && `${counts.watchlist} to watch`,
              counts.watched && `${counts.watched} watched`,
              loved && `${loved} loved`,
            ]
              .filter(Boolean)
              .join(" · ") || "Nothing here yet"}
          </p>
        </div>
        <button className="rounded-full p-2 text-faint hover:text-text" onClick={() => setEditingName(!editingName)} aria-label="Edit name">
          <Pencil className="h-4 w-4" />
        </button>
      </div>
      {editingName && me && (
        <div className="card mt-4 animate-rise p-4">
          <NameForm
            userId={me.id}
            initial={me.display_name ?? ""}
            onSaved={() => {
              setEditingName(false);
              void reloadMe();
            }}
          />
        </div>
      )}

      <Link href="/me/add" className="btn-ghost mt-6 w-full">
        <Plus className="h-4 w-4" /> Add a film or series
      </Link>

      <div className="mt-3 grid grid-cols-3 rounded-2xl border border-line bg-surface p-1">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => {
              setTab(t.value);
              setCategory(null);
            }}
            className={`rounded-xl py-2 text-sm font-medium transition ${
              activeTab === t.value ? "bg-surface-3 text-text shadow" : "text-faint"
            }`}
          >
            {t.label} <span className="text-faint">{counts[t.value]}</span>
          </button>
        ))}
      </div>

      {showCategories && (
        <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
          {tabCategories.map((c) => (
            <button
              key={c.value}
              className={category === c.value ? "chip-on" : "chip"}
              onClick={() => setCategory(category === c.value ? null : c.value)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-6">
        {entries === null ? (
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-surface-2" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line p-8 text-center">
            <p className="display text-2xl">
              {activeTab === "watching" ? "Nothing on the go" : activeTab === "watchlist" ? "Nothing queued" : "Nothing watched yet"}
            </p>
            <p className="mt-1 text-sm text-muted">
              {activeTab === "watching"
                ? "Start a film or series and it waits here until you finish it."
                : activeTab === "watchlist"
                  ? "Add films and series you've been meaning to watch, or let the app choose for you."
                  : "Titles you mark as seen show up here."}
            </p>
            {activeTab !== "watched" && (
              <Link href="/pick" className="btn-primary mt-5">
                <Dices className="h-4 w-4" /> Pick for me
              </Link>
            )}
          </div>
        ) : (
          <div className="grid animate-rise grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4">
            {shown.map((e) => (
              <div key={e.title_id} className="relative">
                <PosterTile film={e.films} mine={activeTab === "watched" ? myState(e) : undefined} onOpen={() => setOpen(e)} />
                {e.reaction !== null && (
                  <span
                    className={`absolute top-1.5 left-1.5 rounded-full bg-black/70 p-1 backdrop-blur ${
                      e.reaction === 1 ? "text-good" : "text-bad"
                    }`}
                  >
                    {e.reaction === 1 ? <ThumbsUp className="h-3 w-3" /> : <ThumbsDown className="h-3 w-3" />}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {feedback.length > 0 && (
        <div className="mt-12">
          <h2 className="display mb-4 text-[26px]">How your picks landed</h2>
          <ul className="card divide-y divide-line">
            {feedback.map((f) => (
              <li key={`${f.title_id}-${f.user_id}`} className="flex items-center gap-3 px-4 py-3 text-sm">
                <Avatar name={f.profiles?.display_name} seed={f.user_id} size={30} />
                <p className="min-w-0 flex-1">
                  <span className="font-semibold">{f.profiles?.display_name ?? "Someone"}</span>
                  <span className="text-muted"> watched </span>
                  <span className="font-medium">{f.films?.title}</span>
                </p>
                {f.reaction === 1 && <ThumbsUp className="h-4 w-4 shrink-0 text-good" />}
                {f.reaction === -1 && <ThumbsDown className="h-4 w-4 shrink-0 text-bad" />}
              </li>
            ))}
          </ul>
        </div>
      )}

      <button className="btn-quiet mt-12 -ml-3" onClick={signOut}>
        <LogOut className="h-4 w-4" /> Sign out
      </button>

      {open && me && (
        <FilmSheet
          film={open.films}
          recs={recsFor(open.title_id)}
          mine={myState(open)}
          meId={me.id}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null);
            void load();
            void library.reload();
          }}
        />
      )}
    </section>
  );
}
