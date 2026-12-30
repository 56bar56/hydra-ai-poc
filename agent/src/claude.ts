import Anthropic from '@anthropic-ai/sdk';
import type { ModelConfig } from './config.ts';
import type { ChatTurn } from './events.ts';
import type { ChatModel, Conversation, Step } from './model.ts';
import type { Tool } from './tools.ts';

const DEFAULT_MAX_TOKENS = 16_000;

export class ClaudeModel implements ChatModel {
  readonly #config: ModelConfig;
  readonly #client: Anthropic;
  readonly contextTokens: number;

  constructor(config: ModelConfig, apiKey: string) {
    this.contextTokens = config.contextTokens;
    this.#config = config;
    this.#client = new Anthropic({ baseURL: config.baseUrl, apiKey, maxRetries: 0 });
  }

  start(instructions: string, turns: ChatTurn[], tools: Tool[]): Conversation {
    const messages: Anthropic.Beta.BetaMessageParam[] = [...turns];
    const request = {
      max_tokens: DEFAULT_MAX_TOKENS,
      ...this.#config.options,
      model: this.#config.name,
      system: instructions,
      messages,
      tools: (this.#config.tools ? tools : []).map(({ name, description, parameters }) => ({
        name,
        description,
        input_schema: parameters as Anthropic.Beta.BetaTool.InputSchema,
      })),
    };
    return {
      next: (canUseTools, signal) => this.#next(request, canUseTools, signal),
      addResults: (results) => {
        // All results must be in one message.
        messages.push({
          role: 'user',
          content: results.map(({ id, text, isError }) => ({
            type: 'tool_result',
            tool_use_id: id,
            content: text,
            is_error: isError,
          })),
        });
      },
    };
  }

  async *#next(
    request: Parameters<Anthropic['beta']['messages']['stream']>[0],
    canUseTools: boolean,
    signal: AbortSignal,
  ): AsyncGenerator<string, Step> {
    const stream = this.#client.beta.messages.stream(
      // The tools stay in the request, because Claude checks that the conversation did not change.
      { ...request, ...(request.tools?.length && !canUseTools && { tool_choice: { type: 'none' } }) },
      { signal },
    );
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
    }
    signal.throwIfAborted();
    const { content, stop_reason: reason, usage } = await stream.finalMessage();
    const step: Step = {
      calls: [],
      isCutOff: reason === 'max_tokens',
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
    };
    if (reason === 'refusal') throw new Error('Claude refused to answer this question.');
    // With any other reason, a call can be incomplete.
    if (reason !== 'tool_use') return step;
    // Everything goes back unchanged, because it includes Claude's signed thinking.
    request.messages.push({ role: 'assistant', content });
    step.calls = content
      .filter((block) => block.type === 'tool_use')
      .map(({ id, name, input }) => ({ id, name, input: JSON.stringify(input) }));
    return step;
  }
}
