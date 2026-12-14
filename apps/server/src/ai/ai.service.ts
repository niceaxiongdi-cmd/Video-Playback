import {
  BadGatewayException, BadRequestException, GatewayTimeoutException,
  Injectable, ServiceUnavailableException,
} from '@nestjs/common';
import { chatModel, configurationError, embeddingModel } from './models.js';
import type { ZodType } from 'zod';
import { embedMany, generateText, Output, streamText } from 'ai';

const lengthNotice = '\n\n（本次回答已达到模型输出上限，内容可能不完整。）';

export interface AiRequest {
  prompt: string;
  history?: { question: string; answer: string }[];
  system?: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

function options(signal?: AbortSignal) {
  const timeout = Number(process.env.AI_TIMEOUT_MS || 60000);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) configurationError();
  const timer = AbortSignal.timeout(timeout);
  return { abortSignal: signal ? AbortSignal.any([signal, timer]) : timer, maxRetries: 0 };
}

function fail(signal: AbortSignal): never {
  if (signal.aborted) {
    if (signal.reason?.name === 'TimeoutError') throw new GatewayTimeoutException('AI 服务响应超时');
    throw new DOMException('AI 请求已取消', 'AbortError');
  }
  // Provider errors may include the original request or response body.
  throw new BadGatewayException('AI 服务调用失败');
}

function chatOptions({ prompt, history, system, maxOutputTokens, signal }: AiRequest) {
  if (!prompt?.trim()) throw new BadRequestException('提示词不能为空');
  if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)) {
    throw new BadRequestException('输出长度必须为正整数');
  }
  const messages = (history ?? []).flatMap(({ question, answer }) => [
    { role: 'user' as const, content: question },
    { role: 'assistant' as const, content: answer },
  ]);
  messages.push({ role: 'user', content: prompt });
  return { model: chatModel(), messages, system, maxOutputTokens, ...options(signal) };
}

@Injectable()
export class AiService {
  async generate(request: AiRequest): Promise<string> {
    const params = chatOptions(request);
    try {
      const result = await generateText(params);
      return result.finishReason === 'length' && result.text.trim() ? result.text + lengthNotice : result.text;
    } catch {
      fail(params.abortSignal);
    }
  }

  async structured<T>(request: AiRequest, schema: ZodType<T>): Promise<T> {
    const params = chatOptions(request);
    try {
      const result = await generateText({ ...params, output: Output.object({ schema }) });
      return result.output;
    } catch {
      fail(params.abortSignal);
    }
  }

  async *stream(request: AiRequest): AsyncGenerator<string> {
    const controller = new AbortController();
    const signal = request.signal ? AbortSignal.any([controller.signal, request.signal]) : controller.signal;
    const params = chatOptions({ ...request, signal });
    try {
      const result = streamText({ ...params, onError: () => {} });
      let hasText = false;
      for await (const part of result.fullStream) {
        if (part.type === 'error' || part.type === 'abort') fail(params.abortSignal);
        if (part.type === 'text-delta') {
          if (part.text.trim()) hasText = true;
          yield part.text;
        }
        if (part.type === 'finish' && part.finishReason === 'length' && hasText) yield lengthNotice;
      }
      params.abortSignal.throwIfAborted();
    } catch {
      fail(params.abortSignal);
    } finally {
      controller.abort();
    }
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!texts.length) return [];
    if (texts.some(text => !text.trim())) throw new BadRequestException('向量化文本不能为空');
    const model = embeddingModel();
    const params = options(signal);
    try {
      const { embeddings } = await embedMany({ model, values: texts, maxParallelCalls: 2, ...params });
      const size = embeddings[0]?.length;
      if (!size || embeddings.length !== texts.length ||
          embeddings.some(row => row.length !== size || !row.every(Number.isFinite))) {
        fail(params.abortSignal);
      }
      return embeddings;
    } catch {
      fail(params.abortSignal);
    }
  }
}
