import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createOpenAI } from '@ai-sdk/openai';
import { experimental_transcribe as transcribe } from 'ai';
import { execFile } from 'node:child_process';
import { access, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { MediaError } from './timeline.js';

const run = promisify(execFile);
const paths = () => {
  const home = resolve(__dirname, '../../../../.whisper');
  return {
    binary: process.env.WHISPER_CLI_PATH?.trim() || (process.platform === 'win32'
      ? resolve(home, 'bin/whisper-cli.exe') : existsSync('/usr/local/bin/whisper-cli')
        ? '/usr/local/bin/whisper-cli' : resolve(home, 'bin/whisper-cli')),
    model: process.env.WHISPER_MODEL_PATH?.trim() || resolve(home, 'ggml-base.bin'),
  };
};
const localOutput = z.object({
  transcription: z.array(z.object({
    offsets: z.object({ from: z.number(), to: z.number() }),
    text: z.string(),
  })),
});

@Injectable()
export class WhisperService {
  async readiness() {
    const provider = process.env.WHISPER_PROVIDER || 'local';
    try {
      await this.configure();
      await run(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { windowsHide: true, timeout: 5000, maxBuffer: 65536 });
      if (provider === 'local') await run(paths().binary, ['--help'], { windowsHide: true, timeout: 5000, maxBuffer: 65536 });
      return { status: 'ready', provider, device: provider === 'local' ? 'cpu' : 'remote' };
    } catch { return { status: 'unavailable', provider, message: '请检查 FFmpeg、本地 Whisper 程序及模型或专用云端配置。' }; }
  }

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
    const { binary, model } = paths();
    const language = process.env.WHISPER_LANGUAGE?.trim() || 'auto';
    if (!/^(?:auto|[a-z]{2,3})$/.test(language)) throw new ServiceUnavailableException('Whisper 语言配置无效。');
    try {
      await access(binary);
      const info = await stat(model);
      if (!info.isFile() || info.size < 1000000) throw Error('Invalid model');
    }
    catch { throw new ServiceUnavailableException('本地 Whisper 尚未就绪，请在服务器安装程序和模型。'); }
    return async (file: string, signal: AbortSignal) => {
      const prefix = file + '.whisper';
      await run(binary, ['-m', model, '-f', file, '-l', language, '-ng', '-oj', '-of', prefix], {
        signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      });
      const content = await readFile(prefix + '.json', 'utf8').catch(error => {
        if (error.code === 'ENOENT') throw new MediaError('本地 Whisper 未能保存转写结果，请检查工作目录的写入权限。');
        throw error;
      });
      const output = localOutput.parse(JSON.parse(content));
      return output.transcription.map(({ offsets, text }) => ({
        startSecond: offsets.from / 1000, endSecond: offsets.to / 1000, text,
      }));
    };
  }
}
