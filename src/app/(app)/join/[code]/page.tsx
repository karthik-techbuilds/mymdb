"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Preview = { group_id: string; name: string; member_count: number };

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [preview, setPreview] = useState<Preview | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .rpc("preview_invite", { p_code: code })
      .then(({ data }) => setPreview((data as Preview[] | null)?.[0] ?? null));
  }, [code, supabase]);

  async function join() {
    setBusy(true);
    const { data, error } = await supabase.rpc("join_group", { p_code: code });
    setBusy(false);
    if (error) return setError(error.message);
    router.replace(`/groups/${data}`);
  }

  if (preview === undefined) {
    return <div className="mx-auto mt-24 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />;
  }

  if (preview === null) {
    return (
      <section className="pt-16 text-center">
        <h1 className="display text-3xl">This invite doesn&apos;t work</h1>
        <p className="mt-2 text-muted">It may have been reset. Ask for a new link.</p>
        <Link href="/groups" className="btn-ghost mt-6">
          Back to groups
        </Link>
      </section>
    );
  }

  return (
    <section className="animate-rise pt-20 text-center">
      <p className="eyebrow">You&apos;re invited to</p>
      <h1 className="display mt-3 text-[52px] leading-none">{preview.name}</h1>
      <p className="mt-3 text-sm text-faint">
        {preview.member_count} {preview.member_count === 1 ? "member" : "members"}
      </p>
      <p className="mx-auto mt-6 max-w-xs text-muted">Share must-watch films and series with this group, and let Reelpick pick your next one.</p>
      <button className="btn-primary mt-10 w-full py-4" onClick={join} disabled={busy}>
        {busy ? "Joining…" : "Join group"}
      </button>
      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
    </section>
  );
}
