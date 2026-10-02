"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronRight, LogOut, Plus, RefreshCw, Share2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { languageName, timeAgo } from "@/lib/format";
import { useLibrary, type LibraryFilm } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Group } from "@/lib/types";
import { Avatar } from "@/components/Avatar";
import { FilmSheet } from "@/components/FilmSheet";
import { Poster } from "@/components/Poster";

type Member = {
  user_id: string;
  role: "owner" | "member";
  profiles: { display_name: string | null } | null;
};
type Watch = { user_id: string; title_id: string; reaction: -1 | 1 | null; updated_at: string };
type Event = { key: string; at: string; who: string; verb: string; film: LibraryFilm; note: string | null };

// Activity is kept short on purpose: recommendations, vouches and verdicts only.
const ACTIVITY_PREVIEW = 5;

export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine, reload } = useLibrary(id);

  const [group, setGroup] = useState<Group | null | undefined>(undefined);
  const [members, setMembers] = useState<Member[]>([]);
  const [watches, setWatches] = useState<Watch[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<LibraryFilm | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [g, m] = await Promise.all([
      supabase.from("groups").select("id, name, invite_code").eq("id", id).maybeSingle(),
      supabase.from("group_members").select("user_id, role, profiles(display_name)").eq("group_id", id).order("joined_at"),
    ]);
    setGroup(g.data);
    setMembers((m.data as unknown as Member[]) ?? []);
  }, [id, supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  // Group-mates finishing titles recommended here.
  useEffect(() => {
    const ids = (films ?? []).map((f) => f.film.id);
    if (!ids.length || !members.length) return;
    supabase
      .from("user_films")
      .select("user_id, title_id, reaction, updated_at")
      .in("user_id", members.map((m) => m.user_id))
      .in("title_id", ids)
      .eq("status", "watched")
      .then(({ data }) => setWatches((data as Watch[]) ?? []));
  }, [films, members, supabase]);

  const activity = useMemo(() => {
    const byId = new Map((films ?? []).map((f) => [f.film.id, f]));
    const events: Event[] = [];
    for (const f of films ?? []) {
      const recs = [...f.recs].sort((a, b) => a.created_at.localeCompare(b.created_at));
      recs.forEach((r, i) =>
        events.push({
          key: r.id,
          at: r.created_at,
          who: r.recommended_by,
          verb: i === 0 ? "recommended" : "vouched for",
          film: f,
          note: r.note,
        }),
      );
    }
    for (const w of watches) {
      const f = byId.get(w.title_id);
      // Recommending marks it watched for you, and having seen it before it was recommended
      // here isn't news either; only count people who watched it after.
      if (!f || f.recs.some((r) => r.recommended_by === w.user_id)) continue;
      const first = f.recs.reduce((min, r) => (r.created_at < min ? r.created_at : min), f.recs[0].created_at);
      if (w.updated_at < first) continue;
      events.push({
        key: `${w.user_id}:${w.title_id}`,
        at: w.updated_at,
        who: w.user_id,
        verb: "finished",
        film: f,
        note: w.reaction === 1 ? "Loved it" : w.reaction === -1 ? "Not for them" : null,
      });
    }
    return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  }, [films, watches]);
  const nameOf = (id: string) =>
    id === me?.id ? "You" : (members.find((m) => m.user_id === id)?.profiles?.display_name ?? "Someone");

  const isOwner = members.some((m) => m.user_id === me?.id && m.role === "owner");
  const inviteUrl = group ? `${typeof window === "undefined" ? "" : window.location.origin}/join/${group.invite_code}` : "";

  // Language mix of this group, for the summary under the title.
  const languageMix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of films ?? []) {
      const l = languageName(f.film.original_language);
      counts.set(l, (counts.get(l) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [films]);

  async function share() {
    const text = `Join "${group!.name}" on MyMDb and share your must-watch films`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "MyMDb", text, url: inviteUrl });
        return;
      } catch {
        // cancelled; fall through to copy
      }
    }
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function resetInvite() {
    if (!confirm("The old invite link will stop working. Continue?")) return;
    const { data, error } = await supabase.rpc("reset_invite", { p_group: id });
    if (error) return setError(error.message);
    setGroup({ ...group!, invite_code: data as string });
  }

  async function leave() {
    const owners = members.filter((m) => m.role === "owner").length;
    const msg =
      isOwner && owners === 1 && members.length > 1
        ? "You're the only owner. If you leave, nobody can reset the invite link. Leave anyway?"
        : "Leave this group? Your recommendations in it will stay.";
    if (!confirm(msg)) return;
    const { error } = await supabase.from("group_members").delete().eq("group_id", id).eq("user_id", me!.id);
    if (error) return setError(error.message);
    router.replace("/groups");
  }

  if (group === undefined) {
    return <div className="mx-auto mt-24 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />;
  }
  if (group === null) {
    return (
      <section className="pt-16 text-center">
        <p className="display text-3xl">Not found</p>
        <p className="mt-2 text-muted">This group doesn&apos;t exist, or you&apos;re not in it.</p>
        <Link href="/groups" className="btn-ghost mt-6">
          Back to groups
        </Link>
      </section>
    );
  }

  const latest = [...(films ?? [])].sort((a, b) => b.latest.localeCompare(a.latest));

  return (
    <section>
      <Link href="/groups" className="btn-quiet -ml-3">
        <ArrowLeft className="h-4 w-4" /> Groups
      </Link>

      <h1 className="display mt-2 text-[44px] leading-[1.02]">{group.name}</h1>
      {languageMix.length > 0 && (
        <p className="mt-2 text-sm text-faint">{languageMix.map(([l, n]) => `${l} ${n}`).join("  ·  ")}</p>
      )}

      <div className="mt-5 flex items-center gap-3">
        <div className="flex -space-x-2">
          {members.slice(0, 7).map((m) => (
            <Avatar key={m.user_id} name={m.profiles?.display_name} seed={m.user_id} size={34} />
          ))}
        </div>
        <p className="min-w-0 truncate text-sm text-muted">
          {members.map((m) => (m.user_id === me?.id ? "You" : (m.profiles?.display_name ?? "New member"))).join(", ")}
        </p>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-2">
        <Link href={`/groups/${id}/add`} className="btn-primary">
          <Plus className="h-4 w-4" /> Recommend
        </Link>
        <button className="btn-ghost" onClick={share}>
          {copied ? <Check className="h-4 w-4 text-good" /> : <Share2 className="h-4 w-4" />}
          {copied ? "Link copied" : "Invite"}
        </button>
      </div>

      {films === null ? (
        <div className="mt-6 h-14 animate-pulse rounded-2xl bg-surface-2" />
      ) : latest.length === 0 ? (
        <Link
          href={`/groups/${id}/add`}
          className="mt-6 flex flex-col items-center rounded-3xl border border-dashed border-line p-8 text-center"
        >
          <Plus className="h-6 w-6 text-accent" />
          <p className="display mt-3 text-2xl">Add the first title</p>
          <p className="mt-1 text-sm text-muted">What&apos;s a film or series everyone here must watch?</p>
        </Link>
      ) : (
        <div className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="display text-[26px]">Latest here</h2>
            <Link href={`/library?group=${id}`} className="flex min-h-11 items-center gap-1 text-[13px] text-accent">
              {latest.length > 1 ? `All ${latest.length} titles` : "In Library"} <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 mt-1 flex gap-3 overflow-x-auto px-4 pb-1">
            {latest.slice(0, 10).map((f) => (
              <button key={f.film.id} className="w-24 shrink-0 text-left" onClick={() => setOpen(f)}>
                <Poster path={f.film.poster_path} title={f.film.title} size="w185" />
                <p className="mt-1.5 line-clamp-1 text-[12px] font-medium">{f.film.title}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {activity.length > 0 && (
        <>
          <h2 className="display mt-8 mb-2.5 text-[26px]">Activity</h2>
          <ul className="overflow-hidden rounded-[20px] border border-line bg-surface">
            {activity.slice(0, showAll ? activity.length : ACTIVITY_PREVIEW).map((e) => (
              <li key={e.key} className="border-b border-line last:border-b-0">
                <button className="flex w-full gap-3 px-4 py-3.5 text-left active:bg-surface-2" onClick={() => setOpen(e.film)}>
                  <Avatar name={nameOf(e.who)} seed={e.who} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-snug">
                      <b className="font-semibold">{nameOf(e.who)}</b> <span className="text-muted">{e.verb}</span>{" "}
                      <b className="font-semibold">{e.film.film.title}</b>
                    </span>
                    {e.note && (
                      <span className="display mt-0.5 block text-[17px] leading-snug text-text/85 italic">
                        &ldquo;{e.note}&rdquo;
                      </span>
                    )}
                    <span className="mt-0.5 block text-xs text-faint">{timeAgo(e.at)}</span>
                  </span>
                  <Poster path={e.film.film.poster_path} title="" size="w185" className="w-10 shrink-0 rounded-md" />
                </button>
              </li>
            ))}
          </ul>
          {activity.length > ACTIVITY_PREVIEW && (
            <button className="btn-quiet mx-auto mt-2 flex" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show less" : `Show ${activity.length - ACTIVITY_PREVIEW} more`}
            </button>
          )}
        </>
      )}

      <div className="mt-14 flex flex-wrap gap-2 border-t border-line pt-6">
        {isOwner && (
          <button className="btn-quiet" onClick={resetInvite}>
            <RefreshCw className="h-4 w-4" /> Reset invite link
          </button>
        )}
        <button className="btn-quiet text-bad hover:text-bad" onClick={leave}>
          <LogOut className="h-4 w-4" /> Leave group
        </button>
      </div>

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}

      {open && me && (
        <FilmSheet
          film={open.film}
          recs={open.recs}
          mine={mine.get(open.film.id)}
          meId={me.id}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
    </section>
  );
}
