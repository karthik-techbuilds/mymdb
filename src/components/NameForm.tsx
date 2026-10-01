"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function NameForm({ userId, initial = "", onSaved }: { userId: string; initial?: string; onSaved: () => void }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Type a name first.");
        setBusy(true);
        const { error } = await createClient()
          .from("profiles")
          .update({ display_name: name.trim() })
          .eq("id", userId);
        setBusy(false);
        if (error) return setError(error.message);
        onSaved();
      }}
    >
      <input
        className="input"
        maxLength={40}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        placeholder="What should friends call you?"
        autoComplete="nickname"
      />
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      {error && <p className="text-sm text-bad">{error}</p>}
    </form>
  );
}
