import { Agent } from './agent.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createLoginCheck, readAccess } from './login.ts';
import { Models } from './models.ts';
import { connectTools } from './tools.ts';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];

const config = loadConfig(new URL('../', import.meta.url));
const access = readAccess(process.env);
if ('problem' in access) {
  console.error(`${access.problem} Use the same settings as for the MCP server.`);
  process.exit(1);
}
if ('token' in access && !LOCAL_HOSTS.includes(config.host)) {
  console.error(
    `The agent listens on ${config.host}, so other computers may reach it. That needs a login: set LOGIN_ISSUER, LOGIN_CLIENT_ID and LOGIN_KEYS_URL instead of LIBRARY_API_TOKEN.`,
  );
  process.exit(1);
}
const models = new Models(config, process.env.MODEL_API_KEY);
const agent = new Agent(config, models, (authorization) =>
  connectTools(config.mcpUrl, authorization, config.allowedTools),
);

createApp(agent, models, createLoginCheck(access), config.tokenLimit).listen(
  config.port,
  config.host,
  (error) => {
    if (error) throw error;
    console.log(`Ready on http://${config.host}:${config.port}, using the model ${config.model.name}`);
  },
);
