import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from './app.module.js';
import { MessageSocket } from './message-socket.js';

async function bootstrap() {
  const envFile = resolve(__dirname, '../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const development = process.env.FRAME_DEV === '1';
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
