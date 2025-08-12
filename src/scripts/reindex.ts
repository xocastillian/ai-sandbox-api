import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import OpenAI from 'openai';

const prisma = new PrismaClient();
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
const embedModel = process.env.OPENAI_EMBED_MODEL ?? 'text-embedding-3-small';

const BATCH_SIZE = 100;

async function main() {
  const articles = await prisma.article.findMany({
    orderBy: { id: 'asc' },
    select: { id: true, title: true, content: true },
  });

  console.log(`Reindexing ${articles.length} articles using ${embedModel} ...`);

  for (let i = 0; i < articles.length; i += BATCH_SIZE) {
    const batch = articles.slice(i, i + BATCH_SIZE);

    // 1) One embeddings call for the whole batch
    const inputs = batch.map((a) => `${a.title}\n\n${a.content ?? ''}`);
    const r = await openai.embeddings.create({
      model: embedModel,
      input: inputs,
    });

    // 2) One SQL upsert for the whole batch
    const values: unknown[] = [];
    const placeholders: string[] = [];

    batch.forEach((a, idx) => {
      const vec = r.data[idx].embedding as unknown as number[];
      values.push(a.id, vec);
      const p = idx * 2;
      placeholders.push(`($${p + 1}, $${p + 2})`);
    });

    const sql = `
      INSERT INTO article_embeddings (article_id, embedding)
      VALUES ${placeholders.join(',')}
      ON CONFLICT (article_id) DO UPDATE SET embedding = EXCLUDED.embedding
    `;

    await prisma.$executeRawUnsafe(sql, ...values);
    console.log(`Indexed ${i + batch.length}/${articles.length}`);
  }

  console.log('Done.');
}

void main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
