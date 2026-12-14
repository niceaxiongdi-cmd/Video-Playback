import { Module } from '@nestjs/common';
import { WhisperService } from './whisper.service.js';
import { AiService } from './ai.service.js';

@Module({ providers: [AiService, WhisperService], exports: [AiService, WhisperService] })
export class AiModule {}
