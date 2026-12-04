import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthCodeService } from './auth-code.service.js';
import { VideoController, VideoReviewController } from './video.controller.js';
import { VideoService } from './video.service.js';

@Module({
  controllers: [HealthController, AuthController, VideoController, VideoReviewController],
  providers: [InfrastructureService, AuthService, AuthCodeService, VideoService],
})
export class AppModule {}
