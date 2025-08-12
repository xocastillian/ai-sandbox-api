/*
  Warnings:

  - Changed the type of `role` on the `ChatMessage` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.
  - Added the required column `updatedAt` to the `ChatSession` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "public"."ChatRole" AS ENUM ('user', 'assistant', 'tool', 'system');

-- DropForeignKey
ALTER TABLE "public"."article_embeddings" DROP CONSTRAINT "article_embeddings_article_id_fkey";

-- DropIndex
DROP INDEX "public"."article_embedding_hnsw_cosine";

-- AlterTable
ALTER TABLE "public"."ChatMessage" ADD COLUMN     "toolName" TEXT,
DROP COLUMN "role",
ADD COLUMN     "role" "public"."ChatRole" NOT NULL;

-- AlterTable
ALTER TABLE "public"."ChatSession" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AddForeignKey
ALTER TABLE "public"."article_embeddings" ADD CONSTRAINT "article_embeddings_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "public"."Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
