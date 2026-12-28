import { Agent } from './agent.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { Models } from './models.ts';
import { connectTools } from './tools.ts';

const token = process.env.LIBRARY_API_TOKEN?.trim() ?? '';
if (token.length < 16) {
  console.error(
    'Copy .env.example to .env and set LIBRARY_API_TOKEN to the same secret as in MCP-server/.env.',
  );
  process.exit(1);
}
const config = loadConfig(new URL('../', import.meta.url));
const models = new Models(config, process.env.MODEL_API_KEY);
const agent = new Agent(config, models, () => connectTools(config.mcpUrl, token, config.allowedTools));

createApp(agent, models, token, config.tokenLimit).listen(config.port, config.host, (error) => {
  if (error) throw error;
  console.log(`Ready on http://${config.host}:${config.port}, using the model ${config.model.name}`);
});
