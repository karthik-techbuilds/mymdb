import { NextResponse, type NextRequest } from "next/server";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Command, GraphRecursionError } from "@langchain/langgraph";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { emailToUsername } from "@/lib/auth";
import { estimateCost } from "@/lib/ai/llm";
import { checkpointer } from "@/lib/ai/agent/checkpointer";
import { buildGraph, MAX_STEPS, type PendingWrite } from "@/lib/ai/agent/graph";
import { agentModel } from "@/lib/ai/agent/model";
import { PROMPT_VERSION } from "@/lib/ai/agent/spec";
import { makeTools } from "@/lib/ai/agent/tools";
import { titlesFromToolResult, titlesNamedIn, toTranscript, type TitleRef } from "@/lib/ai/agent/transcript";

// "Plan tonight" chat. One request per question (or per approval answer); the reply
// streams back as newline-delimited JSON events:
//
//   {type: "thread", id}                      the conversation this belongs to
//   {type: "step", tool, args}                the agent is calling a tool (shown as progress)
//   {type: "text", id, delta}                 answer text as it's written (id = model message)
//   {type: "approval", pending: [...]}        it wants to change the list: ask the person
//   {type: "done", answer, titles, tokens, costUsd}
//   {type: "error", message}
//
// Settings: LLM_AGENT (model), AGENT_DAILY_LIMIT (questions per person per day, default 30),
// AGENT_USERS (comma-separated usernames allowed to use it; unset = everyone signed in).

export const maxDuration = 60;

const DAILY_LIMIT = Number(process.env.AGENT_DAILY_LIMIT || 30);
const RESUME_HOURS = 3; // opening /plan continues a conversation only this recent
const FALLBACK = "Sorry, I couldn't settle on something. Try telling me a bit more about what you want.";

type Body = { threadId?: string; message?: string; decisions?: Record<string, boolean> };

async function signedIn() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims) return { error: NextResponse.json({ error: "Sign in first" }, { status: 401 }) };
  const allowed = (process.env.AGENT_USERS ?? "").split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
  const username = emailToUsername(claims.email as string | undefined);
  if (allowed.length && !(username && allowed.includes(username))) {
    return { error: NextResponse.json({ error: "Plan tonight isn't open to everyone yet" }, { status: 403 }) };
  }
  return { supabase, userId: claims.sub as string };
}

async function ownsThread(supabase: SupabaseClient, threadId: string) {
  // RLS on agent_threads only returns the person's own threads.
  const { data } = await supabase.from("agent_threads").select("id").eq("id", threadId).maybeSingle();
  return !!data;
}

function setup(supabase: SupabaseClient, userId: string) {
  const saver = checkpointer();
  const chat = agentModel();
  if (!saver || !chat) return null;
  return { chat, graph: buildGraph(chat.model, makeTools(supabase, userId), saver) };
}

// The latest conversation (or a given one), to restore the chat when the page opens.
export async function GET(request: NextRequest) {
  const auth = await signedIn();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth;

  let threadId = request.nextUrl.searchParams.get("threadId");
  if (!threadId) {
    // Only reopen tonight's conversation; after a few hours, start fresh with the starters.
    const since = new Date(Date.now() - RESUME_HOURS * 3600_000).toISOString();
    const { data } = await supabase
      .from("agent_threads")
      .select("id")
      .gte("updated_at", since)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    threadId = data?.id ?? null;
  }
  if (!threadId || !(await ownsThread(supabase, threadId))) return NextResponse.json({ threadId: null, items: [], pending: [] });

  const ready = setup(supabase, userId);
  if (!ready) return NextResponse.json({ error: "Not set up yet" }, { status: 503 });
  const state = await ready.graph.getState({ configurable: { thread_id: threadId } });
  const messages = (state.values.messages ?? []) as BaseMessage[];
  const pending = state.tasks.flatMap((t) => t.interrupts.map((i) => i.value as PendingWrite[])).flat();
  return NextResponse.json({ threadId, items: toTranscript(messages), pending: await describe(supabase, pending) });
}

// Start a new conversation.
export async function DELETE(request: NextRequest) {
  const auth = await signedIn();
  if ("error" in auth) return auth.error;
  const threadId = request.nextUrl.searchParams.get("threadId");
  // Deleting the thread also deletes its checkpoints (trigger in migration 0012).
  if (threadId) await auth.supabase.from("agent_threads").delete().eq("id", threadId);
  return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest) {
  const auth = await signedIn();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth;

  const body = (await request.json().catch(() => ({}))) as Body;
  const question = typeof body.message === "string" ? body.message.trim().slice(0, 500) : "";
  const decisions = body.decisions && typeof body.decisions === "object" ? body.decisions : null;
  if (!question && !decisions) return NextResponse.json({ error: "Say something first" }, { status: 400 });

  const ready = setup(supabase, userId);
  if (!ready) return NextResponse.json({ error: "Not set up yet" }, { status: 503 });
  const { graph, chat } = ready;

  // Daily limit on questions (answers to "add it?" don't count).
  if (question) {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count } = await supabase
      .from("agent_runs")
      .select("id", { count: "exact", head: true })
      .not("question", "is", null)
      .gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT) {
      return NextResponse.json({ error: `That's ${DAILY_LIMIT} questions today. Try again tomorrow.` }, { status: 429 });
    }
  }

  // The thread: an existing one the person owns, or a new one.
  let threadId = typeof body.threadId === "string" ? body.threadId : null;
  if (threadId && !(await ownsThread(supabase, threadId))) return NextResponse.json({ error: "Not your conversation" }, { status: 404 });
  if (!threadId) {
    if (!question) return NextResponse.json({ error: "Nothing to answer" }, { status: 400 });
    const { data, error } = await supabase.from("agent_threads").insert({ title: question.slice(0, 120) }).select("id").single();
    if (error || !data) return NextResponse.json({ error: "Couldn't start a conversation" }, { status: 500 });
    threadId = data.id as string;
  }
  const config = { configurable: { thread_id: threadId }, recursionLimit: 3 * MAX_STEPS };

  const before = await graph.getState(config);
  const waiting = before.tasks.some((t) => t.interrupts.length > 0);
  if (decisions && !waiting) return NextResponse.json({ error: "Nothing is waiting for an answer" }, { status: 409 });
  if (question && waiting) return NextResponse.json({ error: "Answer the pending question first" }, { status: 409 });
  const seen = ((before.values.messages ?? []) as BaseMessage[]).length;
  type Input = Parameters<typeof graph.stream>[0];
  const input: Input = decisions ? (new Command({ resume: decisions }) as Input) : { messages: [new HumanMessage(question)] };

  const encoder = new TextEncoder();
  const started = Date.now();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      send({ type: "thread", id: threadId });
      let error: string | null = null;
      let fallback = false;
      try {
        const events = await graph.stream(input, { ...config, streamMode: ["updates", "messages"] });
        for await (const [mode, chunk] of events as AsyncIterable<[string, unknown]>) {
          if (mode === "messages") {
            const [msg, meta] = chunk as [BaseMessage, { langgraph_node?: string }];
            const delta = meta?.langgraph_node === "agent" ? msg.text : "";
            if (delta) send({ type: "text", id: msg.id, delta });
          } else if (mode === "updates") {
            const update = chunk as { agent?: { messages?: BaseMessage[] } };
            for (const m of update.agent?.messages ?? []) {
              if (AIMessage.isInstance(m)) for (const c of m.tool_calls ?? []) send({ type: "step", tool: c.name, args: c.args });
            }
          }
        }
      } catch (e) {
        if (e instanceof GraphRecursionError) fallback = true;
        else {
          console.error("plan agent", e);
          error = e instanceof Error ? e.message : String(e);
        }
      }

      // Read the outcome from the saved state, not the stream: it's the source of truth.
      try {
        const after = await graph.getState(config);
        const turn = ((after.values.messages ?? []) as BaseMessage[]).slice(seen);
        const pending = after.tasks.flatMap((t) => t.interrupts.map((i) => i.value as PendingWrite[])).flat();

        let inputTokens = 0;
        let outputTokens = 0;
        let steps = 0;
        const found: TitleRef[] = [];
        const calls: { tool: string; args: unknown; approved?: boolean }[] = [];
        for (const m of turn) {
          if (AIMessage.isInstance(m)) {
            steps += 1;
            inputTokens += m.usage_metadata?.input_tokens ?? 0;
            outputTokens += m.usage_metadata?.output_tokens ?? 0;
            for (const c of m.tool_calls ?? []) calls.push({ tool: c.name, args: c.args });
          } else if (ToolMessage.isInstance(m)) {
            found.push(...titlesFromToolResult(m.content));
            if (decisions && m.tool_call_id in decisions) {
              const call = calls.find((c) => c.tool === m.name) ?? { tool: m.name ?? "", args: {} };
              call.approved = decisions[m.tool_call_id];
              if (!calls.includes(call)) calls.push(call);
            }
          }
        }
        const last = turn.at(-1);
        const answer =
          fallback ? FALLBACK : last && AIMessage.isInstance(last) && !last.tool_calls?.length ? last.text.trim() : "";
        const costUsd = estimateCost(chat.key, inputTokens, outputTokens);

        if (pending.length) send({ type: "approval", pending: await describe(supabase, pending) });
        else if (!error) send({ type: "done", answer, titles: titlesNamedIn(answer, found), tokens: inputTokens + outputTokens, costUsd });
        if (error) send({ type: "error", message: "Something went wrong. Try again in a moment." });

        await supabase.from("agent_threads").update({ updated_at: new Date().toISOString() }).eq("id", threadId);
        const { error: logError } = await supabase.from("agent_runs").insert({
          thread_id: threadId,
          model: chat.key,
          prompt_version: PROMPT_VERSION,
          question: question || null,
          answer: answer || null,
          tool_calls: calls,
          steps,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cost_usd: costUsd,
          latency_ms: Date.now() - started,
          error: error ?? (fallback ? "step limit" : null),
        });
        if (logError) console.error("agent_runs", logError);
      } catch (e) {
        console.error("plan agent wrap-up", e);
        send({ type: "error", message: "Something went wrong. Try again in a moment." });
      }
      controller.close();
    },
  });

  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

// Pending writes with the title name, so the approval card can say what it's about.
async function describe(supabase: SupabaseClient, pending: PendingWrite[]) {
  const ids = pending.map((p) => String(p.args.title_id ?? "")).filter(Boolean);
  const { data } = ids.length ? await supabase.from("films").select("id, title").in("id", ids) : { data: [] };
  const names = new Map((data ?? []).map((f) => [f.id as string, f.title as string]));
  return pending.map((p) => ({ ...p, title: names.get(String(p.args.title_id ?? "")) ?? null }));
}
