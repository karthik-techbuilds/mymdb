import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import MODELS from "./models.json";

// Text generation behind one interface. Which model, by environment variable:
//
//   LLM=claude            a short name from models.json (claude, claude-sonnet, gemini,
//                         gemini-lite, gpt) or a full key like gemini/gemini-3.6-flash
//   LLM_WHY_WATCH=gemini  per-feature overrides (also LLM_MOODS, LLM_AGENT); unset = use LLM
//   ANTHROPIC_API_KEY / GEMINI_API_KEY / OPENAI_API_KEY for whichever providers you use
//
// (Older LLM_PROVIDER / LLM_MODEL still work when LLM is unset.) On Vercel, changing a
// variable takes effect on the next deploy. Cached "Why" answers are keyed by model, so a
// switch regenerates them rather than serving the old model's answers.
//
// generateJson() asks for JSON matching a schema and returns it parsed, with tokens,
// estimated cost and latency for logging. It does not trust the model: callers validate
// the shape themselves. ai/llm.py mirrors this file for offline evals.
//
// To add a provider: write a function returning { text, usage } and add it to PROVIDERS.

export type JsonSchema = Record<string, unknown>;
export type LlmRequest = { system: string; prompt: string; schema: JsonSchema; temperature?: number };
export type LlmResult = {
  data: unknown;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null; // estimate from models.json prices; null when unknown
  latencyMs: number;
};
export type Feature = "why_watch" | "moods" | "agent";

type Raw = { text: string; inputTokens?: number; outputTokens?: number };
type ProviderFn = (model: string, apiKey: string, req: LlmRequest) => Promise<Raw>;

const PROVIDERS: Record<string, { keyVar: string; run: ProviderFn }> = {
  anthropic: { keyVar: "ANTHROPIC_API_KEY", run: anthropic },
  gemini: { keyVar: "GEMINI_API_KEY", run: gemini },
  openai: { keyVar: "OPENAI_API_KEY", run: openai },
};

type ModelInfo = { key: string; input: number | null; output: number | null };
const NAMED = MODELS.models as Record<string, ModelInfo>;

// "claude" -> "anthropic/claude-haiku-5-5"; a full "provider/model" key passes through.
export function resolveModel(spec: string): string {
  const named = NAMED[spec];
  if (named) return named.key;
  if (!spec.includes("/")) throw new Error(`Unknown model "${spec}" (names: ${Object.keys(NAMED).join(", ")}, or provider/model)`);
  return spec;
}

function modelSpec(feature?: Feature): string {
  const env = process.env;
  const perFeature = feature ? env[`LLM_${feature.toUpperCase()}`] : undefined;
  if (perFeature) return perFeature;
  if (env.LLM) return env.LLM;
  if (env.LLM_PROVIDER) {
    const fallback = Object.values(NAMED).find((m) => m.key.startsWith(`${env.LLM_PROVIDER}/`));
    return env.LLM_MODEL ? `${env.LLM_PROVIDER}/${env.LLM_MODEL}` : (fallback?.key ?? env.LLM_PROVIDER);
  }
  return MODELS.default;
}

// The "provider/model" key a feature is set to use.
export function modelKeyFor(feature?: Feature): string {
  return resolveModel(modelSpec(feature));
}

export function estimateCost(key: string, inputTokens: number | null, outputTokens: number | null): number | null {
  const price = Object.values(NAMED).find((m) => m.key === key);
  if (price?.input == null || price.output == null || inputTokens == null || outputTokens == null) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1e6;
}

export interface Llm {
  readonly key: string;
  generateJson(req: LlmRequest): Promise<LlmResult>;
}

// The model for a feature, or null when its provider's API key isn't set.
export function getLlm(feature?: Feature): Llm | null {
  const key = modelKeyFor(feature);
  const slash = key.indexOf("/");
  const provider = key.slice(0, slash);
  const model = key.slice(slash + 1);
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`Unknown provider "${provider}" in "${key}" (have: ${Object.keys(PROVIDERS).join(", ")})`);
  const apiKey = process.env[spec.keyVar];
  if (!apiKey) return null;

  return {
    key,
    async generateJson(req) {
      const started = Date.now();
      const raw = await spec.run(model, apiKey, req);
      let data: unknown;
      try {
        data = JSON.parse(raw.text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
      } catch {
        throw new Error(`${key} returned invalid JSON: ${raw.text.slice(0, 200)}`);
      }
      return {
        data,
        model: key,
        inputTokens: raw.inputTokens ?? null,
        outputTokens: raw.outputTokens ?? null,
        costUsd: estimateCost(key, raw.inputTokens ?? null, raw.outputTokens ?? null),
        latencyMs: Date.now() - started,
      };
    },
  };
}

async function post<T>(url: string, headers: Record<string, string>, body: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    throw new Error(`LLM request failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
}

async function gemini(model: string, apiKey: string, req: LlmRequest): Promise<Raw> {
  type Res = {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const data = await post<Res>(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { "x-goog-api-key": apiKey },
    {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      generationConfig: {
        temperature: req.temperature ?? 0.4,
        responseMimeType: "application/json",
        responseJsonSchema: req.schema,
        // Short, schema-bound answers don't need much reasoning, and Gemini 3's default
        // (high) thinking added seconds per call. Same idea as Claude's effort "low".
        thinkingConfig: { thinkingLevel: "low" },
      },
    },
  );
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("");
  if (!text) throw new Error(`Gemini returned no text (finishReason: ${candidate?.finishReason ?? "none"})`);
  return {
    text,
    inputTokens: data.usageMetadata?.promptTokenCount,
    outputTokens: data.usageMetadata?.candidatesTokenCount,
  };
}

async function openai(model: string, apiKey: string, req: LlmRequest): Promise<Raw> {
  type Res = {
    choices: { message: { content: string | null } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const data = await post<Res>(
    "https://api.openai.com/v1/chat/completions",
    { authorization: `Bearer ${apiKey}` },
    {
      model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      response_format: { type: "json_schema", json_schema: { name: "answer", schema: req.schema, strict: true } },
    },
  );
  return {
    text: data.choices[0]?.message.content ?? "",
    inputTokens: data.usage?.prompt_tokens,
    outputTokens: data.usage?.completion_tokens,
  };
}

// Claude through the official SDK (it retries 429s and 5xx itself). Differences from the others:
// - no temperature: current Claude models reject non-default sampling settings; `effort` is
//   the lever instead ("low" suits short, schema-bound answers like these)
// - thinking is on by default and counts toward max_tokens, so leave room
// - output_config.format guarantees JSON matching the schema; the reply may start with
//   thinking blocks, so read the text blocks by type
let anthropicClient: Anthropic | null = null;

async function anthropic(model: string, apiKey: string, req: LlmRequest): Promise<Raw> {
  anthropicClient ??= new Anthropic({ apiKey });
  const res = await anthropicClient.messages.create({
    model,
    max_tokens: 4096,
    system: req.system,
    messages: [{ role: "user", content: req.prompt }],
    output_config: { effort: "low", format: { type: "json_schema", schema: req.schema } },
  });
  if (res.stop_reason === "refusal") throw new Error(`Claude declined (${res.stop_details?.category ?? "no category"})`);
  if (res.stop_reason === "max_tokens") throw new Error("Claude ran out of tokens before finishing the JSON");
  const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return { text, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
}
