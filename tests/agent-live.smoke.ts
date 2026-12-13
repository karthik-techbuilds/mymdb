// Live smoke test of the "Plan tonight" graph with the real model from .env.local
// (LLM_AGENT / LLM) and canned tool results, so it needs no sign-in and touches no data.
// Checks the parts most likely to break with a real provider: tool calling across
// several steps, streaming, and the approval pause and resume.
//
//   LLM_AGENT=gemini npm run smoke:agent      (costs a few cents at most; free tier: $0)

import fs from "node:fs";
import { Command, MemorySaver } from "@langchain/langgraph";
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";

// tsx doesn't read .env.local; load it without overriding what's already set.
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const LIBRARY: Record<string, object> = {
  "movie:1": { title_id: "movie:1", title: "Drishyam", type: "film", language: "ml", minutes: 160, genres: ["Crime", "Thriller"], stream_in_india: ["JioHotstar"] },
  "movie:2": { title_id: "movie:2", title: "Before Sunrise", type: "film", language: "en", minutes: 101, genres: ["Romance", "Drama"], stream_in_india: ["Prime Video"] },
  "movie:3": { title_id: "movie:3", title: "Kumbalangi Nights", type: "film", language: "ml", minutes: 135, genres: ["Drama", "Comedy"], stream_in_india: ["Prime Video"] },
};
const calls: { name: string; args: Record<string, unknown> }[] = [];
const runTool = async (name: string, args: Record<string, unknown>) => {
  calls.push({ name, args });
  if (name === "pick_title") {
    const max = Number(args.max_minutes ?? 999);
    if (args.mood) return { result: "Nothing matches these filters. Try loosening one (mood and genre are the strictest)." };
    return Object.values(LIBRARY).find((f) => (f as { minutes: number }).minutes <= max) ?? { result: "Nothing matches." };
  }
  if (name === "search_library") return [LIBRARY["movie:2"]];
  if (name === "title_details") {
    const f = LIBRARY[String(args.title_id)];
    return f ? { ...f, friends_say: ["Priya's note in Movie Club: one night of talking that somehow feels like a lifetime"] } : { error: "No such title" };
  }
  if (name === "my_history") return [{ title_id: "movie:3", title: "Kumbalangi Nights", status: "watched", verdict: "liked" }];
  if (name === "set_status") return { result: `${args.title_id} is now '${args.status}' on your list.` };
  return { error: "Unknown tool" };
};

async function main() {
  const { agentModel } = await import("../src/lib/ai/agent/model");
  const { buildGraph } = await import("../src/lib/ai/agent/graph");
  const chat = agentModel();
  if (!chat) throw new Error("No API key for the configured agent model");
  console.log(`model: ${chat.key}\n`);
  const graph = buildGraph(chat.model, runTool, new MemorySaver());
  const config = { configurable: { thread_id: "smoke" }, recursionLimit: 24 };

  async function turn(input: Parameters<typeof graph.stream>[0], label: string) {
    const started = Date.now();
    let streamed = 0;
    const stream = await graph.stream(input, { ...config, streamMode: ["updates", "messages"] });
    for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
      if (mode === "messages") {
        const [msg, meta] = chunk as [BaseMessage, { langgraph_node?: string }];
        if (meta?.langgraph_node === "agent" && msg.text) streamed += 1;
      }
    }
    const state = await graph.getState(config);
    const last = state.values.messages.at(-1) as BaseMessage;
    const pending = state.tasks.flatMap((t) => t.interrupts.map((i) => i.value)).flat();
    console.log(`> ${label}  (${((Date.now() - started) / 1000).toFixed(1)}s, ${streamed} streamed chunks)`);
    console.log(`  tools: ${calls.splice(0).map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ") || "none"}`);
    if (pending.length) console.log(`  waiting for approval: ${JSON.stringify(pending)}`);
    else console.log(`  answer: ${last.text.trim().replace(/\n+/g, " ").slice(0, 400)}`);
    console.log();
    return pending as { id: string }[];
  }

  await turn({ messages: [new HumanMessage("Something light, under 2 hours")] }, "Something light, under 2 hours");
  await turn({ messages: [new HumanMessage("Anything in Malayalam?")] }, "Anything in Malayalam?");
  const pending = await turn({ messages: [new HumanMessage("Add Before Sunrise to my list")] }, "Add Before Sunrise to my list");
  if (pending.length) {
    await turn(new Command({ resume: { [pending[0].id]: true } }) as Parameters<typeof graph.stream>[0], "(tapped Add)");
  }

  let input = 0;
  let output = 0;
  for (const m of (await graph.getState(config)).values.messages as BaseMessage[]) {
    const u = (m as { usage_metadata?: { input_tokens?: number; output_tokens?: number } }).usage_metadata;
    input += u?.input_tokens ?? 0;
    output += u?.output_tokens ?? 0;
  }
  const { estimateCost } = await import("../src/lib/ai/llm");
  const cost = estimateCost(chat.key, input, output);
  console.log(`tokens: ${input} in, ${output} out; paid-tier cost ~$${cost?.toFixed(4) ?? "n/a"}`);
}

void main();
