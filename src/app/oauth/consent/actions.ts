"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Approve or deny an app's request to connect. Supabase returns the address to send the
// browser back to (the AI app, with a code or an error).
export async function decideConsent(authorizationId: string, approve: boolean) {
  const supabase = await createClient();
  const { data, error } = approve
    ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
  if (error || !data) redirect(`/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}&failed=1`);
  redirect(data.redirect_url);
}
