"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Link2, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/Avatar";
import { Poster } from "@/components/Poster";
import { Sheet } from "@/components/Sheet";

type Row = {
  id: string;
  name: string;
  group_members: { user_id: string; profiles: { display_name: string | null } | null }[];
  recommendations: { films: { poster_path: string | null; title: string } | null }[];
};

export default function GroupsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [groups, setGroups] = useState<Row[] | null>(null);
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  // With groups listed, creating and joining open in a sheet instead of taking up the page.
  const [sheet, setSheet] = useState<"create" | "join" | null>(null);

  useEffect(() => {
    supabase
      .from("groups")
      .select(
        "id, name, group_members(user_id, profiles(display_name)), recommendations(films(poster_path, title))",
      )
      .order("name")
      .order("created_at", { referencedTable: "recommendations", ascending: false })
      .then(({ data }) => setGroups((data as unknown as Row[]) ?? []));
  }, [supabase]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the group a name first.");
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.rpc("create_group", { p_name: name.trim() });
    setBusy(false);
    if (error) return setError(error.message);
    router.push(`/groups/${data}`);
  }

  function join(e: React.FormEvent) {
    e.preventDefault();
    // Accept a pasted invite link or the bare code.
    const code = invite.trim().split("/").filter(Boolean).pop();
    if (!code) return setJoinError("Paste the invite link or code a friend sent you.");
    router.push(`/join/${encodeURIComponent(code)}`);
  }

  const createForm = (
    <form onSubmit={create} noValidate className="space-y-3">
      <input
        className="input"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        placeholder="e.g. College gang, Family"
        maxLength={60}
        aria-label="Group name"
        autoFocus={sheet === "create"}
      />
      <button className="btn-primary w-full" disabled={busy}>
        <Plus className="h-4 w-4" /> Create group
      </button>
      {error && (
        <p className="text-sm text-bad" role="alert">
          {error}
        </p>
      )}
    </form>
  );

  const joinForm = (
    <form onSubmit={join} noValidate className="space-y-3">
      <input
        className="input"
        value={invite}
        onChange={(e) => {
          setInvite(e.target.value);
          setJoinError(null);
        }}
        placeholder="Paste the invite link or code"
        aria-label="Invite link or code"
        autoFocus={sheet === "join"}
      />
      <button className={sheet === "join" ? "btn-primary w-full" : "btn-ghost w-full"}>
        <Link2 className="h-4 w-4" /> Join
      </button>
      {joinError && (
        <p className="text-sm text-bad" role="alert">
          {joinError}
        </p>
      )}
    </form>
  );

  const hasGroups = !!groups?.length;

  return (
    <section>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Private circles</p>
          <h1 className="display mt-1 text-[40px] leading-none">Groups</h1>
        </div>
        {hasGroups && (
          <div className="flex shrink-0 gap-2 pb-1">
            <button className="chip flex min-h-10 items-center gap-1.5 text-text" onClick={() => setSheet("join")}>
              <Link2 className="h-4 w-4" /> Join
            </button>
            <button
              className="flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-3.5 text-sm font-semibold text-accent-ink"
              onClick={() => setSheet("create")}
            >
              <Plus className="h-4 w-4" /> New
            </button>
          </div>
        )}
      </div>
      <p className="mt-3 text-sm text-muted">Each group is private. Only its members see what&apos;s recommended in it.</p>

      <ul className="mt-6 space-y-3">
        {groups === null && [0, 1].map((i) => <li key={i} className="h-28 animate-pulse rounded-3xl bg-surface" />)}
        {groups?.map((g, i) => (
          <li key={g.id} className="animate-rise" style={{ animationDelay: `${i * 50}ms` }}>
            <Link href={`/groups/${g.id}`} className="card flex items-center gap-4 p-4 transition active:scale-[0.99]">
              <div className="relative h-20 w-[74px] shrink-0">
                {g.recommendations.slice(0, 3).map((r, j) => (
                  <div
                    key={j}
                    className="absolute top-0 w-[52px]"
                    style={{ left: j * 11, zIndex: 3 - j, transform: `rotate(${(j - 1) * 4}deg)` }}
                  >
                    <Poster path={r.films?.poster_path} title={r.films?.title ?? ""} size="w185" />
                  </div>
                ))}
                {g.recommendations.length === 0 && (
                  <div className="flex h-full w-[52px] items-center justify-center rounded-xl border border-dashed border-line text-faint">
                    <Plus className="h-4 w-4" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="display truncate text-2xl leading-tight">{g.name}</p>
                <p className="mt-0.5 text-xs text-faint">
                  {g.group_members.length} {g.group_members.length === 1 ? "person" : "people"} ·{" "}
                  {g.recommendations.length} {g.recommendations.length === 1 ? "title" : "titles"}
                </p>
                <div className="mt-2 flex -space-x-1.5">
                  {g.group_members.slice(0, 6).map((m) => (
                    <Avatar key={m.user_id} name={m.profiles?.display_name} seed={m.user_id} size={22} />
                  ))}
                </div>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-faint" />
            </Link>
          </li>
        ))}
      </ul>

      {/* No groups yet: starting or joining one is the whole point of this page. */}
      {groups && !hasGroups && (
        <div className="mt-4 grid gap-4">
          <div className="card space-y-3 p-5">
            <p className="display text-2xl">Start a group</p>
            {createForm}
          </div>
          <div className="card space-y-3 p-5">
            <p className="display text-2xl">Have an invite?</p>
            {joinForm}
          </div>
        </div>
      )}

      {sheet && (
        <Sheet
          title={sheet === "create" ? "Start a group" : "Join a group"}
          onClose={() => {
            setSheet(null);
            setError(null);
            setJoinError(null);
          }}
        >
          <p className="mb-4 text-sm text-muted">
            {sheet === "create"
              ? "Give it a name. You'll get an invite link to share once it's created."
              : "Paste the invite link or code a friend sent you."}
          </p>
          {sheet === "create" ? createForm : joinForm}
        </Sheet>
      )}
    </section>
  );
}
