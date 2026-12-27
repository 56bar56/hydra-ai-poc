import { Agent } from './agent.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectTools } from './tools.ts';

const token = process.env.LIBRARY_API_TOKEN?.trim() ?? '';
if (token.length < 16) {
  console.error(
    'Copy .env.example to .env and set LIBRARY_API_TOKEN to the same secret as in MCP-server/.env.',
  );
  process.exit(1);
}
const config = loadConfig(new URL('../', import.meta.url));
const agent = new Agent(
  config,
  () => connectTools(config.mcpUrl, token, config.allowedTools),
  process.env.MODEL_API_KEY,
);

createApp(agent, token, config.tokenLimit).listen(config.port, '127.0.0.1', (error) => {
  if (error) throw error;
  console.log(`Ready on http://127.0.0.1:${config.port}, using the model ${config.model.name}`);
});
