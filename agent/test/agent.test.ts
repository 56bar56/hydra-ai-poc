import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Ui from '../../barbot/src/api/types.ts';
import { Agent } from '../src/agent.ts';
import { createApp } from '../src/app.ts';
import type { ChatEvent, ChatTurn, ModelErrorCode, ModelList, Source } from '../src/events.ts';
import { createLoginCheck } from '../src/login.ts';
import { Models } from '../src/models.ts';
import type { Tools } from '../src/tools.ts';

// The type check fails here if the agent and the UI no longer agree on a format.
type Fits<Agent extends Expected, Expected> = Agent;
export type Contract = [
  Fits<ChatEvent, Ui.ChatEvent>,
  Fits<Ui.ChatTurn, ChatTurn>,
  Fits<ModelList, Ui.ModelList>,
  Fits<ModelErrorCode, Ui.ModelErrorCode>,
];

const TOKEN = 'test-token-0123456789';
const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const vacation: Source = {
  documentId: 'd1',
  documentName: 'rules.pdf',
  location: { kind: 'page', value: '2' },
  passage: 'Welcome. Every employee gets 18 vacation days.',
};
const parking: Source = { ...vacation, documentId: 'd2', passage: 'Parking is free.' };

type Reply = {
  text?: string[];
  tool?: { name: string; arguments: string };
  hang?: boolean;
  status?: number;
  isCutOff?: boolean;
};
interface ModelRequest {
  model: string;
  temperature: number;
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string }[];
}

const library = {
  files: [
    { name: 'rules.pdf', status: 'ready' },
    { name: 'new.pdf', status: 'processing' },
  ],
  total: 32,
};

let replies: Reply[];
let requests: ModelRequest[];
let modelStopped: boolean;
let search: (query: string) => Source[];
let called: string[];
/** The Authorization header that each connection to the MCP server used. */
let openedFor: string[];
let close: ReturnType<typeof vi.fn>;
let servers: Server[];
let url: string;
let modelServer: Server;

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [replies, requests, called, openedFor, servers, modelStopped] = [[], [], [], [], [], false];
  search = () => [vacation];
  close = vi.fn(async () => {});

  // A small model server with the OpenAI streaming format.
  modelServer = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const { text = [], tool, hang, status = 200, isCutOff } = replies.shift()!;
    response.on('close', () => (modelStopped ||= !response.writableFinished));
    response.writeHead(status, { 'content-type': 'text/event-stream' });
    const send = (data: unknown) => response.write(`data: ${JSON.stringify(data)}\n\n`);
    for (const content of text) send({ choices: [{ index: 0, delta: { content } }] });
    if (tool) {
      const parts = [
        { id: 'c1', function: { ...tool, arguments: '' } },
        { function: { arguments: tool.arguments } },
      ];
      for (const part of parts)
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, ...part }] } }] });
    }
    if (isCutOff) send({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] });
    if (hang) return;
    send({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } });
    response.end('data: [DONE]\n\n');
  });

  const tools: Tools = {
    list: [{ name: 'search_files', description: 'Search', parameters: { type: 'object' } }],
    call: async (name, input) => {
      called.push(`${name} ${JSON.stringify(input)}`);
      if (name === 'list_files') return { text: '', isError: false, library };
      if (name !== 'search_files') return { text: `There is no tool named ${name}.`, isError: true };
      const sources = search(String(input.query)).slice(0, Number(input.limit ?? 8));
      return { text: '', isError: false, sources };
    },
    close: close as Tools['close'],
  };
  const config = {
    host: '127.0.0.1',
    port: 0,
    mcpUrl: 'http://127.0.0.1:1/mcp',
    model: {
      label: 'Built-in',
      baseUrl: `${await listen(modelServer)}/v1`,
      name: 'test-model',
      options: { temperature: 0.2 },
      tools: true,
      contextTokens: 8192,
    },
    localModels: [],
    onlineModels: [],
    allowedTools: ['search_files'],
    tokenLimit: 5000,
    instructions: 'The rules.',
  };
  const models = new Models(config);
  const agent = new Agent(config, models, async (authorization) => {
    openedFor.push(authorization);
    return tools;
  });
  url = await listen(
    createServer(createApp(agent, models, createLoginCheck({ token: TOKEN }), config.tokenLimit)),
  );
});

afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  vi.restoreAllMocks();
});

const post = (messages: unknown, init: RequestInit = {}) =>
  fetch(`${url}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ messages }), ...init });

async function ask(...questionsAndAnswers: string[]) {
  const response = await post(
    questionsAndAnswers.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content })),
  );
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const events = (await response.text())
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const [event, data] = block.split('\n');
      return { type: event!.slice('event: '.length), ...JSON.parse(data!.slice('data: '.length)) };
    });
  const answer = events.map((event) => event.text ?? '').join('');
  return { events, answer, last: events.at(-1) };
}

it('answers from the files, with a citation and the token count', async () => {
  replies = [{ text: ['You get 18 ', 'vacation days [', '1].'] }];
  const { events, answer, last } = await ask('How many vacation days?');
  expect(answer).toBe('You get 18 vacation days [1].');
  expect(openedFor).toEqual([headers.authorization]); // the tools act for the person who asked
  expect(events.find(({ type }) => type === 'citation')).toEqual({
    type: 'citation',
    number: 1,
    ...vacation,
    quote: 'Every employee gets 18 vacation days.',
  });
  expect(last).toEqual({ type: 'done', found: true, inputTokens: 100, outputTokens: 10 });

  const { model, temperature, messages } = requests[0]!;
  expect([model, temperature]).toEqual(['test-model', 0.2]);
  expect(messages[0]).toEqual({ role: 'system', content: 'The rules.' });
  expect(messages[1]!.content).toContain(
    'Number of files the user has: 32\n- rules.pdf\n- new.pdf (processing)\n- and 30 older files\n\n',
  );
  expect(messages[1]!.content).toContain('Source [1] (a part of the file rules.pdf, page 2):\nWelcome.');
  expect(close).toHaveBeenCalledOnce();

  const usage = await fetch(`${url}/api/usage`, { headers });
  expect(await usage.json()).toEqual({ usedTokens: 110, limitTokens: 5000 });
});

/** Different passages, the best first. */
const passages = (count: number, text: string, name = 'p') =>
  Array.from({ length: count }, (_, i): Source => ({
    ...vacation,
    documentId: `${name}${i + 1}`,
    documentName: `${name}${i + 1}.pdf`,
    passage: text,
  }));
/** The names of the documents that the model got as sources in its first call. */
const given = () =>
  [...requests[0]!.messages.at(-1)!.content.matchAll(/\(a part of the file (\w+)\.pdf,/g)].map(
    ([, name]) => name,
  );

it('gives the model the 8 best passages when they are short', async () => {
  search = () => passages(12, 'Parking is free.');
  replies = [{ text: ['Parking is free [1].'] }];
  await ask('Parking?');
  expect(given()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
});

it('leaves out passages that would not fit in the context of the model', async () => {
  // The size of a full passage. Hebrew takes about 800 tokens, and a table with numbers up to twice that.
  search = () => passages(8, 'מילה '.repeat(360));
  replies = [{ text: ['כן [1].'] }];
  await ask('שאלה?');
  expect(given()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);

  search = () => passages(8, '12.5 '.repeat(360));
  replies = [{ text: ['Yes [1].'] }];
  requests = [];
  await ask('Numbers?');
  expect(given()).toEqual(['p1', 'p2', 'p3']);
});

it('lets the model search again, and numbers the new sources', async () => {
  search = (query) => (query === 'parking' ? [vacation, parking] : [vacation]);
  replies = [
    { tool: { name: 'search_files', arguments: '{"query":"parking"}' } },
    { text: ['Parking is free [2].'] },
  ];
  const { events, last } = await ask('Where do I leave my car?');
  expect(requests[1]!.messages.at(-1)).toMatchObject({
    role: 'tool',
    content: 'Source [2] (a part of the file rules.pdf, page 2):\nParking is free.',
  });
  expect(events.find(({ type }) => type === 'citation')).toMatchObject({ number: 1, documentId: 'd2' });
  expect(last).toMatchObject({ found: true, inputTokens: 200 });
});

it('ends when the model keeps calling tools, and survives wrong calls', async () => {
  replies = [
    { tool: { name: 'delete_file', arguments: '{"file_id":"d1"}' } },
    { tool: { name: 'search_files', arguments: '{broken' } },
    { tool: { name: 'search_files', arguments: '{"query":"x"}' } },
    { text: ['NOT_FOUND'] },
  ];
  const { answer, last } = await ask('?');
  expect([answer, last.found]).toEqual(['', false]);
  expect(requests[1]!.messages.at(-1)!.content).toBe('There is no tool named delete_file.');
  expect(requests[2]!.messages.at(-1)!.content).toBe('The input is not valid JSON.');
  expect(requests.map(({ tools }) => tools !== undefined)).toEqual([true, true, true, false]);
});

const searchAgain = { name: 'search_files', arguments: '{"query":"again"}' };

it('says "not found" when the model gives up after it searched again', async () => {
  replies = [{ text: ['Let me search', ' again.'], tool: searchAgain }, { text: ['NOT_', 'FOUND'] }];
  const { answer, last } = await ask('How many vacation days?');
  expect([answer, last.found]).toEqual(['Let me search again.', false]);
});

it('shows the answer when the model first said "not found" and searched again', async () => {
  replies = [{ text: ['NOT_FOUND'], tool: searchAgain }, { text: ['You get 18 days [1].'] }];
  const { events, answer, last } = await ask('How many vacation days?');
  expect([answer, last.found]).toEqual(['You get 18 days [1].', true]);
  expect(events.filter(({ type }) => type === 'citation')).toMatchObject([{ number: 1, documentId: 'd1' }]);
});

it('shows the text of all steps as paragraphs, and keeps counting the citations', async () => {
  search = (query) => (query === 'again' ? [parking] : [vacation]);
  replies = [
    { text: ['You get 18 days [1].'], tool: searchAgain },
    { text: ['Parking is free [2], and see [1].'] },
  ];
  const { events, answer, last } = await ask('Vacation and parking?');
  expect(answer).toBe('You get 18 days [1].\n\nParking is free [2], and see [1].');
  expect(events.flatMap(({ type, number }) => (type === 'citation' ? [number] : []))).toEqual([1, 2]);
  expect(last.found).toBe(true);
});

it('keeps a real answer that ends with the word for "not found"', async () => {
  replies = [{ text: ['You get 18 days [1]. NOT_', 'FOUND'] }];
  const { answer, last } = await ask('How many vacation days?');
  expect([answer.trim(), last.found]).toEqual(['You get 18 days [1].', true]);
});

it('gives the model its old code unchanged, without old source numbers', async () => {
  replies = [{ text: ['Yes [1].'] }];
  await ask('How?', 'Use `items[1]` [1].', 'And then?');
  expect(requests[0]!.messages[2]!.content).toBe('Use `items[1]`.');
});

it('does not ask the model when there are no files', async () => {
  search = () => [];
  const { events } = await ask('Anything?');
  expect(events).toEqual([{ type: 'done', found: false, inputTokens: 0, outputTokens: 0 }]);
  expect(requests).toEqual([]);
});

it('understands follow-up questions, without old source numbers', async () => {
  replies = [{ text: ['Yes [1].'] }];
  await ask('How many vacation days?', 'You get 18 [2].', 'And managers?');
  expect(called.slice(0, 2)).toEqual([
    'search_files {"query":"And managers?","limit":8}',
    'search_files {"query":"How many vacation days?\\nAnd managers?","limit":8}',
  ]);
  expect(requests[0]!.messages.slice(1, 3)).toEqual([
    { role: 'user', content: 'How many vacation days?' },
    { role: 'assistant', content: 'You get 18.' },
  ]);
});

it('finds a table with a later search, although the first one filled most of the context', async () => {
  search = (query) =>
    query === 'again' ? passages(3, '12.5 '.repeat(360), 'table') : passages(8, 'מילה '.repeat(360));
  replies = [{ tool: searchAgain }, { tool: searchAgain }, { text: ['12.5 [7].'] }];
  const { events } = await ask('שאלה?');
  expect(events.find(({ type }) => type === 'citation')).toMatchObject({ documentId: 'table1' });
  expect(requests[2]!.messages.at(-1)!.content).toContain('There is no room for more sources.');
});

it('gives fewer passages when the conversation already has long texts', async () => {
  search = () => passages(8, 'מילה '.repeat(360));
  replies = [{ text: ['כן [1].'] }];
  await ask('שאלה?', 'מילה '.repeat(380), 'ועוד?');
  expect(given()).toHaveLength(5); // and 6 after a short question
});

it('still gives the best passages when the question itself fills the context', async () => {
  search = () => passages(8, 'מילה '.repeat(360));
  replies = [{ text: ['כן [1].'] }];
  await ask('מילה '.repeat(3000));
  expect(given()).toEqual(['p1', 'p2']);
});

it('gives both searches of a follow-up question their part of the sources', async () => {
  search = (query) => passages(8, 'מילה '.repeat(360), query.includes('\n') ? 'both' : 'last');
  replies = [{ text: ['כן [1].'] }];
  await ask('ימי חופשה?', 'יש 18.', 'ולמנהלים?');
  expect(given()).toEqual(['last1', 'last2', 'last3', 'both1', 'both2', 'both3']);
});

it('keeps room for a passage that the model finds when it searches again', async () => {
  search = (query) => passages(8, 'מילה '.repeat(360), query === 'again' ? 'new' : 'p');
  replies = [{ tool: searchAgain }, { text: ['כן [7].'] }];
  const { events } = await ask('שאלה?');
  expect(events.find(({ type }) => type === 'citation')).toMatchObject({ documentId: 'new1' });
  expect(requests[1]!.messages.at(-1)!.content).not.toContain('new3.pdf');
});

it('says when the model is not available', async () => {
  replies = [{ status: 404 }];
  expect((await ask('Hi')).last).toEqual({ type: 'error', code: 'model_unavailable' });
  modelServer.closeAllConnections();
  await new Promise((resolve) => modelServer.close(resolve));
  expect((await ask('Hi')).last).toEqual({ type: 'error', code: 'model_unavailable' });
});

it('does not say "not found" when the model ran out of tokens', async () => {
  replies = [{ isCutOff: true }];
  expect((await ask('Hi')).last).toEqual({ type: 'error', code: 'internal' });
});

it('hides the details of other errors, and logs them', async () => {
  search = () => {
    throw new Error('secret detail');
  };
  expect((await ask('Hi')).events).toEqual([{ type: 'error', code: 'internal' }]);
  expect(console.error).toHaveBeenCalled();
});

it('stops the model when the user stops the answer', async () => {
  replies = [{ text: ['Long answer '], hang: true }];
  const stop = new AbortController();
  const response = await post([{ role: 'user', content: 'Hi' }], { signal: stop.signal });
  await response.body!.getReader().read();
  expect(modelStopped).toBe(false);
  stop.abort();
  await vi.waitFor(() => expect(modelStopped).toBe(true));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it('refuses calls without the token or with a wrong body', async () => {
  const user = { role: 'user', content: 'Hi' };
  expect((await post([user], { headers: { ...headers, authorization: 'Bearer wrong' } })).status).toBe(401);
  expect((await fetch(`${url}/api/usage`)).status).toBe(401);
  expect((await post([])).status).toBe(400);
  expect((await post([user, { role: 'assistant', content: 'Hi' }])).status).toBe(400);
  expect((await post([user], { body: '{broken' })).status).toBe(400);
  // Other websites can send this type without permission, so it must not work.
  expect((await post([user], { headers: { ...headers, 'content-type': 'text/plain' } })).status).toBe(400);
  expect((await fetch(`${url}/api/other`, { headers })).status).toBe(404);
});
