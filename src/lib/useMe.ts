"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type Me = { id: string; display_name: string | null };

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
    setMe(data ?? { id: auth.user.id, display_name: null });
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void reload();
  }, [reload]);

  return { me, loading, reload };
}
