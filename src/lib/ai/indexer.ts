import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import type { Embedder } from "./embeddings";

// Embeds docs that are new or whose text changed since they were last embedded.
// Triggers keep search_docs in sync with films and recommendations; this catches the
// vectors up. It runs after each search (so a new recommendation becomes searchable
// within a search or two) and in bulk from ai/build_index.py.
export async function embedPending(embedder: Embedder, limit = 100): Promise<number> {
  const admin = createAdminClient();
  const { data: docs, error } = await admin.rpc("search_docs_to_embed", { p_model: embedder.key, p_limit: limit });
  if (error) throw error;
  const pending = (docs ?? []) as { doc_key: string; content: string; content_hash: string }[];
  if (!pending.length) return 0;

  const vectors = await embedder.embed(
    pending.map((d) => d.content),
    "document",
  );
  const { error: upsertError } = await admin.from("search_embeddings").upsert(
    pending.map((d, i) => ({
      doc_key: d.doc_key,
      model: embedder.key,
      content_hash: d.content_hash,
      embedding: JSON.stringify(vectors[i]),
    })),
  );
  if (upsertError) throw upsertError;
  return pending.length;
}
