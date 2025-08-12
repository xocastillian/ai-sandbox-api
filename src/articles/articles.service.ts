import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateArticleDto } from './dto/create-article.dto';
import { UpdateArticleDto } from './dto/update-article.dto';
import { EmbeddingsService } from '../embeddings/embeddings.service';

@Injectable()
export class ArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingsService,
  ) {}

  async create(dto: CreateArticleDto) {
    const row = await this.prisma.article.create({ data: dto });
    await this.embeddings.upsertArticle(
      row.id,
      `${row.title}\n\n${row.content ?? ''}`,
    );
    return row;
  }

  findAll() {
    return this.prisma.article.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: number) {
    const row = await this.prisma.article.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Article not found');
    return row;
  }

  async update(id: number, dto: UpdateArticleDto) {
    // бросит ошибку, если не существует
    await this.findOne(id);
    const row = await this.prisma.article.update({ where: { id }, data: dto });
    await this.embeddings.upsertArticle(
      row.id,
      `${row.title}\n\n${row.content ?? ''}`,
    );
    return row;
  }

  async remove(id: number) {
    // бросит ошибку, если не существует
    await this.findOne(id);
    await this.prisma.article.delete({ where: { id } });
    await this.embeddings.deleteArticle(id);
    return { ok: true };
  }

  async semanticSearch(query: string, limit = 5) {
    return this.embeddings.search(query, limit);
  }
}
