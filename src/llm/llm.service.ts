import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';

@Injectable()
export class LlmService {
  private client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
  model = process.env.OPENAI_MODEL ?? 'gpt-3.5-turbo';
  embedModel = process.env.OPENAI_EMBED_MODEL ?? 'text-embedding-3-small';
  get api() {
    return this.client;
  }
}
