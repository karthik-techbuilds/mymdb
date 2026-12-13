import "server-only";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { Annotation, END, interrupt, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import { SYSTEM, TOOL_SPECS, WRITES } from "./spec";
import type { RunTool } from "./tools";

// The "plan tonight" agent as a LangGraph graph. Same shape as ai/agent_langgraph.py:
//
//   START -> agent --(asks for a write?)--> approve --> tools --> agent ... -> END
//                  \--(asks for reads)-----------------> tools
//                  \--(answers in text)--> END
//
// approve calls interrupt(): the run stops, the state is checkpointed, and the API returns
// the pending action to the browser. When the person taps Allow or No, a new request
// resumes the thread with Command({resume: {callId: true/false}}).
//
// Why approve and tools are separate nodes: on resume, LangGraph re-runs the interrupted
// node from the top. If one node both ran tools and asked for approval, anything it did
// before interrupt() (an earlier write) would run twice.

export const MAX_STEPS = 8; // model calls per question; recursion limit below is ~3 nodes per step
// Tool calls per question. Models (Gemini especially) keep searching after they have a good
// answer; past this, tools refuse and tell the model to answer, which caps cost and waiting.
export const MAX_TOOL_CALLS = 5;

export const State = Annotation.Root({
  ...MessagesAnnotation.spec,
  // tool_call_id -> did the person allow it. Set by approve, cleared by tools.
  approvals: Annotation<Record<string, boolean>>({ reducer: (_old, next) => next, default: () => ({}) }),
});

export type PendingWrite = { id: string; tool: string; args: Record<string, unknown> };

const DECLINED = { error: "The person declined. Don't retry; ask what they'd like instead." };
const OVER_BUDGET = { error: "Tool budget for this question is used up. Answer now with what you already found." };

export function buildGraph(model: BaseChatModel, runTool: RunTool, checkpointer: BaseCheckpointSaver) {
  // Same definitions for every provider, in the OpenAI function format LangChain converts.
  if (!model.bindTools) throw new Error("This chat model doesn't support tool calling");
  const llm = model.bindTools(
    TOOL_SPECS.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
  );

  const lastCalls = (state: typeof State.State) => {
    const last = state.messages.at(-1);
    return last && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
  };

  async function agent(state: typeof State.State) {
    const reply = await llm.invoke([new SystemMessage(SYSTEM), ...state.messages]);
    return { messages: [reply] };
  }

  function route(state: typeof State.State) {
    const calls = lastCalls(state);
    if (!calls.length) return END;
    return calls.some((c) => WRITES.has(c.name)) ? "approve" : "tools";
  }

  function approve(state: typeof State.State) {
    const writes: PendingWrite[] = lastCalls(state)
      .filter((c) => WRITES.has(c.name))
      .map((c) => ({ id: c.id ?? "", tool: c.name, args: c.args }));
    const decisions = interrupt<PendingWrite[], Record<string, boolean>>(writes);
    return { approvals: Object.fromEntries(writes.map((w) => [w.id, decisions?.[w.id] === true])) };
  }

  async function tools(state: typeof State.State) {
    // Read-tool results since the person's latest message: this question's budget so far.
    const lastHuman = state.messages.findLastIndex((m) => HumanMessage.isInstance(m));
    let used = state.messages
      .slice(lastHuman + 1)
      .filter((m) => ToolMessage.isInstance(m) && !WRITES.has(m.name ?? "")).length;
    const out = await Promise.all(
      lastCalls(state).map(async (c) => {
        const declined = WRITES.has(c.name) && !state.approvals[c.id ?? ""];
        // Writes the person approved always run; reads beyond the budget don't.
        const over = !WRITES.has(c.name) && used++ >= MAX_TOOL_CALLS;
        const result = declined ? DECLINED : over ? OVER_BUDGET : await runTool(c.name, c.args);
        return new ToolMessage({ content: JSON.stringify(result), tool_call_id: c.id ?? "", name: c.name });
      }),
    );
    return { messages: out, approvals: {} };
  }

  return new StateGraph(State)
    .addNode("agent", agent)
    .addNode("approve", approve)
    .addNode("tools", tools)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", route, ["approve", "tools", END])
    .addEdge("approve", "tools")
    .addEdge("tools", "agent")
    .compile({ checkpointer });
}
