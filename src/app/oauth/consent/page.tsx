import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { emailToUsername } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { decideConsent } from "./actions";

export const metadata: Metadata = { title: "Connect to MyMDb" };

// Supabase's OAuth server sends AI apps that connect (Claude, ChatGPT, Gemini) here, with an
// authorization_id. The proxy has already sent signed-out visitors to /login and back.
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string; failed?: string }> }) {
  const { authorization_id: id, failed } = await searchParams;
  const shell = (children: React.ReactNode) => (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">{children}</main>
  );
  if (!id) return shell(<p className="text-sm text-muted">This link is missing its authorization id. Start connecting again from your AI app.</p>);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) {
    return shell(<p className="text-sm text-muted">This request has expired or was already used. Start connecting again from your AI app.</p>);
  }
  // Approved before: Supabase skips the question.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const app = data.client.name || "An app";
  const username = emailToUsername(data.user.email);
  return shell(
    <section className="card p-5">
      <p className="eyebrow">Connect</p>
      <h1 className="display mt-1 text-[30px] leading-tight">
        Let {app} use <span className="text-accent italic">My</span>MDb?
      </h1>
      {username && <p className="mt-1 text-sm text-muted">Signed in as @{username}</p>}

      <div className="mt-4 space-y-2 text-[15px]">
        <p>{app} will be able to:</p>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Pick and search titles from your groups and your list</li>
          <li>Read titles&apos; details and what friends said about them</li>
          <li>See what you&apos;ve watched and liked</li>
          <li>Add titles to your list, when you ask it to</li>
        </ul>
        <p className="text-sm text-faint">
          It sees only what you see in the app. It can&apos;t recommend titles to your groups, remove anything or change your account.
        </p>
      </div>

      {failed && <p className="mt-3 text-sm text-bad">That didn&apos;t work. Try again, or start connecting again from your AI app.</p>}
      <div className="mt-5 grid grid-cols-2 gap-2">
        <form action={decideConsent.bind(null, id, false)}>
          <button className="btn-ghost w-full">Deny</button>
        </form>
        <form action={decideConsent.bind(null, id, true)}>
          <button className="btn-primary w-full">Allow</button>
        </form>
      </div>
    </section>,
  );
}
