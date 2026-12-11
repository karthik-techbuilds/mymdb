import "server-only";

// Text generation behind one interface, chosen by environment variables:
//
//   LLM_PROVIDER  gemini (default) | openai
//   LLM_MODEL     defaults per provider below; model names change often, so check
//                 the provider's model list and set this explicitly
//   GEMINI_API_KEY / OPENAI_API_KEY
//
// generateJson() asks for JSON matching a schema and returns it parsed, with token
// counts and latency for logging. It does not trust the model: callers validate the
// shape themselves. ai/llm.py mirrors this file for offline evals.
//
// To add a provider: write a function returning { text, usage } and add it to PROVIDERS.

export type JsonSchema = Record<string, unknown>;
export type LlmRequest = { system: string; prompt: string; schema: JsonSchema; temperature?: number };
export type LlmResult = { data: unknown; model: string; inputTokens: number | null; outputTokens: number | null; latencyMs: number };

type Raw = { text: string; inputTokens?: number; outputTokens?: number };
type ProviderFn = (model: string, apiKey: string, req: LlmRequest) => Promise<Raw>;

const PROVIDERS: Record<string, { defaultModel: string; keyVar: string; run: ProviderFn }> = {
  gemini: { defaultModel: "gemini-3.6-flash", keyVar: "GEMINI_API_KEY", run: gemini },
  openai: { defaultModel: "gpt-5-mini", keyVar: "OPENAI_API_KEY", run: openai },
};

export interface Llm {
  readonly key: string;
  generateJson(req: LlmRequest): Promise<LlmResult>;
}

// null when not configured.
export function getLlm(): Llm | null {
  const provider = process.env.LLM_PROVIDER || "gemini";
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`Unknown LLM_PROVIDER "${provider}" (have: ${Object.keys(PROVIDERS).join(", ")})`);
  const apiKey = process.env[spec.keyVar];
  if (!apiKey) return null;
  const model = process.env.LLM_MODEL || spec.defaultModel;
  const key = `${provider}/${model}`;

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
