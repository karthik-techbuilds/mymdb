import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";

// Turns the agent's message history into what the chat shows: the person's questions,
// the assistant's answers, and the titles the tools found along the way (as cards).

export type TitleRef = { id: string; title: string };
export type ChatItem = { role: "user" | "assistant"; text: string; titles?: TitleRef[] };

export function titlesFromToolResult(content: unknown): TitleRef[] {
  let data: unknown;
  try {
    data = typeof content === "string" ? JSON.parse(content) : content;
  } catch {
    return [];
  }
  // A list, one title, or {note, titles} when pick_title had to loosen filters.
  const titles = data && typeof data === "object" && "titles" in data ? (data as { titles: unknown }).titles : data;
  const items = Array.isArray(titles) ? titles : [titles];
  return items.flatMap((i) =>
    i && typeof i === "object" && "title_id" in i && "title" in i ? [{ id: String(i.title_id), title: String(i.title) }] : [],
  );
}

// Only titles the answer actually names become cards, in the order it names them, so a
// search's other hits don't clutter it.
export function titlesNamedIn(text: string, found: TitleRef[]): TitleRef[] {
  const lower = text.toLowerCase();
  const seen = new Set<string>();
  return found
    .map((t) => ({ t, at: lower.indexOf(t.title.toLowerCase()) }))
    .filter(({ t, at }) => at >= 0 && !seen.has(t.id) && !!seen.add(t.id))
    .sort((a, b) => a.at - b.at)
    .map(({ t }) => t);
}

export function toTranscript(messages: BaseMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  let found: TitleRef[] = [];
  for (const m of messages) {
    if (HumanMessage.isInstance(m)) {
      items.push({ role: "user", text: m.text });
      found = [];
    } else if (ToolMessage.isInstance(m)) {
      found.push(...titlesFromToolResult(m.content));
    } else if (AIMessage.isInstance(m) && !m.tool_calls?.length && m.text.trim()) {
      items.push({ role: "assistant", text: m.text.trim(), titles: titlesNamedIn(m.text, found) });
    }
  }
  return items;
}
