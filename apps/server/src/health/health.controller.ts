import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import type { HealthReport } from '@platform/shared';
import { InfrastructureService } from '../infrastructure/infrastructure.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly infrastructure: InfrastructureService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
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
