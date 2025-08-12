import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';

function toVectorLiteral(vec: number[]): string {
  const cleaned = vec.map((x) => (Number.isFinite(x) ? x : 0));
  return `[${cleaned.join(',')}]`;
}

@Injectable()
export class EmbeddingsService {
  constructor(
    private readonly llm: LlmService,
    private readonly db: PrismaService,
  ) {}

  async embed(input: string): Promise<number[]> {
    const r = await this.llm.api.embeddings.create({
      model: this.llm.embedModel,
      input,
    });
    return r.data[0].embedding as unknown as number[];
  }

  async upsertArticle(articleId: number, text: string) {
    const vec = await this.embed(text);
    const v = toVectorLiteral(vec);

    await this.db.$executeRawUnsafe(
      `INSERT INTO article_embeddings (article_id, embedding)
       VALUES ($1, $2::vector)
       ON CONFLICT (article_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
      articleId,
      v,
    );
  }

  async deleteArticle(articleId: number) {
    await this.db
      .$executeRaw`DELETE FROM article_embeddings WHERE article_id = ${articleId}`;
  }

  async search(query: string, limit = 5, minSimilarity?: number) {
    const qVec = toVectorLiteral(await this.embed(query));

    const rows = await this.db.$queryRawUnsafe<
      Array<{
        id: number;
        title: string;
        content: string | null;
        similarity: number;
      }>
    >(
      `
      WITH q AS (SELECT $2::vector AS v)
      SELECT a.id,
             a.title,
             a.content,
             (1 - (ae.embedding <=> (SELECT v FROM q))) AS similarity
      FROM article_embeddings ae
      JOIN "Article" a ON a.id = ae.article_id
      ${minSimilarity != null ? `WHERE (1 - (ae.embedding <=> (SELECT v FROM q))) >= $3` : ``}
      ORDER BY ae.embedding <=> (SELECT v FROM q) ASC
      LIMIT $1
      `,
      limit,
      qVec,
      ...(minSimilarity != null ? ([minSimilarity] as const) : []),
    );

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      content: r.content ? r.content.slice(0, 800) : null,
      score: Math.max(0, Math.min(1, Number(r.similarity))),
    }));
  }
}
