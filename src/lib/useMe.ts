"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { emailToUsername } from "@/lib/auth";

export type Me = { id: string; display_name: string | null; username: string | null };

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setMe(null);
      setLoading(false);
      return;
    }
    const { data } = await supabase.from("profiles").select("id, display_name").eq("id", auth.user.id).single();
    const username = emailToUsername(auth.user.email);
    setMe({ id: auth.user.id, display_name: data?.display_name ?? null, username });
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void reload();
  }, [reload]);

  return { me, loading, reload };
}
