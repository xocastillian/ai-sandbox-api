import { Module } from '@nestjs/common';
import { TelegramService } from './telegram.service';
import { ChatModule } from 'src/chat/chat.module';

@Module({
  imports: [ChatModule],
  providers: [TelegramService],
})
export class TelegramModule {}
