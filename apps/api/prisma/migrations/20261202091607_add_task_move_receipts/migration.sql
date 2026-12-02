-- CreateTable
CREATE TABLE "TaskMoveReceipt" (
    "userId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "response" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskMoveReceipt_pkey" PRIMARY KEY ("userId","operationId")
);
