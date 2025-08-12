import { ToolName } from 'src/types';
import { z } from 'zod';

export const GetLatestArgs = z.object({
  limit: z.number().int().min(1).max(20).optional(),
});

export const GetByIdArgs = z.object({
  id: z.number().int().positive(),
});

export const SearchArgs = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(20).optional(),
});

export const CreateArticleArgs = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  published: z.boolean().optional(),
});

export function parseToolArgs(name: ToolName, raw: string | null | undefined) {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  switch (name) {
    case 'getLatestArticles':
      return GetLatestArgs.parse(data);
    case 'getArticleById':
      return GetByIdArgs.parse(data);
    case 'searchArticles':
      return SearchArgs.parse(data);
    case 'createArticle':
      return CreateArticleArgs.parse(data);
  }
}
