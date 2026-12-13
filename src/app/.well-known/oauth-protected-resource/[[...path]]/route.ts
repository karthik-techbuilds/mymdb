import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";

// RFC 9728 metadata for /api/mcp: tells MCP clients to sign in with Supabase Auth.
const handler = protectedResourceHandler({
  authServerUrls: [`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`],
});

const options = metadataCorsOptionsRequestHandler();

export { handler as GET, options as OPTIONS };
