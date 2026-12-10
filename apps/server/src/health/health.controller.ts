import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import type { HealthReport } from '@platform/shared';
import { AuthService } from '../auth.service.js';
import { InfrastructureService } from '../infrastructure/infrastructure.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly infrastructure: InfrastructureService, private readonly auth: AuthService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
    return { status: 'ok' };
  }

  @Get('auth')
  @Header('Cache-Control', 'no-store')
  async authReady() {
    await this.auth.checkReadiness();
    return { status: 'ok' };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async ready(): Promise<HealthReport> {
    const report = await this.infrastructure.health();
    if (report.status === 'unavailable') throw new ServiceUnavailableException(report);
    return report;
  }
}
