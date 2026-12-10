import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthCodeService } from './auth-code.service.js';
import { CatalogController, VideoController, VideoReviewController } from './video.controller.js';
import { VideoService } from './video.service.js';
import { CommentController } from './comment.controller.js';
import { CommentService } from './comment.service.js';
import { MessagesController } from './messages.controller.js';
import { MessagesService } from './messages.service.js';
import { MessageSocket } from './message-socket.js';
import { AdminUsersController, UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [HealthController, AuthController, VideoController, VideoReviewController, CatalogController, CommentController, UsersController, AdminUsersController, MessagesController],
  providers: [InfrastructureService, AuthService, AuthCodeService, VideoService, CommentService, UsersService, MessagesService, MessageSocket],
})
export class AppModule {}
