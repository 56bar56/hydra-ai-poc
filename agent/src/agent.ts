import OpenAI from 'openai';
import { AnswerWriter, NOT_FOUND } from './answer-writer.ts';
import type { Config } from './config.ts';
import type { ChatEvent, ChatTurn, Source } from './events.ts';
import type { FileList, ToolResult, Tools } from './tools.ts';

/** Model calls for one question. The last one gets no tools, so it has to answer. */
const MAX_STEPS = 4;
const SEARCH_LIMIT = 4;
// The question, the sources and the answer must fit in the model's context.
const MAX_SOURCES = 8;
const MAX_HISTORY_CHARS = 2000;
const MAX_TOOL_CHARS = 4000;
const MAX_FILE_NAMES = 30;

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type ToolCall = OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall;

export class Agent {
  readonly #config: Config;
  readonly #openTools: () => Promise<Tools>;
  readonly #model: OpenAI;
  /** Since the service started. */
  usedTokens = 0;

  constructor(config: Config, openTools: () => Promise<Tools>, apiKey = 'not-needed') {
    this.#config = config;
    this.#openTools = openTools;
    this.#model = new OpenAI({ baseURL: config.model.baseUrl, apiKey, maxRetries: 0 });
  }

  /** Answers the last question. Errors are thrown, see toErrorCode. */
  async *answer(turns: ChatTurn[], signal: AbortSignal): AsyncGenerator<ChatEvent> {
    const tools = await this.#openTools();
    try {
      yield* this.#answer(turns, tools, signal);
    } finally {
      await tools.close();
    }
  }

  async *#answer(turns: ChatTurn[], tools: Tools, signal: AbortSignal): AsyncGenerator<ChatEvent> {
    const question = turns.at(-1)!.content;
    const sources: Source[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };

    // Always search first. Small models often skip it and answer from memory.
    for (const query of firstQueries(turns)) {
      const result = await tools.call('search_files', { query, limit: SEARCH_LIMIT }, signal);
      if (result.isError) throw new Error(`The first search failed. ${result.text}`);
      addSources(sources, result.sources ?? []);
    }
    if (sources.length === 0) {
      yield { type: 'done', found: false, ...usage };
      return;
    }

    const { library } = await tools.call('list_files', { page_size: MAX_FILE_NAMES }, signal);
    const files = library ? `${describeLibrary(library)}\n\n` : '';

    const messages: Message[] = [
      { role: 'system', content: this.#config.instructions },
      ...recentTurns(turns.slice(0, -1)),
      { role: 'user', content: `${files}${describe(sources, sources)}\n\nQuestion: ${question}` },
    ];
    const writer = new AnswerWriter(sources);

    for (let step = 1; step <= MAX_STEPS; step++) {
      const calls: ToolCall[] = [];
      const stream = await this.#model.chat.completions.create(
        {
          ...this.#config.model.options,
          model: this.#config.model.name,
          messages,
          stream: true,
          stream_options: { include_usage: true },
          ...(step < MAX_STEPS && {
            tools: tools.list.map((tool) => ({ type: 'function' as const, function: tool })),
          }),
        },
        { signal },
      );
      let text = '';
      let isCutOff = false;
      for await (const { choices, usage: used } of stream) {
        if (used) {
          usage.inputTokens += used.prompt_tokens;
          usage.outputTokens += used.completion_tokens;
          this.usedTokens += used.prompt_tokens + used.completion_tokens;
        }
        if (choices[0]?.finish_reason === 'length') isCutOff = true;
        const delta = choices[0]?.delta;
        if (delta?.content) {
          text += delta.content;
          yield* writer.push(delta.content);
        }
        for (const part of delta?.tool_calls ?? []) {
          const call = (calls[part.index] ??= {
            id: part.id ?? `call_${step}_${part.index}`,
            type: 'function',
            function: { name: '', arguments: '' },
          });
          call.function.name += part.function?.name ?? '';
          call.function.arguments += part.function?.arguments ?? '';
        }
      }
      signal.throwIfAborted(); // the stream ends without an error when it is stopped
      // Without this, a model that only had time to think would look like "not found".
      if (isCutOff) throw new Error('The model reached max_tokens before it finished the answer.');
      if (calls.length === 0) break;

      messages.push({ role: 'assistant', content: text, tool_calls: calls });
      for (const call of calls) {
        const result = await runTool(tools, call, signal);
        messages.push({ role: 'tool', tool_call_id: call.id, content: readable(result, sources) });
      }
    }
    yield* writer.finish();
    yield { type: 'done', found: writer.found, ...usage };
  }
}

export function toErrorCode(error: unknown): 'model_unavailable' | 'internal' {
  return error instanceof OpenAI.APIError ? 'model_unavailable' : 'internal';
}

/** A follow-up such as "and for managers?" only makes sense together with the question before it. */
function firstQueries(turns: ChatTurn[]): string[] {
  const questions = turns.filter(({ role }) => role === 'user').map(({ content }) => content.slice(0, 900));
  const question = questions.at(-1)!;
  const previous = questions.at(-2);
  return previous ? [question, `${previous}\n${question}`] : [question];
}

/** The newest turns that fit. Old source numbers are removed, because they mean other sources now. */
function recentTurns(turns: ChatTurn[]): ChatTurn[] {
  const recent: ChatTurn[] = [];
  let size = 0;
  for (let i = turns.length - 2; i >= 0; i -= 2) {
    const pair = turns.slice(i, i + 2).map(({ role, content }) => ({
      role,
      content: content.replace(/\s*\[\d+\]/g, ''),
    }));
    size += pair[0]!.content.length + pair[1]!.content.length;
    if (size > MAX_HISTORY_CHARS) break;
    recent.unshift(...pair);
  }
  return recent;
}

async function runTool(tools: Tools, call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
  let input: unknown;
  try {
    input = JSON.parse(call.function.arguments || '{}');
  } catch {
    return { text: 'The input is not valid JSON.', isError: true };
  }
  return tools.call(call.function.name, input as Record<string, unknown>, signal);
}

/** The text of a tool result for the model. New search results become numbered sources. */
function readable({ text, sources: found }: ToolResult, sources: Source[]): string {
  if (!found) return text.slice(0, MAX_TOOL_CHARS);
  const added = addSources(sources, found);
  if (added.length > 0) return describe(added, sources);
  return `No new sources. Answer from the sources you have, or reply ${NOT_FOUND}.`;
}

/** Adds the sources that are new, and returns them. */
function addSources(sources: Source[], found: Source[]): Source[] {
  const added = found
    .filter((item) => !sources.some((s) => s.documentId === item.documentId && s.passage === item.passage))
    .slice(0, MAX_SOURCES - sources.length);
  sources.push(...added);
  return added;
}

/** Says how many files there are, or else the model counts the sources. */
function describeLibrary({ files, total }: FileList): string {
  const names = files.map(({ name, status }) => `- ${name}${status === 'ready' ? '' : ` (${status})`}`);
  const more = total > files.length ? `\n- and ${total - files.length} older files` : '';
  return `Number of files the user has: ${total}\n${names.join('\n')}${more}`;
}

function describe(shown: Source[], sources: Source[]): string {
  return shown
    .map((source) => {
      const { documentName, location, passage } = source;
      const place = `${location.kind} ${location.value}`;
      return `Source [${sources.indexOf(source) + 1}] (a part of the file ${documentName}, ${place}):\n${passage}`;
    })
    .join('\n\n---\n\n');
}
