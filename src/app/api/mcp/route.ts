import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyToken } from "@/lib/mcp/auth";
import { INSTRUCTIONS, registerTools } from "@/lib/mcp/tools";

// Each tool is a quick Supabase read or write (search_library also embeds the query), so cap
// how long a request can hold a function instance, even if a client idles or reconnects.
export const maxDuration = 60;

// MyMDb's MCP endpoint. Add https://<app>/api/mcp as a custom connector in Claude (or any
// MCP client); it signs in through Supabase's OAuth server and the /oauth/consent page.
const handler = withMcpAuth(
  createMcpHandler(registerTools, { serverInfo: { name: "mymdb", version: "1.0.0" }, instructions: INSTRUCTIONS }),
  verifyToken,
  { required: true, resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp" },
);

export { handler as GET, handler as POST, handler as DELETE };
