import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { AnswerWriter, NOT_FOUND } from './answer-writer.ts';
import { mapOutsideCode } from './code-splitter.ts';
import type { Config } from './config.ts';
import type { ChatEvent, ChatTurn, Source } from './events.ts';
import type { ToolCall } from './model.ts';
import type { Models } from './models.ts';
import { limitTools, type FileList, type ToolResult, type Tools } from './tools.ts';

/** Model calls for one question. The last one gets no tools, so it has to answer. */
const MAX_STEPS = 4;
// More is not better: with 5 or 8 the built-in model answered no more test questions correctly, and was slower.
// See docker/score/scores/README.md.
const SEARCH_LIMIT = 4;
/** Together with what the model finds when it searches again. */
const MAX_SOURCES = 10;
// Ollama cuts a text that does not fit in the model's context, and does not say so. This part of the context is
// for the instructions, the tools, the names of the documents and the answer.
const RESERVED_TOKENS = 2800;
/** Kept free by the first search, for a passage that the model finds when it searches again. */
const NEXT_SEARCH_TOKENS = 600;
/** For the sources, also when the question is very long. Without sources it would look like "not found". */
const MIN_ROOM = 2400;
const MAX_HISTORY_CHARS = 2000;
const MAX_TOOL_CHARS = 4000;
const MAX_FILE_NAMES = 30;

export class Agent {
  readonly #config: Config;
  readonly #openTools: (authorization: string) => Promise<Tools>;
  readonly #models: Models;
  /** Since the service started. */
  usedTokens = 0;

  constructor(config: Config, models: Models, openTools: (authorization: string) => Promise<Tools>) {
    this.#config = config;
    this.#openTools = openTools;
    this.#models = models;
  }

  /**
   * Answers the last question. The tools act as the person in `authorization`, who asked it.
   * Errors are thrown, see toErrorCode.
   */
  async *answer(
    turns: ChatTurn[],
    authorization: string,
    signal: AbortSignal,
    fileIds?: string[],
  ): AsyncGenerator<ChatEvent> {
    const tools = limitTools(await this.#openTools(authorization), fileIds);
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

    const model = this.#models.current; // the user can change it during the answer
    const history = recentTurns(turns.slice(0, -1));
    const written = [...history.map(({ content }) => content), question].join('\n');
    const room = Math.max(MIN_ROOM, model.contextTokens - RESERVED_TOKENS - estimateTokens(written));

    // Always search first. Small models often skip it and answer from memory.
    const queries = firstQueries(turns);
    for (const [index, query] of queries.entries()) {
      const result = await tools.call('search_files', { query, limit: SEARCH_LIMIT }, signal);
      if (result.isError) throw new Error(`The first search failed. ${result.text}`);
      // Each query gets an equal part of the room, so that the first one cannot fill everything.
      const share = (index + 1) / queries.length;
      addSources(
        sources,
        result.sources ?? [],
        SEARCH_LIMIT * (index + 1),
        (room - NEXT_SEARCH_TOKENS) * share,
      );
    }
    if (sources.length === 0) {
      yield { type: 'done', found: false, ...usage };
      return;
    }

    const { library } = await tools.call('list_files', { page_size: MAX_FILE_NAMES }, signal);
    const files = library ? `${describeLibrary(library)}\n\n` : '';

    const conversation = model.start(
      this.#config.instructions,
      [
        ...history,
        { role: 'user', content: `${files}${describe(sources, sources)}\n\nQuestion: ${question}` },
      ],
      tools.list,
    );
    const writer = new AnswerWriter(sources);

    for (let step = 1; step <= MAX_STEPS; step++) {
      writer.startStep();
      const reply = conversation.next(step < MAX_STEPS, signal);
      let part = await reply.next();
      for (; !part.done; part = await reply.next()) yield* writer.push(part.value);
      yield* writer.finishStep();
      const { calls, isCutOff, inputTokens, outputTokens } = part.value;
      usage.inputTokens += inputTokens;
      usage.outputTokens += outputTokens;
      this.usedTokens += inputTokens + outputTokens;
      // Without this, a model that only had time to think would look like "not found".
      if (isCutOff) throw new Error('The model reached max_tokens before it finished the answer.');
      if (calls.length === 0) break;

      const results = [];
      for (const call of calls) {
        const result = await runTool(tools, call, signal);
        results.push({ id: call.id, text: readable(result, sources, room), isError: result.isError });
      }
      conversation.addResults(results);
    }
    yield { type: 'done', found: writer.found, ...usage };
  }
}

export function toErrorCode(error: unknown): 'model_unavailable' | 'internal' {
  const isFromModel = error instanceof OpenAI.APIError || error instanceof Anthropic.APIError;
  return isFromModel ? 'model_unavailable' : 'internal';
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
      content: mapOutsideCode(content, (text) => text.replace(/\s*\[\d+\]/g, '')),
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
    input = JSON.parse(call.input || '{}');
  } catch {
    return { text: 'The input is not valid JSON.', isError: true };
  }
  return tools.call(call.name, input as Record<string, unknown>, signal);
}

/** The text of a tool result for the model. New search results become numbered sources. */
function readable({ text, sources: found }: ToolResult, sources: Source[], room: number): string {
  if (!found) return text.slice(0, MAX_TOOL_CHARS);
  const isNew = found.some((item) => !hasSource(sources, item));
  const added = addSources(sources, found, MAX_SOURCES, room);
  if (added.length > 0) return describe(added, sources);
  const reason = isNew ? 'There is no room for more sources.' : 'No new sources.';
  return `${reason} Answer from the sources you have, or reply ${NOT_FOUND}.`;
}

function hasSource(sources: Source[], { documentId, passage }: Source): boolean {
  return sources.some((s) => s.documentId === documentId && s.passage === passage);
}

/**
 * Adds the sources that are new and fit, and returns them. The limits are for all sources together. The best
 * one is also added when it does not fit, as long as there is some room, or else a table could never be found by a later search.
 */
function addSources(sources: Source[], found: Source[], maxSources: number, maxTokens: number): Source[] {
  const added: Source[] = [];
  let tokens = sources.reduce((sum, { passage }) => sum + estimateTokens(passage), 0);
  for (const item of found) {
    if (sources.length >= maxSources || tokens >= maxTokens) break;
    if (hasSource(sources, item)) continue;
    const size = estimateTokens(item.passage);
    if (tokens + size > maxTokens && added.length > 0) continue; // a shorter one can still fit
    sources.push(item);
    added.push(item);
    tokens += size;
  }
  return added;
}

/**
 * The built-in model reads Hebrew as about one token for two letters, and numbers as one token for each digit
 * or sign. Measured on 2 or 3 long passages of 9 demo documents, it was 12% too low for the Excel file,
 * up to 15% too high for Hebrew, and twice too high for English.
 */
function estimateTokens(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const others = text.match(/[^\p{L}\s]/gu)?.length ?? 0;
  return letters / 2 + others;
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
