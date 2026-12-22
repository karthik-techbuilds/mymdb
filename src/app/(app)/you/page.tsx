"use client";

import { cacheClear } from "@/lib/clientCache";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, LogOut, Pencil, ThumbsDown, ThumbsUp } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { turnOffPush } from "@/lib/push/client";
import { useMe } from "@/lib/useMe";
import type { FilmStatus } from "@/lib/types";
import { Avatar } from "@/components/Avatar";
import { InstallHint } from "@/components/InstallHint";
import { NameForm } from "@/components/NameForm";
import { NotificationSettings } from "@/components/NotificationSettings";

type Feedback = {
  title_id: string;
  user_id: string;
  reaction: -1 | 1 | null;
  updated_at: string;
  profiles: { display_name: string | null } | null;
  films: { title: string } | null;
};

// You: your name, how your recommendations went down, sign out.
export default function YouPage() {
  const router = useRouter();
  const { me, reload: reloadMe } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const [stats, setStats] = useState<{ status: FilmStatus; reaction: -1 | 1 | null }[] | null>(null);
  const [recCount, setRecCount] = useState(0);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [editingName, setEditingName] = useState(false);

  const load = useCallback(async () => {
    if (!me) return;
    const [{ data: uf }, { data: mine }] = await Promise.all([
      supabase.from("user_films").select("status, reaction").eq("user_id", me.id).neq("status", "dismissed"),
      supabase.from("recommendations").select("title_id, created_at").eq("recommended_by", me.id),
    ]);
    setStats((uf as typeof stats) ?? []);

    // How your recommendations landed: group-mates who watched a title after you recommended it.
    const since = new Map<string, string>(); // your first recommendation of each title
    for (const r of mine ?? []) {
      const t = r.title_id as string;
      if (!since.has(t) || r.created_at < since.get(t)!) since.set(t, r.created_at as string);
    }
    setRecCount(since.size);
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
      ((fb as unknown as Feedback[]) ?? [])
        .filter((f) => !vouched.has(`${f.user_id}:${f.title_id}`) && f.updated_at > since.get(f.title_id)!)
        .slice(0, 20),
    );
  }, [me, supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  async function signOut() {
    // First, while we can still remove this device. Never let it block signing out.
    await turnOffPush(supabase).catch(console.error);
    await supabase.auth.signOut();
    cacheClear();
    router.replace("/login");
    router.refresh();
  }

  const count = (s: FilmStatus) => (stats ?? []).filter((x) => x.status === s).length;
  const loved = (stats ?? []).filter((x) => x.reaction === 1).length;
  const landed = feedback.filter((f) => f.reaction === 1).length;

  return (
    <section>
      <InstallHint />
      <div className="flex items-center gap-4">
        {me && <Avatar name={me.display_name} seed={me.id} size={60} />}
        <div className="min-w-0 flex-1">
          <h1 className="display truncate text-[38px] leading-none">{me?.display_name ?? "You"}</h1>
          {me?.username && <p className="mt-1.5 text-sm text-muted">@{me.username}</p>}
        </div>
        <button
          className="rounded-full p-2 text-muted hover:text-text"
          onClick={() => setEditingName(!editingName)}
          aria-label="Edit name"
        >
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

      <div className="mt-6 grid grid-cols-3 gap-2">
        {[
          { n: count("watched"), label: "watched", href: "/library?mode=mine&tab=watched" },
          { n: loved, label: "loved", href: "/library?mode=mine&tab=watched" },
          { n: recCount, label: "recommended", href: "/library" },
        ].map((s) => (
          <Link key={s.label} href={s.href} className="card px-3 py-3.5 text-center">
            <span className="display block text-[30px] leading-none">{stats === null ? "–" : s.n}</span>
            <span className="mt-1 block text-xs text-muted">{s.label}</span>
          </Link>
        ))}
      </div>

      <Link
        href="/library?mode=mine"
        className="mt-3 flex min-h-14 items-center justify-between rounded-2xl border border-line bg-surface px-4 text-[15px]"
      >
        <span>
          My list <span className="text-muted">· {count("watching")} watching · {count("watchlist")} to watch</span>
        </span>
        <ChevronRight className="h-4 w-4 text-accent" />
      </Link>

      <h2 className="display mt-10 text-[26px]">How your picks landed</h2>
      {feedback.length > 0 ? (
        <>
          <p className="mb-3 text-[13px] text-muted">
            {landed
              ? `${landed} ${landed === 1 ? "friend" : "friends"} loved something you recommended.`
              : "Friends who watched what you recommended."}
          </p>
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
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">
          When friends watch something you recommended, you&apos;ll see how it went here.
        </p>
      )}

      <NotificationSettings />

      <button className="btn-quiet mt-12 -ml-3" onClick={signOut}>
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </section>
  );
}
