import OpenAI from 'openai';
import type { ModelConfig } from './config.ts';
import type { ChatTurn } from './events.ts';
import type { Tool } from './tools.ts';

export interface ToolCall {
  id: string;
  name: string;
  /** JSON, exactly as the model wrote it. */
  input: string;
}

/** How one model call ended. */
export interface Step {
  calls: ToolCall[];
  /** The model reached its token limit in the middle. */
  isCutOff: boolean;
  inputTokens: number;
  outputTokens: number;
}

/** One question. It keeps the messages in the format of the model's API. */
export interface Conversation {
  /** Calls the model, and yields the text while it is written. */
  next: (canUseTools: boolean, signal: AbortSignal) => AsyncGenerator<string, Step>;
  addResults: (results: { id: string; text: string; isError: boolean }[]) => void;
}

export interface ChatModel {
  readonly contextTokens: number;
  start: (instructions: string, turns: ChatTurn[], tools: Tool[]) => Conversation;
}

/** Any server with an OpenAI-compatible chat completions API, such as Ollama. */
export class OpenAiModel implements ChatModel {
  readonly #config: ModelConfig;
  readonly #client: OpenAI;
  readonly contextTokens: number;

  constructor(config: ModelConfig, apiKey: string) {
    this.contextTokens = config.contextTokens;
    this.#config = config;
    this.#client = new OpenAI({ baseURL: config.baseUrl, apiKey, maxRetries: 0 });
  }

  start(instructions: string, turns: ChatTurn[], tools: Tool[]): Conversation {
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: instructions },
      ...turns,
    ];
    return {
      next: (canUseTools, signal) =>
        this.#next(messages, canUseTools && this.#config.tools ? tools : [], signal),
      addResults: (results) => {
        for (const { id, text } of results) messages.push({ role: 'tool', tool_call_id: id, content: text });
      },
    };
  }

  async *#next(
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    tools: Tool[],
    signal: AbortSignal,
  ): AsyncGenerator<string, Step> {
    const stream = await this.#client.chat.completions.create(
      {
        ...this.#config.options,
        model: this.#config.name,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(tools.length > 0 && {
          tools: tools.map((tool) => ({ type: 'function' as const, function: tool })),
        }),
      },
      { signal },
    );
    const calls: OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall[] = [];
    const step: Step = { calls: [], isCutOff: false, inputTokens: 0, outputTokens: 0 };
    let text = '';
    for await (const { choices, usage } of stream) {
      if (usage) {
        // Some servers send the total so far with every part.
        step.inputTokens = usage.prompt_tokens;
        step.outputTokens = usage.completion_tokens;
      }
      if (choices[0]?.finish_reason === 'length') step.isCutOff = true;
      const delta = choices[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        yield delta.content;
      }
      for (const { index, function: part, ...rest } of delta?.tool_calls ?? []) {
        const call = (calls[index] ??= {
          id: `call_${messages.length}_${index}`,
          type: 'function',
          function: { name: '', arguments: '' },
        });
        // Gemini adds a signature to its calls, and refuses them when it is not sent back.
        Object.assign(call, rest);
        call.function.name += part?.name ?? '';
        call.function.arguments += part?.arguments ?? '';
      }
    }
    signal.throwIfAborted(); // the stream ends without an error when it is stopped
    if (calls.length > 0) messages.push({ role: 'assistant', content: text, tool_calls: calls });
    step.calls = calls.map((call) => ({
      id: call.id,
      name: call.function.name,
      input: call.function.arguments,
    }));
    return step;
  }
}
