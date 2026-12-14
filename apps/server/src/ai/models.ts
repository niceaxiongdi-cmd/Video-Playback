import { ServiceUnavailableException } from '@nestjs/common';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

const providers = ['openai', 'anthropic', 'deepseek', 'qwen', 'doubao', 'openai-compatible'] as const;
type Provider = typeof providers[number];
const read = (name: string) => process.env[name]?.trim() || undefined;

export function configurationError(): never {
  throw new ServiceUnavailableException('AI 服务未配置或配置无效');
}

function key(provider: Provider) {
  return provider === 'openai-compatible' ? read('AI_API_KEY') : read(provider.toUpperCase() + '_API_KEY');
}

function selected(): Provider {
  const name = read('AI_PROVIDER')?.toLowerCase() ?? 'auto';
  if (name === 'auto') return providers.find(provider => key(provider)) ?? 'openai';
  return providers.find(p => p === name) ?? configurationError();
}

function legacy(provider: Provider) {
  return provider === 'openai-compatible' ||
    (provider === 'openai' && !key(provider) && !!read('AI_API_KEY') && (read('AI_PROVIDER') ?? '').toLowerCase() === 'openai');
}

export function echoOnly() {
  return !providers.some(provider => key(provider));
}

function settings(provider: Provider) {
  const old = legacy(provider);
  const prefix = old ? 'AI' : provider.toUpperCase();
  const apiKey = read(prefix + '_API_KEY') ?? configurationError();
  const baseURL = read(prefix + '_BASE_URL') ??
    (provider === 'doubao' ? 'https://ark.cn-beijing.volces.com/api/v3' : undefined) ??
    (provider === 'qwen' ? 'https://dashscope.aliyuncs.com/compatible-mode/v1' : undefined);
  if (provider === 'openai-compatible' && !baseURL) configurationError();
  if (baseURL) {
    if (!URL.canParse(baseURL)) configurationError();
    const url = new URL(baseURL);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      configurationError();
    }
  }
  return { apiKey, baseURL };
}

function compatible(provider: Provider) {
  const { apiKey, baseURL } = settings(provider);
  return createOpenAICompatible({ name: provider, apiKey, baseURL: baseURL ?? configurationError() });
}

export function chatIdentity() {
  const provider = selected();
  const id = read(legacy(provider) ? 'AI_CHAT_MODEL' : provider.toUpperCase() + '_MODEL');
  return { provider, id };
}

export function chatModel() {
  const { provider, id } = chatIdentity();
  if (!id) configurationError();
  switch (provider) {
    case 'openai': return createOpenAI(settings(provider)).chat(id);
    case 'anthropic': return createAnthropic(settings(provider)).messages(id);
    case 'deepseek': return createDeepSeek(settings(provider)).chat(id);
    case 'doubao':
    case 'qwen':
    case 'openai-compatible': return compatible(provider).chatModel(id);
  }
}

export function embeddingModel() {
  const provider = read('AI_EMBEDDING_PROVIDER') ?? selected();
  const id = read('AI_EMBEDDING_MODEL') ?? configurationError();
  switch (provider) {
    case 'openai': return createOpenAI(settings(provider)).embeddingModel(id);
    case 'qwen':
    case 'openai-compatible': return compatible(provider).embeddingModel(id);
    default: return configurationError();
  }
}
