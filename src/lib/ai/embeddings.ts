import "server-only";

// Embedding providers behind one interface, chosen by environment variables:
//
//   EMBEDDING_PROVIDER  gemini (default) | openai
//   EMBEDDING_MODEL     defaults per provider below
//   EMBEDDING_DIMS      defaults to 768
//   GEMINI_API_KEY / OPENAI_API_KEY
//
// Every stored vector is labelled with the embedder's key, '<provider>/<model>@<dims>',
// and search only compares vectors with the same key. Changing any of the three values
// gives a new key: run `python3 ai/build_index.py` to embed everything for it, then deploy.
// ai/embedders.py mirrors this file; keep the keys identical.
//
// To add a provider: write a function returning number[][] and add it to PROVIDERS.

export type EmbedPurpose = "document" | "query";

export interface Embedder {
  readonly key: string;
  embed(texts: string[], purpose: EmbedPurpose): Promise<number[][]>;
}

type Settings = { model: string; dims: number; apiKey: string };
type ProviderFn = (s: Settings, texts: string[], purpose: EmbedPurpose) => Promise<number[][]>;

const PROVIDERS: Record<string, { defaultModel: string; keyVar: string; batch: number; run: ProviderFn }> = {
  gemini: { defaultModel: "gemini-embedding-001", keyVar: "GEMINI_API_KEY", batch: 100, run: gemini },
  openai: { defaultModel: "text-embedding-3-small", keyVar: "OPENAI_API_KEY", batch: 512, run: openai },
};

// null when not configured; search then falls back to keywords only.
export function getEmbedder(): Embedder | null {
  const provider = process.env.EMBEDDING_PROVIDER || "gemini";
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`Unknown EMBEDDING_PROVIDER "${provider}" (have: ${Object.keys(PROVIDERS).join(", ")})`);
  const apiKey = process.env[spec.keyVar];
  if (!apiKey) return null;

  const s: Settings = {
    model: process.env.EMBEDDING_MODEL || spec.defaultModel,
    dims: Number(process.env.EMBEDDING_DIMS) || 768,
    apiKey,
  };
  return {
    key: `${provider}/${s.model}@${s.dims}`,
    async embed(texts, purpose) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += spec.batch) {
        out.push(...(await spec.run(s, texts.slice(i, i + spec.batch), purpose)));
      }
      return out.map(normalize);
    },
  };
}

// Unit length, so cosine distance behaves the same for every provider.
// (Gemini only normalizes its full-size 3072-dim output itself.)
function normalize(v: number[]) {
  const len = Math.hypot(...v) || 1;
  return v.map((x) => x / len);
}

async function post<T>(url: string, headers: Record<string, string>, body: unknown): Promise<T> {
  // Free tiers rate-limit; back off and retry a few times on 429 and 5xx.
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      continue;
    }
    throw new Error(`Embedding request failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
}

// Gemini tells documents and queries apart, which helps retrieval.
async function gemini(s: Settings, texts: string[], purpose: EmbedPurpose) {
  const model = `models/${s.model}`;
  const data = await post<{ embeddings: { values: number[] }[] }>(
    `https://generativelanguage.googleapis.com/v1beta/${model}:batchEmbedContents`,
    { "x-goog-api-key": s.apiKey },
    {
      requests: texts.map((text) => ({
        model,
        content: { parts: [{ text }] },
        taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
        outputDimensionality: s.dims,
      })),
    },
  );
  return data.embeddings.map((e) => e.values);
}

async function openai(s: Settings, texts: string[]) {
  const data = await post<{ data: { index: number; embedding: number[] }[] }>(
    "https://api.openai.com/v1/embeddings",
    { authorization: `Bearer ${s.apiKey}` },
    { model: s.model, input: texts, dimensions: s.dims },
  );
  return data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}
