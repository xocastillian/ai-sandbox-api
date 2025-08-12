import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { PrismaModule } from '../prisma/prisma.module';
import { LlmModule } from '../llm/llm.module';
import { EmbeddingsModule } from 'src/embeddings/embeddings.module';
import { ChatController } from './chat.controller';

@Module({
  imports: [PrismaModule, LlmModule, EmbeddingsModule],
  providers: [ChatService],
  exports: [ChatService],
  controllers: [ChatController],
})
export class ChatModule {}
