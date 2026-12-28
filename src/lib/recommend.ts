"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type OpenGroup = { id: string; name: string };

// Your groups where you haven't recommended this title yet.
export async function openGroups(supabase: SupabaseClient, titleId: string, meId: string): Promise<OpenGroup[]> {
  const [g, mine] = await Promise.all([
    supabase.from("groups").select("id, name").order("name"),
    supabase.from("recommendations").select("group_id").eq("title_id", titleId).eq("recommended_by", meId),
  ]);
  const already = new Set((mine.data ?? []).map((r) => r.group_id as string));
  return ((g.data ?? []) as OpenGroup[]).filter((x) => !already.has(x.id));
}

// Whether to offer "Recommend" for a title: false while loading, with no groups, or once
// you've recommended it everywhere.
export function useCanRecommend(titleId: string | undefined, meId: string | undefined) {
  const supabase = useMemo(() => createClient(), []);
  const [openFor, setOpenFor] = useState<string | null>(null);
  useEffect(() => {
    if (!titleId || !meId) return;
    let live = true;
    void openGroups(supabase, titleId, meId).then((open) => {
      if (live) setOpenFor(open.length ? titleId : null);
    });
    return () => {
      live = false;
    };
  }, [meId, supabase, titleId]);
  return !!titleId && openFor === titleId;
}
