"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Email + one-time code rather than a magic link: on iPhone an installed web
// app and Safari keep separate sessions, so a link opened from Mail would sign
// in Safari, not the app.
//
// NEXT_PUBLIC_DEV_PASSWORD_LOGIN=true swaps this for email + password so the
// app can be tested before email sending (SMTP) is set up. Needs "Confirm
// email" turned off in Supabase. Never enable it for real users.
const DEV_PASSWORD_LOGIN = process.env.NEXT_PUBLIC_DEV_PASSWORD_LOGIN === "true";
// NEXT_PUBLIC_DEV_GUEST_LOGIN=true skips this screen entirely: each browser
// becomes its own anonymous Supabase user (a private window = a second person).
// Needs "Allow anonymous sign-ins" in Supabase. Testing only.
const DEV_GUEST_LOGIN = process.env.NEXT_PUBLIC_DEV_GUEST_LOGIN === "true";

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guest, setGuest] = useState(DEV_GUEST_LOGIN);
  const guestTried = useRef(false);

  useEffect(() => {
    if (!DEV_GUEST_LOGIN || guestTried.current) return;
    guestTried.current = true;
    createClient()
      .auth.signInAnonymously()
      .then(({ error }) => {
        if (!error) return signedIn();
        setGuest(false);
        setError(
          error.code === "anonymous_provider_disabled"
            ? 'Guest sign-in is off. Turn on "Allow anonymous sign-ins" in Supabase → Authentication → Sign In / Providers.'
            : error.message,
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (error) return setError(error.message);
    setStep("code");
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: "email",
    });
    setBusy(false);
    if (error) return setError(error.message);
    signedIn();
  }

  function signedIn() {
    // Only follow in-app paths, never an absolute URL from the query string.
    router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
    router.refresh();
  }

  async function passwordAuth(kind: "signin" | "signup") {
    setBusy(true);
    setError(null);
    const auth = createClient().auth;
    const creds = { email: email.trim(), password };
    const { data, error } =
      kind === "signin" ? await auth.signInWithPassword(creds) : await auth.signUp(creds);
    setBusy(false);
    if (error?.code === "invalid_credentials") {
      return setError("Wrong password, or no account with this email yet. New here? Tap Create account.");
    }
    if (error) return setError(error.message);
    if (!data.session) {
      return setError('No session returned. Turn off "Confirm email" in Supabase → Authentication → Sign In / Providers → Email.');
    }
    signedIn();
  }

  if (guest) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 text-muted">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
        Signing you in as a test user…
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="display animate-rise text-[64px] leading-none">
        Reel<span className="text-accent italic">pick</span>
      </h1>
      <p className="display mt-3 animate-rise text-2xl text-muted">Film picks from your people, one at a time.</p>

      {DEV_PASSWORD_LOGIN ? (
        <form
          className="mt-10 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void passwordAuth("signin");
          }}
        >
          <p className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
            Testing mode: password sign-in, no emails sent.
          </p>
          <input
            className="input"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (6+ characters)"
          />
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-primary" disabled={busy}>
              Sign in
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => passwordAuth("signup")}>
              Create account
            </button>
          </div>
        </form>
      ) : step === "email" ? (
        <form onSubmit={sendCode} className="mt-10 space-y-3">
          <label className="block text-sm text-muted" htmlFor="email">
            Your email
          </label>
          <input
            id="email"
            className="input"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Sending…" : "Send me a code"}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-10 space-y-3">
          <label className="block text-sm text-muted" htmlFor="code">
            Enter the code we emailed to <span className="text-text">{email}</span>
          </label>
          <input
            id="code"
            className="input text-center text-2xl tracking-[0.4em]"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6,10}"
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          <button
            type="button"
            className="w-full py-2 text-sm text-muted"
            onClick={() => {
              setStep("email");
              setCode("");
              setError(null);
            }}
          >
            Use a different email
          </button>
        </form>
      )}

      {error && <p className="mt-4 text-sm text-bad">{error}</p>}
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
