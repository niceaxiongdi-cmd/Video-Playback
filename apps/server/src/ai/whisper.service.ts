import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createOpenAI } from '@ai-sdk/openai';
import { experimental_transcribe as transcribe } from 'ai';
import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const run = promisify(execFile);
const localOutput = z.object({
  transcription: z.array(z.object({
    offsets: z.object({ from: z.number(), to: z.number() }),
    text: z.string(),
  })),
});

@Injectable()
export class WhisperService {
  async configure() {
    const provider = process.env.WHISPER_PROVIDER || 'local';
    if (provider === 'openai') {
      const apiKey = process.env.WHISPER_API_KEY?.trim();
      if (!apiKey) throw new ServiceUnavailableException('未配置 Whisper 转写密钥。');
      const model = createOpenAI({ apiKey, baseURL: 'https://api.openai.com/v1' }).transcription('whisper-1');
      return async (file: string, signal: AbortSignal) => {
        const result = await transcribe({
          model, audio: await readFile(file), abortSignal: signal, maxRetries: 0,
          providerOptions: { openai: { timestampGranularities: ['segment'] } },
        });
        if (result.text.trim() && !result.segments.length) throw new Error('Missing timestamps');
        return result.segments;
      };
    }
    if (provider !== 'local') throw new ServiceUnavailableException('未知的 Whisper 服务商。');
    const home = resolve(__dirname, '../../../../.whisper');
    const binary = process.env.WHISPER_CLI_PATH?.trim() || resolve(home, 'bin', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli');
    const model = process.env.WHISPER_MODEL_PATH?.trim() || resolve(home, 'ggml-base.bin');
    try { await Promise.all([access(binary), access(model)]); }
    catch { throw new ServiceUnavailableException('本地 Whisper 尚未就绪，请在服务器安装程序和模型。'); }
    return async (file: string, signal: AbortSignal) => {
      const prefix = file + '.whisper';
      await run(binary, ['-m', model, '-f', file, '-l', 'auto', '-oj', '-of', prefix], {
        signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      });
      const output = localOutput.parse(JSON.parse(await readFile(prefix + '.json', 'utf8')));
      return output.transcription.map(({ offsets, text }) => ({
        startSecond: offsets.from / 1000, endSecond: offsets.to / 1000, text,
      }));
    };
  }
}
