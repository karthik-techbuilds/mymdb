"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, LayoutGrid, LogOut, Plus, RefreshCw, Share2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { languageName } from "@/lib/format";
import { useLibrary, type LibraryFilm } from "@/lib/useLibrary";
import { useMe } from "@/lib/useMe";
import type { Group } from "@/lib/types";
import { Avatar } from "@/components/Avatar";
import { FilmSheet } from "@/components/FilmSheet";
import { PosterTile } from "@/components/PosterTile";

type Member = { user_id: string; role: "owner" | "member"; profiles: { display_name: string | null } | null };

export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me } = useMe();
  const supabase = useMemo(() => createClient(), []);
  const { films, mine, reload } = useLibrary(id);

  const [group, setGroup] = useState<Group | null | undefined>(undefined);
  const [members, setMembers] = useState<Member[]>([]);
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
    const text = `Join "${group!.name}" on Reelpick and share your must-watch films`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Reelpick", text, url: inviteUrl });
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

      <div className="mt-10 mb-4 flex items-baseline justify-between">
        <h2 className="display text-[26px]">Recommended here</h2>
        {latest.length > 0 && (
          <Link href={`/browse?group=${id}`} className="flex items-center gap-1 text-sm text-accent">
            <LayoutGrid className="h-3.5 w-3.5" /> By language &amp; genre
          </Link>
        )}
      </div>

      {films === null ? (
        <div className="grid grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-surface-2" />
          ))}
        </div>
      ) : latest.length === 0 ? (
        <Link
          href={`/groups/${id}/add`}
          className="flex flex-col items-center rounded-3xl border border-dashed border-line p-8 text-center"
        >
          <Plus className="h-6 w-6 text-accent" />
          <p className="display mt-3 text-2xl">Add the first film</p>
          <p className="mt-1 text-sm text-muted">What&apos;s a film everyone here must watch?</p>
        </Link>
      ) : (
        <div className="grid animate-rise grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4">
          {latest.map((f) => (
            <PosterTile
              key={f.film.tmdb_id}
              film={f.film}
              count={f.recs.length}
              mine={mine.get(f.film.tmdb_id)}
              onOpen={() => setOpen(f)}
            />
          ))}
        </div>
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
          mine={mine.get(open.film.tmdb_id)}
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
