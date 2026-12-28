import { expect, it } from 'vitest';
import { loadConfig, parseConfig } from '../src/config.ts';

const folder = new URL('../', import.meta.url);

it('listens on this computer only, unless the environment changes it', () => {
  expect(loadConfig(folder, {})).toMatchObject({ host: '127.0.0.1', mcpUrl: 'http://127.0.0.1:3717/mcp' });
  const env = {
    AGENT_MODEL_LABEL: 'qwen3:8b',
    AGENT_HOST: '0.0.0.0',
    AGENT_MCP_URL: 'http://a/mcp',
    AGENT_MODEL_URL: 'http://b/v1',
  };
  expect(loadConfig(folder, env)).toMatchObject({
    host: '0.0.0.0',
    mcpUrl: 'http://a/mcp',
    model: { baseUrl: 'http://b/v1', name: 'knowledge-ai', label: 'qwen3:8b' },
  });
});

const model = { label: 'A', baseUrl: 'http://127.0.0.1:1/v1', name: 'a' };
const basic = { port: 1, mcpUrl: 'http://127.0.0.1:2/mcp', model, allowedTools: [], tokenLimit: null };

it('points local models to the computer when it runs in a container', () => {
  const urls = [
    'http://localhost:1234/v1',
    'http://127.0.0.1:8000',
    'http://ollama:1/v1',
    'http://localhost.x/v1',
  ];
  const localModels = urls.map((baseUrl) => ({ label: baseUrl, baseUrl, name: 'm' }));
  const config = parseConfig({ ...basic, localModels }, { AGENT_LOCALHOST: 'host.docker.internal' });
  expect(config.localModels.map(({ baseUrl }) => baseUrl)).toEqual([
    'http://host.docker.internal:1234/v1',
    'http://host.docker.internal:8000',
    'http://ollama:1/v1',
    'http://localhost.x/v1',
  ]);
});

it('needs the built-in model, different labels, and https for online models', () => {
  const online = { ...model, label: 'B', api: 'openai' };
  expect(() => parseConfig({ ...basic, model: undefined }, {})).toThrow();
  expect(() => parseConfig({ ...basic, localModels: [model] }, {})).toThrow('different label');
  expect(() => parseConfig({ ...basic, onlineModels: [online] }, {})).toThrow();
  // A wrong local address must not stop the agent.
  expect(() =>
    parseConfig({ ...basic, localModels: [{ ...model, label: 'B', baseUrl: 'x' }] }, {}),
  ).not.toThrow();
});
