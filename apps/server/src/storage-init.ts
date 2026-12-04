import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';

async function prepareStorage() {
  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    await app.get(InfrastructureService).prepareStorage();
  } finally {
    await app.close();
  }
}

void prepareStorage().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'MinIO initialization failed');
  process.exitCode = 1;
});
