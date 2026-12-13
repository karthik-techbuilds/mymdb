import "server-only";
import moodPrompt from "../prompts/mood_tagger.json";
import raw from "../prompts/plan_agent.json";

// The agent's instructions and tool definitions, from the JSON shared with ai/agent_tools.py.

export type ToolSpec = {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, Record<string, unknown>>; required?: string[] };
  writes?: boolean;
};

const MOODS = Object.keys(moodPrompt.moods);

function withMoods(spec: ToolSpec): ToolSpec {
  const properties = Object.fromEntries(
    Object.entries(spec.parameters.properties).map(([k, v]) => [k, v.enum === "$MOODS" ? { ...v, enum: MOODS } : v]),
  );
  return { ...spec, parameters: { ...spec.parameters, properties } };
}

export const PROMPT_VERSION: number = raw.version;
export const SYSTEM: string = raw.system;
export const TOOL_SPECS: ToolSpec[] = (raw.tools as unknown as ToolSpec[]).map(withMoods);
export const WRITES = new Set(TOOL_SPECS.filter((t) => t.writes).map((t) => t.name));
