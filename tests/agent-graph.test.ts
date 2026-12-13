// Offline test of the "Plan tonight" graph (src/lib/ai/agent/graph.ts): a scripted model,
// fake tools, and the real Postgres checkpointer on a local test database. No API keys.
//
//   TEST_DB_URL=postgresql://... TEST_DB_CA=path/to/ca.crt npm run test:agent
//
// The database needs migration 0012 (the langgraph schema). Each check uses a fresh graph
// and model where a new HTTP request would, so memory must come from Postgres.
// Runs with --conditions=react-server so the "server-only" modules can load outside Next.

import fs from "node:fs";
import pg from "pg";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { Command } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { buildGraph, MAX_TOOL_CALLS } from "../src/lib/ai/agent/graph";
import { toTranscript } from "../src/lib/ai/agent/transcript";

const { TEST_DB_URL, TEST_DB_CA } = process.env;
if (!TEST_DB_URL || !TEST_DB_CA) {
  console.log("skipped: set TEST_DB_URL and TEST_DB_CA (a local test database with migration 0012)");
  process.exit(0);
}

// Replies with the next scripted message each time it's called.
class Scripted extends BaseChatModel {
  seen: BaseMessage[][] = [];
  constructor(private queue: AIMessage[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  // The graph binds tools; the script already knows what to call.
  bindTools() {
    return this as unknown as ReturnType<NonNullable<BaseChatModel["bindTools"]>>;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.seen.push(messages);
    const message = this.queue.shift() ?? new AIMessage("(script ran out)");
    return { generations: [{ message, text: message.text }] };
  }
}

const call = (id: string, name: string, args: Record<string, unknown>) => ({ id, name, args, type: "tool_call" as const });
let failures = 0;
const check = (ok: unknown, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures += 1;
};

const pool = new pg.Pool({
  connectionString: TEST_DB_URL,
  ssl: { ca: fs.readFileSync(TEST_DB_CA, "utf8"), rejectUnauthorized: true },
  max: 2,
});
const saver = new PostgresSaver(pool, undefined, { schema: "langgraph" });

const ran: string[] = [];
const runTool = async (name: string, args: Record<string, unknown>) => {
  ran.push(name);
  if (name === "pick_title") return { title_id: "movie:2", title: "Before Sunrise", minutes: 101 };
  if (name === "set_status") return { result: `${args.title_id} is now '${args.status}' on your list.` };
  return { error: `Unknown tool '${name}'` };
};

type Graph = ReturnType<typeof buildGraph>;
async function turn(graph: Graph, input: Parameters<Graph["stream"]>[0], thread: string) {
  const nodes: string[] = [];
  const stream = await graph.stream(input, {
    configurable: { thread_id: thread },
    recursionLimit: 24,
    streamMode: ["updates", "messages"],
  });
  for await (const [mode, chunk] of stream as AsyncIterable<[string, object]>) {
    if (mode === "updates") nodes.push(...Object.keys(chunk));
  }
  return { nodes, state: await graph.getState({ configurable: { thread_id: thread } }) };
}
const resume = (decisions: Record<string, boolean>) => new Command({ resume: decisions }) as Parameters<Graph["stream"]>[0];
const ask = (text: string) => ({ messages: [new HumanMessage(text)] });

async function main() {
  // 1. A read, then an answer
  const t1 = crypto.randomUUID();
  let model = new Scripted([
    new AIMessage({ content: "", tool_calls: [call("c1", "pick_title", { max_minutes: 120 })] }),
    new AIMessage("Try Before Sunrise (1h41). Two strangers, one night in Vienna."),
  ]);
  let r = await turn(buildGraph(model, runTool, saver), ask("something under 2 hours"), t1);
  check(r.nodes.join(",") === "agent,tools,agent", `read path is agent -> tools -> agent (${r.nodes})`);
  check(ran.join() === "pick_title", "pick_title ran once");
  const items = toTranscript(r.state.values.messages);
  check(items.length === 2 && items[1].titles?.[0]?.id === "movie:2", "transcript: the answer, with a Before Sunrise card");

  // 2. Next question on the same thread, from a fresh graph and model (a new request)
  model = new Scripted([
    new AIMessage({ content: "", tool_calls: [call("w1", "set_status", { title_id: "movie:2", status: "watchlist" })] }),
    new AIMessage("Okay, I won't add it. Want something else?"),
  ]);
  r = await turn(buildGraph(model, runTool, saver), ask("add it to my list"), t1);
  check(model.seen[0].some((m) => m.text.includes("Before Sunrise")), "the model sees the earlier answer (memory from Postgres)");
  check(r.nodes.includes("__interrupt__"), "a write pauses at approve (interrupt)");
  const pending = r.state.tasks.flatMap((t) => t.interrupts.map((i) => i.value)).flat() as { id: string }[];
  check(pending.length === 1 && pending[0].id === "w1", "the pending write is w1");
  check(!ran.includes("set_status"), "nothing written before the person answers");

  // 3. The person declines, in another fresh request
  r = await turn(buildGraph(model, runTool, saver), resume({ w1: false }), t1);
  check(!ran.includes("set_status"), "a declined write never runs");
  const told = r.state.values.messages.find((m: BaseMessage) => ToolMessage.isInstance(m) && m.tool_call_id === "w1");
  check(String(told?.content).includes("declined"), "the model is told the person declined");
  check(r.state.tasks.every((t) => !t.interrupts.length), "nothing left waiting");

  // 4. Approve on a new thread: the write runs exactly once, though approve re-runs on resume
  const t2 = crypto.randomUUID();
  model = new Scripted([
    new AIMessage({ content: "", tool_calls: [call("w2", "set_status", { title_id: "movie:2", status: "watchlist" })] }),
    new AIMessage("Added Before Sunrise to your list."),
  ]);
  await turn(buildGraph(model, runTool, saver), ask("add Before Sunrise"), t2);
  await turn(buildGraph(model, runTool, saver), resume({ w2: true }), t2);
  check(ran.filter((n) => n === "set_status").length === 1, "an approved write runs exactly once");

  // 5. Tool budget: reads beyond MAX_TOOL_CALLS are refused, then the model answers
  model = new Scripted([
    ...Array.from({ length: 7 }, (_, i) => new AIMessage({ content: "", tool_calls: [call(`b${i}`, "pick_title", {})] })),
    new AIMessage("Here's what I found."),
  ]);
  ran.length = 0;
  r = await turn(buildGraph(model, runTool, saver), ask("keep looking"), crypto.randomUUID());
  check(ran.length === MAX_TOOL_CALLS, `only ${ran.length} of 7 tool calls ran (budget ${MAX_TOOL_CALLS})`);
  const refused = r.state.values.messages.filter((m: BaseMessage) => String(m.content).includes("budget"));
  check(refused.length === 7 - MAX_TOOL_CALLS, "the over-budget calls told the model to answer");

  // 6. A model that never stops calling tools hits the step limit
  model = new Scripted(
    Array.from({ length: 30 }, (_, i) => new AIMessage({ content: "", tool_calls: [call(`x${i}`, "pick_title", {})] })),
  );
  try {
    await turn(buildGraph(model, runTool, saver), ask("loop"), crypto.randomUUID());
    check(false, "a runaway loop stops");
  } catch (e) {
    check((e as Error).name === "GraphRecursionError", "a runaway loop stops (GraphRecursionError)");
  }

  const { rows } = await pool.query("select count(distinct thread_id)::int as n from langgraph.checkpoints");
  check(rows[0].n >= 3, `state saved in the langgraph schema (${rows[0].n} threads)`);
  await pool.end();

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
}

void main();
