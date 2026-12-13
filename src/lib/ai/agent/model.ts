import "server-only";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { modelKeyFor } from "../llm";

// The agent's chat model, picked like every other feature: LLM_AGENT, else LLM, else the
// default in models.json. LangChain's wrappers give both providers the same interface
// (invoke, bindTools, streaming), which is what LangGraph builds on.
//
// Returns null when the provider's API key isn't set.
export function agentModel(): { key: string; model: BaseChatModel } | null {
  const key = modelKeyFor("agent");
  const [provider, ...rest] = key.split("/");
  const name = rest.join("/");

  if (provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return null;
    // No temperature: current Claude models reject non-default sampling settings. Effort is
    // the lever; medium suits a few tool calls and a short answer.
    return { key, model: new ChatAnthropic({ model: name, apiKey, maxTokens: 8192, outputConfig: { effort: "medium" } }) };
  }
  if (provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    // Gemini 3 thinks at "high" by default, which added 5-8s before each answer started.
    return { key, model: new ChatGoogleGenerativeAI({ model: name, apiKey, temperature: 0.3, thinkingConfig: { thinkingLevel: "LOW" } }) };
  }
  throw new Error(`The agent supports anthropic and gemini models, not "${key}". Set LLM_AGENT.`);
}
