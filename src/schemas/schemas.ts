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

export const UpdateArticleArgs = z
  .object({
    id: z.number().int().positive(),
    title: z.string().min(1).max(200).optional(),
    content: z.string().min(1).optional(),
    published: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.content !== undefined ||
      d.published !== undefined,
    { message: 'At least one of title/content/published must be provided' },
  );

export const DeleteArticleArgs = z.object({
  id: z.number().int().positive(),
});

export function parseToolArgs(name: ToolName, raw: string | null | undefined) {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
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
    case 'updateArticle':
      return UpdateArticleArgs.parse(data);
    case 'deleteArticle':
      return DeleteArticleArgs.parse(data);

    default:
      return data;
  }
}
