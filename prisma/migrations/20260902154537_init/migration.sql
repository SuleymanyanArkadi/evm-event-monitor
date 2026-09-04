-- CreateTable
CREATE TABLE "indexer_cursor" (
    "chain_id" BIGINT NOT NULL,
    "last_block" BIGINT NOT NULL,
    "last_block_hash" TEXT,
    "caught_up" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "indexer_cursor_pkey" PRIMARY KEY ("chain_id")
);

-- CreateTable
CREATE TABLE "processed_blocks" (
    "chain_id" BIGINT NOT NULL,
    "block_number" BIGINT NOT NULL,
    "block_hash" TEXT NOT NULL,
    "parent_hash" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_blocks_pkey" PRIMARY KEY ("chain_id","block_number")
);

-- CreateTable
CREATE TABLE "events" (
    "id" BIGSERIAL NOT NULL,
    "chain_id" BIGINT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "event_name" TEXT NOT NULL,
    "block_number" BIGINT NOT NULL,
    "block_hash" TEXT NOT NULL,
    "block_timestamp" TIMESTAMP(3) NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "log_index" INTEGER NOT NULL,
    "args" JSONB NOT NULL,
    "raw_topics" TEXT[],
    "raw_data" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "state_snapshots" (
    "id" BIGSERIAL NOT NULL,
    "chain_id" BIGINT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "block_number" BIGINT NOT NULL,
    "block_timestamp" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "state_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_subscriptions" (
    "id" BIGSERIAL NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "chain_id" BIGINT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_admin_alerts" (
    "id" BIGSERIAL NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "chain_id" BIGINT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_admin_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_notify_cursor" (
    "chat_id" BIGINT NOT NULL,
    "last_event_id" BIGINT NOT NULL,

    CONSTRAINT "telegram_notify_cursor_pkey" PRIMARY KEY ("chat_id")
);

-- CreateIndex
CREATE INDEX "events_chain_id_contract_address_event_name_block_number_idx" ON "events"("chain_id", "contract_address", "event_name", "block_number");

-- CreateIndex
CREATE INDEX "events_chain_id_block_number_idx" ON "events"("chain_id", "block_number");

-- CreateIndex
CREATE UNIQUE INDEX "events_chain_id_tx_hash_log_index_key" ON "events"("chain_id", "tx_hash", "log_index");

-- CreateIndex
CREATE INDEX "state_snapshots_chain_id_contract_address_block_number_idx" ON "state_snapshots"("chain_id", "contract_address", "block_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_subscriptions_chat_id_chain_id_contract_address_key" ON "telegram_subscriptions"("chat_id", "chain_id", "contract_address");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_admin_alerts_chat_id_chain_id_contract_address_key" ON "telegram_admin_alerts"("chat_id", "chain_id", "contract_address");
