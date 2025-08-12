import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { Telegraf, Context } from 'telegraf';
import { ChatService } from '../chat/chat.service';

const sessionByChat = new Map<number, string>();

@Injectable()
export class TelegramService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private bot?: Telegraf<Context>;
  private log = new Logger(TelegramService.name);
  private started = false;

  constructor(private readonly chat: ChatService) {}

  onApplicationBootstrap() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      this.log.warn('TELEGRAM_BOT_TOKEN is not set. Telegram bot is disabled.');
      return;
    }

    this.bot = new Telegraf<Context>(token);

    this.bot.on('text', async (ctx) => {
      const chatId = ctx.chat?.id;
      const text = ctx.message?.text ?? '';
      if (!chatId || !text.trim()) return;

      try {
        let sid = sessionByChat.get(chatId);
        let res;
        try {
          res = await this.chat.reply(text, sid);
        } catch {
          await ctx.reply('Сервер временно недоступен, попробуйте позже.');
          return;
        }
        if (!sid && res.sessionId) {
          sessionByChat.set(chatId, res.sessionId);
          sid = res.sessionId;
        }
        await ctx.reply(res.answer || '…');
      } catch (e) {
        this.log.error('telegram handler failed', e as Error);
        await ctx.reply('Сервер временно недоступен, попробуйте позже.');
      }
    });

    this.bot
      .launch()
      .then(() => {
        this.started = true;
        this.log.log('Telegram bot started (long polling).');
      })
      .catch((e) => {
        this.log.error('Telegram bot launch failed', e as Error);
      });
  }

  onModuleDestroy() {
    if (this.bot && this.started) {
      try {
        this.bot.stop();
        this.log.log('Telegram bot stopped.');
      } catch (e) {
        this.log.error('Failed to stop Telegram bot', e as Error);
      }
    }
  }
}
