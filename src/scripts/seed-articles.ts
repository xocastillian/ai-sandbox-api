import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import fs from 'node:fs';
import path from 'node:path';

const prisma = new PrismaClient();

async function main() {
  const filePath =
    process.env.SEED_FILE || path.join(__dirname, 'articles_seed.json');
  const raw = fs.readFileSync(filePath, 'utf-8');
  const data = JSON.parse(raw) as {
    title: string;
    content: string;
    published?: boolean;
  }[];

  console.log(`Seeding ${data.length} articles from ${filePath}...`);

  // Insert in chunks to avoid parameter limits
  const chunkSize = 100;
  for (let i = 0; i < data.length; i += chunkSize) {
    const chunk = data.slice(i, i + chunkSize);
    await prisma.article.createMany({ data: chunk, skipDuplicates: true });
    console.log(
      `Inserted ${Math.min(i + chunkSize, data.length)}/${data.length}`,
    );
  }

  console.log('Done.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
