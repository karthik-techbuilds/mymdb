import "server-only";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { TOOL_SPECS, WRITES } from "../ai/agent/spec";
import { makeTools } from "../ai/agent/tools";
import { createTokenClient } from "../supabase/token";

// MyMDb as an MCP server (/api/mcp): the same five tools as the in-app "Plan tonight"
// agent, from the same definitions (prompts/plan_agent.json) and code (ai/agent/tools.ts).
// The difference is the harness: here the connecting app (Claude, ChatGPT, Gemini...) runs
// the loop with its own model, and asks the person before calling the one tool that
// changes data. Every call acts as the signed-in person through RLS, never the secret key.

export const INSTRUCTIONS = `MyMDb is the user's app for films and series recommended by friends in private groups, plus their own watchlist.
Use these tools to help them decide what to watch, from their friends' recommendations and their list only.
- Turn requests into filters: "under 2 hours" -> max_minutes 120, "Malayalam" -> language "ml", "a series" -> kind "tv".
- pick_title and search_library return each title's length, where it streams in India and what friends said; quote friends where you can. Use title_details for more on one title.
- Only suggest titles a tool returned; don't invent details.
- set_status changes the user's list: only when they ask.`;

const TITLES: Record<string, string> = {
  pick_title: "Pick a title for tonight",
  search_library: "Search by description",
  title_details: "Title details and friends' notes",
  my_history: "Recent watching history",
  set_status: "Add to my list",
};

type Ctx = { http?: { authInfo?: { token: string; extra?: Record<string, unknown> } } };

function asUser(ctx: Ctx) {
  const auth = ctx.http?.authInfo;
  const userId = auth?.extra?.userId;
  if (!auth || typeof userId !== "string") throw new Error("Not signed in to MyMDb.");
  return { supabase: createTokenClient(auth.token), userId };
}

export function registerTools(server: McpServer) {
  for (const spec of TOOL_SPECS) {
    const writes = WRITES.has(spec.name);
    server.registerTool(
      spec.name,
      {
        title: TITLES[spec.name] ?? spec.name,
        description: spec.description,
        inputSchema: z.fromJSONSchema(spec.parameters),
        // Hints for the connecting app: it can run read-only tools freely and should
        // confirm set_status. It only adds to or updates the list, never deletes.
        annotations: writes
          ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
          : { readOnlyHint: true, openWorldHint: false },
      },
      async (args: unknown, ctx: Ctx) => {
        const { supabase, userId } = asUser(ctx);
        const result = await makeTools(supabase, userId)(spec.name, (args ?? {}) as Record<string, unknown>);
        const isError = !!result && typeof result === "object" && "error" in result;
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], isError };
      },
    );
  }
}
