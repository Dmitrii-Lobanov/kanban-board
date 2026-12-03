-- CreateEnum
CREATE TYPE "BoardChangeKind" AS ENUM ('TASK_MOVED');

-- AlterTable
ALTER TABLE "Board" ADD COLUMN     "changeRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "BoardChange" (
    "boardId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" "BoardChangeKind" NOT NULL,
    "taskId" TEXT NOT NULL,
    "operationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardChange_pkey" PRIMARY KEY ("boardId","revision")
);

-- AddForeignKey
ALTER TABLE "BoardChange" ADD CONSTRAINT "BoardChange_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE CASCADE ON UPDATE CASCADE;
