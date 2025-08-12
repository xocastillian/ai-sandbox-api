import OpenAI from 'openai';
import {
  CreateArticleArgs,
  GetByIdArgs,
  GetLatestArgs,
  SearchArgs,
} from 'src/schemas/schemas';
import z from 'zod';

export type SearchHit = {
  id: number;
  title?: string;
  content?: string | null;
  score: number;
};

export type LatestArgs = z.infer<typeof GetLatestArgs>;
export type ByIdArgs = z.infer<typeof GetByIdArgs>;
export type SearchArgsT = z.infer<typeof SearchArgs>;
export type CreateArticleArgsT = z.infer<typeof CreateArticleArgs>;

export type ToolName =
  | 'getLatestArticles'
  | 'getArticleById'
  | 'searchArticles'
  | 'createArticle'
  | 'updateArticle'
  | 'deleteArticle';

export type ArticleRow = {
  id: number;
  title: string;
  content: string | null;
  published: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ChatCompletionMessageParam =
  OpenAI.Chat.Completions.ChatCompletionMessageParam;
