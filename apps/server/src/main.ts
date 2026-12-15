import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { AppModule } from './app.module.js';
import { MessageSocket } from './message-socket.js';

async function bootstrap() {
  const envFile = resolve(__dirname, '../../../.env');
  const development = process.env.FRAME_DEV === '1';
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
    // The dev launcher retains the previous .env values across nodemon restarts.
    if (development) {
      const local = parseEnv(readFileSync(envFile, 'utf8'));
      for (const [name, value] of Object.entries(local)) {
        if (/^(AI|OPENAI|ANTHROPIC|DEEPSEEK|QWEN|DOUBAO|YOHO_LOCAL|RAG|WHISPER)_/.test(name) || name === 'FFMPEG_PATH') process.env[name] = value;
      }
    }
  }
  const app = await NestFactory.create(AppModule, development ? { logger: ['error', 'warn'] } : {});
  app.setGlobalPrefix('api');
  app.get(MessageSocket).attach(app.getHttpServer());
  app.enableShutdownHooks();
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port, process.env.API_HOST ?? '127.0.0.1');
  if (development) console.log(`[api] Ready on port ${port}.`);
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error instanceof Error ? error.message : 'Server startup failed');
  process.exit(1);
});
