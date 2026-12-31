import { readFileSync } from 'node:fs';
import { z } from 'zod';

const modelSchema = z.strictObject({
  /** The name in the UI. */
  label: z.string().min(1),
  /** Not checked here. A wrong address only makes this model fail, not the whole agent. */
  baseUrl: z.string().min(1),
  /** The name on the server. */
  name: z.string().min(1),
  /** Extra fields for each model call, such as temperature. */
  options: z.record(z.string(), z.unknown()).default({}),
  /** Set it to false for models that can't use tools. They answer from the first search only. */
  tools: z.boolean().default(true),
  /** How much the model can read and write for one question. The agent sends fewer sources to fit in it. */
  contextTokens: z.int().min(8192).default(8192),
});

const configSchema = z
  .strictObject({
    /** Change it only in a container. Other computers could reach the agent. */
    host: z.string().min(1).default('127.0.0.1'),
    port: z.int().min(0).max(65_535),
    mcpUrl: z.url(),
    /** The built-in model. It is used after each start, and it is always in the list. */
    model: modelSchema.extend({ baseUrl: z.url() }),
    /** More models on this computer or its network, with an OpenAI-compatible API. */
    localModels: z.array(modelSchema).default([]),
    /** Models that need an API key. The user's questions and file text are sent to their provider. */
    onlineModels: z
      .array(
        modelSchema.extend({ baseUrl: z.url({ protocol: /^https$/ }), api: z.enum(['claude', 'openai']) }),
      )
      .default([]),
    /** The model can use only these MCP tools. */
    allowedTools: z.array(z.string()),
    /** Shown in the UI's token meter. It does not stop anything. */
    tokenLimit: z.int().positive().nullable(),
  })
  .refine(
    ({ model, localModels, onlineModels }) => {
      const labels = [model, ...localModels, ...onlineModels].map(({ label }) => label);
      return new Set(labels).size === labels.length;
    },
    { message: 'Each model needs a different label.' },
  );

export type ModelConfig = z.output<typeof modelSchema>;
export type Config = z.output<typeof configSchema> & { instructions: string };

/** Docker changes the addresses with environment variables, so it can share the config file. */
export function loadConfig(folder: URL, env: NodeJS.ProcessEnv = process.env): Config {
  const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');
  return {
    ...parseConfig(JSON.parse(read('agent.config.json')), env),
    instructions: read('instructions.md'),
  };
}

export function parseConfig(input: unknown, env: NodeJS.ProcessEnv): Omit<Config, 'instructions'> {
  const result = configSchema.safeParse(input);
  if (!result.success) throw new Error(`agent.config.json is not valid:\n${z.prettifyError(result.error)}`);
  const { data } = result;
  if (env.AGENT_HOST) data.host = env.AGENT_HOST;
  if (env.AGENT_MCP_URL) data.mcpUrl = env.AGENT_MCP_URL;
  if (env.AGENT_MODEL_URL) data.model.baseUrl = env.AGENT_MODEL_URL;
  if (env.AGENT_MODEL_LABEL) data.model.label = env.AGENT_MODEL_LABEL;
  // In a container, localhost is the container itself and not the computer.
  if (env.AGENT_LOCALHOST) {
    const address = `$1${env.AGENT_LOCALHOST}`;
    for (const model of data.localModels) {
      model.baseUrl = model.baseUrl.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/, address);
    }
  }
  return data;
}
