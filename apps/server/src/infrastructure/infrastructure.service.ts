import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createDatabaseClient } from '@platform/database';
import type { HealthReport, ServiceStatus } from '@platform/shared';
import Redis from 'ioredis';
import { Client } from 'minio';
import { request } from 'node:http';
import { request as secureRequest } from 'node:https';

const CHECK_TIMEOUT = 3_000;

async function check(operation: () => Promise<unknown>): Promise<ServiceStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Health check timed out')), CHECK_TIMEOUT);
      }),
    ]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

@Injectable()
export class InfrastructureService implements OnModuleDestroy {
  private readonly logger = new Logger(InfrastructureService.name);
  readonly database = createDatabaseClient(required('DATABASE_URL'));
  readonly redis = new Redis(required('REDIS_URL'), {
    lazyConnect: true,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 250, 2_000),
  });
  private readonly endpoint = new URL(required('MINIO_ENDPOINT'));
  readonly storage = new Client({
    endPoint: this.endpoint.hostname,
    port: Number(this.endpoint.port || (this.endpoint.protocol === 'https:' ? 443 : 80)),
    useSSL: this.endpoint.protocol === 'https:',
    accessKey: required('MINIO_ROOT_USER'),
    secretKey: required('MINIO_ROOT_PASSWORD'),
    region: 'us-east-1',
    transport: {
      request: (...args: Parameters<typeof request>) => {
        const send = this.endpoint.protocol === 'https:' ? secureRequest : request;
        const outgoing = send(...args);
        outgoing.setTimeout(CHECK_TIMEOUT, () => outgoing.destroy(new Error('MinIO request timed out')));
        return outgoing;
      },
    } as typeof import('node:http'),
  });
  readonly sourceBucket = required('MINIO_SOURCE_BUCKET');
  readonly mediaBucket = required('MINIO_MEDIA_BUCKET');
  private readonly buckets = [this.sourceBucket, this.mediaBucket];
  private reportInFlight: Promise<HealthReport> | undefined;

  constructor() {
    this.redis.on('error', (error: Error) => {
      if (this.redis.status !== 'reconnecting') this.logger.debug(error.message);
    });
  }

  async prepareStorage() {
    for (const bucket of this.buckets) {
      if (await this.storage.bucketExists(bucket)) continue;
      try {
        await this.storage.makeBucket(bucket, 'us-east-1');
      } catch (error) {
        if (!(await this.storage.bucketExists(bucket))) throw error;
      }
    }
  }

  health(): Promise<HealthReport> {
    this.reportInFlight ??= this.checkDependencies().finally(() => {
      this.reportInFlight = undefined;
    });
    return this.reportInFlight;
  }

  private async checkDependencies(): Promise<HealthReport> {
    const [postgres, redis, minio] = await Promise.all([
      check(() => this.database.$queryRaw`SELECT 1`),
      check(() => this.redis.ping()),
      check(async () => {
        const buckets = await Promise.all(this.buckets.map((bucket) => this.storage.bucketExists(bucket)));
        if (!buckets.every(Boolean)) throw new Error('MinIO bucket missing');
      }),
    ]);

    const services = { postgres, redis, minio };
    return { status: Object.values(services).every((state) => state === 'up') ? 'ok' : 'unavailable', services };
  }

  async onModuleDestroy() {
    this.redis.disconnect();
    await this.database.$disconnect();
  }
}
