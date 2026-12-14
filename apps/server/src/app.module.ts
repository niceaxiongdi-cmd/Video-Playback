import { Module } from '@nestjs/common';
import { TranscriptController, TranscriptService } from './video-transcript.js';
import { YohoController } from './ai/yoho.controller.js';
import { AiModule } from './ai/ai.module.js';
import { HealthController } from './health/health.controller.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthCodeService } from './auth-code.service.js';
import { CatalogController, VideoController, VideoReviewController } from './video.controller.js';
import { VideoService } from './video.service.js';
import { CommentController } from './comment.controller.js';
import { CommentAssistantService } from './comment-assistant.service.js';
import { CommentService } from './comment.service.js';
import { MessagesController } from './messages.controller.js';
import { MessagesService } from './messages.service.js';
import { MessageSocket } from './message-socket.js';
import { CinemaController } from './cinema.controller.js';
import { CinemaService } from './cinema.service.js';
import { VideoRenditionsService } from './video-renditions.service.js';
import { AdminUsersController, UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { FavoriteFoldersController } from './favorite-folders.controller.js';
import { FavoriteFoldersService } from './favorite-folders.service.js';

@Module({
  imports: [AiModule],
  controllers: [TranscriptController, YohoController, HealthController, AuthController, VideoController, VideoReviewController, CatalogController, CommentController, UsersController, AdminUsersController, MessagesController, CinemaController, FavoriteFoldersController],
  providers: [TranscriptService, InfrastructureService, AuthService, AuthCodeService, VideoService, VideoRenditionsService, CommentAssistantService, CommentService, UsersService, MessagesService, MessageSocket, CinemaService, FavoriteFoldersService],
})
export class AppModule {}
