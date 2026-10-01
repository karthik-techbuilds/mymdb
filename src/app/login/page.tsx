"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { normalizeUsername, PIN_RE, USERNAME_RE, usernameToEmail } from "@/lib/auth";

type Mode = "signin" | "signup";

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [mode, setMode] = useState<Mode>("signin");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Arriving from an invite link usually means a new person. Decided after mount:
  // the page is prerendered, so the first render sees no query string.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- depends on the real URL
    if (next?.startsWith("/join/")) setMode("signup");
  }, [next]);

  const user = normalizeUsername(username);
  const validUser = USERNAME_RE.test(user);

  // Say what's missing rather than greying the button out.
  function problem() {
    if (!user) return "Enter a username.";
    if (!validUser) return "Usernames are 3–20 characters: lowercase letters, numbers, dots or underscores.";
    if (!PIN_RE.test(pin)) return "Your PIN is 6 digits.";
    if (mode === "signup" && pin !== pin2) return pin2 ? "The two PINs don't match." : "Repeat your PIN to confirm it.";
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const missing = problem();
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    const auth = createClient().auth;
    const creds = { email: usernameToEmail(user), password: pin };
    const { data, error } = mode === "signin" ? await auth.signInWithPassword(creds) : await auth.signUp(creds);
    setBusy(false);

    if (error) {
      if (error.code === "invalid_credentials") return setError("Wrong username or PIN.");
      if (error.code === "user_already_exists") return setError("That username is taken. Try another.");
      if (error.code === "over_request_rate_limit" || error.status === 429) {
        return setError("Too many attempts. Wait a few minutes and try again.");
      }
      return setError(error.message);
    }
    if (!data.session) {
      return setError('Sign-up needs "Confirm email" turned off in Supabase → Authentication → Sign In / Providers → Email.');
    }
    // Only follow in-app paths, never an absolute URL from the query string.
    router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
    router.refresh();
  }

  function switchMode(m: Mode) {
    setMode(m);
    setError(null);
    setPin("");
    setPin2("");
  }

  const pinInput = (value: string, set: (v: string) => void, label: string, autoComplete: string) => (
    <div className="relative">
      <input
        className="input pr-12 tracking-[0.35em] placeholder:tracking-normal"
        type={showPin ? "text" : "password"}
        inputMode="numeric"
        autoComplete={autoComplete}
        maxLength={6}
        required
        value={value}
        onChange={(e) => {
          set(e.target.value.replace(/\D/g, "").slice(0, 6));
          setError(null);
        }}
        placeholder={label}
        aria-label={label}
      />
      <button
        type="button"
        className="absolute top-1/2 right-3 -translate-y-1/2 p-1 text-muted"
        onClick={() => setShowPin(!showPin)}
        aria-label={showPin ? "Hide PIN" : "Show PIN"}
      >
        {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="display animate-rise text-[64px] leading-none">
        <span className="text-accent italic">My</span>MDb
      </h1>
      <p className="display mt-3 animate-rise text-2xl text-text/80">Film picks from your people, one at a time.</p>

      <div className="mt-10 grid grid-cols-2 rounded-2xl border border-line bg-surface p-1">
        {(["signin", "signup"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => switchMode(m)}
            className={`rounded-xl py-2 text-sm font-medium transition ${mode === m ? "bg-surface-3 text-text shadow" : "text-muted hover:text-text"}`}
          >
            {m === "signin" ? "Sign in" : "Create account"}
          </button>
        ))}
      </div>

      <form onSubmit={submit} noValidate className="mt-4 space-y-3">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-faint">@</span>
          <input
            className="input pl-9"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            required
            maxLength={21}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setError(null);
            }}
            placeholder="username"
            aria-label="Username"
          />
        </div>
        {mode === "signup" && username && !validUser && (
          <p className="text-xs text-faint">3–20 characters: lowercase letters, numbers, dots or underscores.</p>
        )}

        {pinInput(pin, setPin, "6-digit PIN", mode === "signin" ? "current-password" : "new-password")}
        {mode === "signup" && pinInput(pin2, setPin2, "Repeat PIN", "new-password")}
        {mode === "signup" && pin2.length === 6 && pin !== pin2 && <p className="text-xs text-bad">PINs don&apos;t match.</p>}

        <button className="btn-primary w-full py-4" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {mode === "signin" ? "Sign in" : "Create account"}
        </button>
        {error && <p className="text-sm text-bad" role="alert">{error}</p>}
      </form>

      {mode === "signup" ? (
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Pick a PIN you don&apos;t use anywhere else, not your bank or phone PIN. It&apos;s stored scrambled, so nobody
          can read it. There&apos;s no email, so if you forget it, ask whoever runs your MyMDb to reset it.
        </p>
      ) : (
        <p className="mt-4 text-xs text-muted">Forgot your PIN? Ask whoever runs your MyMDb to reset it.</p>
      )}

    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
