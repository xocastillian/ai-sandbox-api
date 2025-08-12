import { Body, Controller, Post } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatRequestDto } from './dto/dto';

@Controller('api/chat')
export class ChatController {
  constructor(private svc: ChatService) {}
  @Post()
  handle(@Body() dto: ChatRequestDto) {
    return this.svc.reply(dto.message, dto.sessionId);
  }
}
