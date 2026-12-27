import { readFileSync } from 'node:fs';
import { z } from 'zod';

const configSchema = z.strictObject({
  port: z.int().min(0).max(65_535),
  mcpUrl: z.url(),
  model: z.strictObject({
    /** Any server with an OpenAI-compatible chat completions API. */
    baseUrl: z.url(),
    name: z.string().min(1),
    /** Extra fields for each model call, such as temperature. */
    options: z.record(z.string(), z.unknown()).default({}),
  }),
  /** The model can use only these MCP tools. */
  allowedTools: z.array(z.string()),
  /** Shown in the UI's token meter. It does not stop anything. */
  tokenLimit: z.int().positive().nullable(),
});

export type Config = z.output<typeof configSchema> & { instructions: string };

export function loadConfig(folder: URL): Config {
  const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');
  const result = configSchema.safeParse(JSON.parse(read('agent.config.json')));
  if (!result.success) throw new Error(`agent.config.json is not valid:\n${z.prettifyError(result.error)}`);
  return { ...result.data, instructions: read('instructions.md') };
}
