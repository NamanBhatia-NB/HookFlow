-- CreateTable
CREATE TABLE "test_deliveries" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "headers" JSONB,
    "signature_valid" BOOLEAN NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "test_deliveries_user_id_received_at_idx" ON "test_deliveries"("user_id", "received_at");

-- CreateIndex
CREATE INDEX "test_deliveries_endpoint_id_received_at_idx" ON "test_deliveries"("endpoint_id", "received_at");

-- AddForeignKey
ALTER TABLE "test_deliveries" ADD CONSTRAINT "test_deliveries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
