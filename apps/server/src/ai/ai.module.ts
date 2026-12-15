import { Module } from '@nestjs/common';
import { WhisperService } from './whisper.service.js';
import { AiService } from './ai.service.js';
import { RagService } from './rag.service.js';
import { KnowledgeController } from './knowledge.controller.js';
import { AiUsageService } from './usage.service.js';

@Module({ controllers: [KnowledgeController], providers: [AiUsageService, AiService, WhisperService, RagService], exports: [AiUsageService, AiService, WhisperService, RagService] })
export class AiModule {}
