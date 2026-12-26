-- CreateTable
CREATE TABLE "DesignTask" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "preset" TEXT,
    "prompt" TEXT NOT NULL,
    "script" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "artifacts" JSONB NOT NULL DEFAULT '{}',
    "stats" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DesignTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DesignTask_userId_kind_createdAt_idx" ON "DesignTask"("userId", "kind", "createdAt");

-- AddForeignKey
ALTER TABLE "DesignTask" ADD CONSTRAINT "DesignTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
