-- CreateTable
CREATE TABLE "TelegramConversation" (
    "chatId" TEXT NOT NULL,
    "customerId" TEXT,
    "customerPhone" TEXT,
    "customerName" TEXT,
    "username" TEXT,
    "draft" JSONB,
    "memory" JSONB,
    "messages" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramConversation_pkey" PRIMARY KEY ("chatId")
);

-- CreateIndex
CREATE INDEX "TelegramConversation_customerId_idx" ON "TelegramConversation"("customerId");

-- CreateIndex
CREATE INDEX "TelegramConversation_customerPhone_idx" ON "TelegramConversation"("customerPhone");

-- CreateIndex
CREATE INDEX "TelegramConversation_updatedAt_idx" ON "TelegramConversation"("updatedAt");

-- AddForeignKey
ALTER TABLE "TelegramConversation" ADD CONSTRAINT "TelegramConversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
