"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { emailToUsername } from "@/lib/auth";
import { cacheGet, cacheSet } from "@/lib/clientCache";

export type Me = { id: string; display_name: string | null; username: string | null };

export function useMe() {
  const cached = cacheGet<Me | null>("me");
  const [me, setMe] = useState<Me | null>(cached ?? null);
  const [loading, setLoading] = useState(cached === undefined);

  const reload = useCallback(async () => {
    const supabase = createClient();
    // getClaims checks the session token on the device; getUser asked the server every time.
    const { data: auth } = await supabase.auth.getClaims();
    const claims = auth?.claims;
    if (!claims) {
      cacheSet("me", null);
      setMe(null);
      setLoading(false);
      return;
    }
    const { data } = await supabase.from("profiles").select("id, display_name").eq("id", claims.sub).single();
    const next = { id: claims.sub, display_name: data?.display_name ?? null, username: emailToUsername(claims.email) };
    cacheSet("me", next);
    setMe(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void reload();
  }, [reload]);

  return { me, loading, reload };
}
