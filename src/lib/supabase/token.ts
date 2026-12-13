import "server-only";
import { createClient } from "@supabase/supabase-js";

// Acts as the user a bearer token belongs to (RLS applies), for callers that sign in
// without cookies, such as the MCP connector. Create one per request.
export function createTokenClient(accessToken: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    accessToken: async () => accessToken,
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
