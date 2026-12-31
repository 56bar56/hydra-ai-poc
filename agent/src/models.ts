import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { ClaudeModel } from './claude.ts';
import type { Config, ModelConfig } from './config.ts';
import type { ModelErrorCode, ModelList } from './events.ts';
import { OpenAiModel, type ChatModel } from './model.ts';

const CHECK_TIMEOUT_MS = 15_000;

export class ModelError extends Error {
  readonly code: ModelErrorCode;

  constructor(code: ModelErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The models the user can choose from, and the one that is used now. */
export class Models {
  readonly #config: Config;
  readonly #builtIn: ChatModel;
  /** An API key is only kept in here, so it is gone after a restart or a change to another model. */
  #current: ChatModel;
  #label: string;

  constructor(config: Config, builtInKey = 'not-needed') {
    this.#config = config;
    this.#builtIn = new OpenAiModel(config.model, builtInKey);
    this.#current = this.#builtIn;
    this.#label = config.model.label;
  }

  get current(): ChatModel {
    return this.#current;
  }

  list(): ModelList {
    const { model, localModels, onlineModels } = this.#config;
    return {
      current: this.#label,
      local: [model, ...localModels].map(({ label }) => label),
      online: onlineModels.map(({ label }) => label),
      canLimitDocuments: true,
    };
  }

  /** Changes the model, but only if the new one works. */
  async choose(label: string, apiKey = ''): Promise<void> {
    const { model, localModels, onlineModels } = this.#config;
    const local = localModels.find((item) => item.label === label);
    const online = onlineModels.find((item) => item.label === label);
    let chosen = this.#builtIn;
    if (local) {
      await checkLocal(local);
      chosen = new OpenAiModel(local, 'not-needed');
    } else if (online) {
      await checkOnline(online, apiKey);
      chosen = online.api === 'claude' ? new ClaudeModel(online, apiKey) : new OpenAiModel(online, apiKey);
    } else if (label !== model.label) {
      throw new ModelError('model_not_found', 'There is no such model in agent.config.json.');
    }
    this.#current = chosen;
    this.#label = label;
  }
}

async function checkLocal({ baseUrl, name }: ModelConfig): Promise<void> {
  if (!isLocalUrl(baseUrl)) {
    throw new ModelError('unreachable', 'baseUrl must be an address on this computer or its network.');
  }
  const client = new OpenAI({ baseURL: baseUrl, apiKey: 'not-needed', maxRetries: 0 });
  let names: string[];
  try {
    const { data } = await client.models.list({ signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    names = data.map(({ id }) => id);
  } catch {
    throw new ModelError('unreachable', `No model server answers at ${baseUrl}.`);
  }
  // Ollama adds :latest to names without a tag.
  if (!names.includes(name) && !names.includes(`${name}:latest`)) {
    throw new ModelError('model_not_found', `The server at ${baseUrl} has no model named ${name}.`);
  }
}

/** Reads the model's details. This checks the key and the name, and costs nothing. */
async function checkOnline({ api, baseUrl, name }: Config['onlineModels'][number], apiKey: string) {
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new ModelError('invalid_key', 'The API key is missing or wrong.');
  const options = { baseURL: baseUrl, apiKey, maxRetries: 2 };
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  try {
    if (api === 'claude') {
      await new Anthropic(options).models.retrieve(name, null, { signal });
    } else {
      await new OpenAI(options).models.retrieve(name, { signal });
    }
  } catch (error) {
    const isApiError = error instanceof Anthropic.APIError || error instanceof OpenAI.APIError;
    const status = isApiError ? error.status : undefined;
    // Gemini answers 400 to a wrong key.
    if (status === 400 || status === 401 || status === 403) {
      throw new ModelError('invalid_key', `The provider refused the API key (${status}).`);
    }
    if (status === 404) throw new ModelError('model_not_found', `The provider has no model named ${name}.`);
    throw new ModelError('unreachable', `The provider did not answer (${status ?? 'no connection'}).`);
  }
}

/** File text is sent to local models without a warning, so they can't be on the internet. */
function isLocalUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return (
    /^https?:$/.test(protocol) &&
    (/^[a-z][a-z0-9-]*$/.test(hostname) || // localhost, or a computer or Docker service by its name
      /\.(local|internal)$/.test(hostname) ||
      /^(127|10)(\.\d+){3}$/.test(hostname) ||
      /^192\.168(\.\d+){2}$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])(\.\d+){2}$/.test(hostname) ||
      hostname === '[::1]')
  );
}
