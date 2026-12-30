import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Agent } from '../src/agent.ts';
import { createApp } from '../src/app.ts';
import type { Config, ModelConfig } from '../src/config.ts';
import type { Source } from '../src/events.ts';
import { createLoginCheck } from '../src/login.ts';
import { Models } from '../src/models.ts';
import type { Tools } from '../src/tools.ts';

const TOKEN = 'test-token-0123456789';
const KEY = 'sk-secret-key';
const vacation: Source = {
  documentId: 'd1',
  documentName: 'rules.pdf',
  location: { kind: 'page', value: '2' },
  passage: 'Every employee gets 18 vacation days.',
};

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

let servers: Server[];
let seen: Seen[];
let url: string;
let config: Config;
/** The events of each answer. */
let replies: unknown[][];

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [servers, seen, replies] = [[], [], []];

  // A server with the calls of Claude, OpenAI and Ollama that the agent uses.
  const provider = await listen(
    createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const path = request.url!.split('?')[0]!;
      seen.push({ path, headers: request.headers, body: body ? JSON.parse(body) : {} });
      const json = (status: number, data: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(data));
      };
      if (path === '/v1/models') return json(200, { object: 'list', data: [{ id: 'phi:latest' }] });
      if (path.startsWith('/v1/models/')) {
        const { authorization } = request.headers;
        if (authorization !== `Bearer ${KEY}`) return json(401, { error: { message: 'no' } });
        return path.endsWith('/gone') ? json(404, { error: {} }) : json(200, { id: 'x' });
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const event of replies.shift()!) {
        const { type } = event as { type?: string };
        response.write(`${type ? `event: ${type}\n` : ''}data: ${JSON.stringify(event)}\n\n`);
      }
      response.end();
    }),
  );

  const model = (label: string, name: string, more = {}): ModelConfig => ({
    label,
    baseUrl: `${provider}/v1`,
    name,
    options: {},
    tools: true,
    contextTokens: 8192,
    ...more,
  });
  config = {
    host: '127.0.0.1',
    port: 0,
    mcpUrl: 'http://127.0.0.1:1/mcp',
    model: model('Qwen', 'qwen'),
    localModels: [
      model('Phi', 'phi'),
      model('Missing', 'missing'),
      model('Wrong address', 'phi', { baseUrl: 'http://127.0.0.1:1/v1' }),
      model('Not an address', 'phi', { baseUrl: 'nonsense' }),
      model('Internet', 'phi', { baseUrl: 'https://example.com/v1' }),
    ],
    onlineModels: [
      {
        ...model('Claude', 'claude-x', { baseUrl: provider, options: { fallbacks: 'default' } }),
        api: 'claude',
      },
      { ...model('GPT', 'gpt-x', { tools: false }), api: 'openai' },
      { ...model('Gone', 'gone'), api: 'openai' },
    ],
    allowedTools: ['search_files'],
    tokenLimit: null,
    instructions: 'The rules.',
  };
  const tools: Tools = {
    list: [{ name: 'search_files', description: 'Search', parameters: { type: 'object' } }],
    call: async (name, input) => {
      if (name === 'list_files') return { text: '', isError: false, library: { files: [], total: 1 } };
      const more = { ...vacation, documentId: 'd2', passage: 'Parking is free.' };
      return { text: '', isError: false, sources: input.query === 'parking' ? [more] : [vacation] };
    },
    close: async () => {},
  };
  const models = new Models(config);
  const agent = new Agent(config, models, async () => tools);
  url = await listen(createServer(createApp(agent, models, createLoginCheck({ token: TOKEN }), null)));
});

afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  vi.restoreAllMocks();
});

const call = (path: string, method = 'GET', body?: unknown) =>
  fetch(`${url}/api/${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
async function choose(label: string, apiKey?: string) {
  const response = await call('models', 'PUT', { label, apiKey });
  const { error, current } = (await response.json()) as { error?: { code: string }; current: string };
  return error ? `${response.status} ${error.code}` : current;
}
const current = async () => ((await (await call('models')).json()) as { current: string }).current;
const ask = async () =>
  (await call('chat', 'POST', { messages: [{ role: 'user', content: 'Vacation?' }] })).text();

const claudeReply = (reason: string, blocks: Record<string, unknown>[], deltas: unknown[]) => [
  {
    type: 'message_start',
    message: {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'claude-x',
      content: [],
      stop_reason: null,
      usage: { input_tokens: 50, output_tokens: 1 },
    },
  },
  ...blocks.flatMap((content_block, index) => [
    { type: 'content_block_start', index, content_block },
    { type: 'content_block_delta', index, delta: deltas[index] },
    { type: 'content_block_stop', index },
  ]),
  { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 7 } },
  { type: 'message_stop' },
];
const openAiReply = (text: string) => [{ choices: [{ index: 0, delta: { content: text } }] }];

it('lists the models, starting with the built-in one', async () => {
  const response = await call('models');
  expect(await response.json()).toEqual({
    current: 'Qwen',
    local: ['Qwen', 'Phi', 'Missing', 'Wrong address', 'Not an address', 'Internet'],
    online: ['Claude', 'GPT', 'Gone'],
    canLimitDocuments: true,
  });
});

it('changes to a local model and back', async () => {
  expect(await choose('Phi')).toBe('Phi');
  replies = [openAiReply('18 days [1].')];
  await ask();
  expect(seen.at(-1)!.body.model).toBe('phi');
  expect(await choose('Qwen')).toBe('Qwen');
  replies = [openAiReply('18 days [1].')];
  await ask();
  expect(seen.at(-1)!.body.model).toBe('qwen');
});

it('keeps the model when the new one does not work', async () => {
  await choose('Phi');
  expect(await choose('Wrong address')).toBe('422 unreachable');
  expect(await choose('Not an address')).toBe('422 unreachable');
  expect(await choose('Internet')).toBe('422 unreachable');
  expect(await choose('Missing')).toBe('422 model_not_found');
  expect(await choose('Unknown')).toBe('422 model_not_found');
  expect(await choose('Gone', KEY)).toBe('422 model_not_found');
  for (const label of ['Claude', 'GPT']) {
    for (const key of [undefined, '', 'wrong', 'מפתח'])
      expect(await choose(label, key)).toBe('422 invalid_key');
  }
  expect(await current()).toBe('Phi');
});

it('answers with Claude, which can search again', async () => {
  expect(await choose('Claude', ` ${KEY} `)).toBe('Claude');
  const thinking = { type: 'thinking', thinking: '', signature: '' };
  const tool = { type: 'tool_use', id: 't1', name: 'search_files', input: {} };
  replies = [
    claudeReply(
      'tool_use',
      [thinking, tool],
      [
        { type: 'signature_delta', signature: 'signed' },
        { type: 'input_json_delta', partial_json: '{"query":"parking"}' },
      ],
    ),
    claudeReply(
      'end_turn',
      [{ type: 'text', text: '' }],
      [{ type: 'text_delta', text: 'Parking is free [2].' }],
    ),
  ];
  const answer = await ask();
  expect(answer).toContain('"quote":"Parking is free."');
  expect(answer).toContain('"found":true,"inputTokens":100,"outputTokens":14');

  const [first, second] = seen.slice(-2);
  expect(first!.path).toBe('/v1/messages');
  expect(first!.headers.authorization).toBe(`Bearer ${KEY}`);
  expect(first!.body).toMatchObject({
    model: 'claude-x',
    system: 'The rules.',
    fallbacks: 'default',
    stream: true,
  });
  expect(second!.body.messages).toMatchObject([
    { role: 'user' },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', signature: 'signed' },
        { type: 'tool_use', id: 't1', input: { query: 'parking' } },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: false }] },
  ]);
});

it('makes Claude answer in the last step, and reports a refusal', async () => {
  await choose('Claude', KEY);
  const search = claudeReply(
    'tool_use',
    [{ type: 'tool_use', id: 't', name: 'search_files', input: {} }],
    [{ type: 'input_json_delta', partial_json: '{"query":"x"}' }],
  );
  replies = [search, search, search, claudeReply('refusal', [], [])];
  expect(await ask()).toContain('event: error\ndata: {"code":"internal"}');
  expect(seen.slice(-4).map(({ body }) => body.tool_choice)).toEqual([
    undefined,
    undefined,
    undefined,
    { type: 'none' },
  ]);
});

it('does not offer tools to a model that cannot use them', async () => {
  await choose('GPT', KEY);
  replies = [openAiReply('18 days [1].')];
  expect(await ask()).toContain('"found":true');
  expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
  expect(seen.at(-1)!.body).not.toHaveProperty('tools');
});

it('sends the extra fields of a tool call back, which Gemini needs', async () => {
  const extra_content = { google: { thought_signature: 'signed' } };
  const tool = { index: 0, id: 'c1', extra_content, function: { name: 'search_files', arguments: '{}' } };
  replies = [[{ choices: [{ index: 0, delta: { tool_calls: [tool] } }] }], openAiReply('18 [1].')];
  await ask();
  expect(seen.at(-1)!.body.messages).toMatchObject([
    {},
    {},
    { tool_calls: [{ id: 'c1', extra_content }] },
    {},
  ]);
});

it('never shows or logs the key, and forgets it after a change', async () => {
  await choose('Claude', KEY);
  await choose('Gone', KEY);
  expect(await (await call('models')).text()).not.toContain(KEY);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY);
  await choose('Qwen');
  expect(await choose('Claude')).toBe('422 invalid_key');
});
