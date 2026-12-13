import "server-only";
import { AIMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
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

export const State = Annotation.Root({
  ...MessagesAnnotation.spec,
  // tool_call_id -> did the person allow it. Set by approve, cleared by tools.
  approvals: Annotation<Record<string, boolean>>({ reducer: (_old, next) => next, default: () => ({}) }),
});

export type PendingWrite = { id: string; tool: string; args: Record<string, unknown> };

const DECLINED = { error: "The person declined. Don't retry; ask what they'd like instead." };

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
    const out = await Promise.all(
      lastCalls(state).map(async (c) => {
        const result = WRITES.has(c.name) && !state.approvals[c.id ?? ""] ? DECLINED : await runTool(c.name, c.args);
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
