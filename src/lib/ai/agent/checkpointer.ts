import "server-only";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import pg from "pg";
import { SUPABASE_CA } from "@/lib/supabase/ca";

// LangGraph's checkpointer: saves the agent's full state (messages, pending approvals)
// after every step, keyed by thread_id, in the private langgraph schema (migration 0012).
// That's what lets a conversation continue across requests, which serverless functions
// can't hold in memory, and pause for approval then resume in a later request.
//
// It needs a direct database connection (SUPABASE_DB_URL, the session pooler string), so
// it bypasses row-level security: the API route must check thread ownership itself
// (agent_threads) before loading any thread.
//
// TLS is verified against Supabase's CA (src/lib/supabase/ca.ts), which Node doesn't ship.
// Without the CA there's no checkpointer, rather than an unverified connection.
//
// One small pool per server instance. setup() is never called: the tables come from the
// migration, so the app never runs DDL.

let saver: PostgresSaver | null = null;

export function checkpointer(): PostgresSaver | null {
  if (saver) return saver;
  const url = process.env.SUPABASE_DB_URL;
  const ca = process.env.SUPABASE_DB_CA || SUPABASE_CA;
  if (!url || !ca) return null;
  // sslmode in the URL would override the ssl options below.
  const connection = new URL(url);
  connection.searchParams.delete("sslmode");
  const pool = new pg.Pool({
    connectionString: connection.toString(),
    ssl: { ca, rejectUnauthorized: true },
    max: 3,
    idleTimeoutMillis: 10_000,
  });
  pool.on("error", (e) => console.error("checkpointer pool", e));
  saver = new PostgresSaver(pool, undefined, { schema: "langgraph" });
  return saver;
}
