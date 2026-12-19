CREATE TABLE `agent_call_balance` (
	`brand_id` text PRIMARY KEY NOT NULL,
	`calls` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_call_balance_nonneg" CHECK("agent_call_balance"."calls" >= 0)
);
--> statement-breakpoint
CREATE TABLE `agent_call_entry_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agent_call_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`calls` integer NOT NULL,
	`idempotency_key` text NOT NULL,
	`reference_id` text,
	`tool` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`kind`) REFERENCES `agent_call_entry_kind`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "agent_call_ledger_calls_nonzero" CHECK("agent_call_ledger"."calls" <> 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_call_ledger_idempotency_key_unique` ON `agent_call_ledger` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `agent_call_ledger_brand_time_idx` ON `agent_call_ledger` (`brand_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `agent_call_purchase` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`user_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`calls` integer NOT NULL,
	`status` text NOT NULL,
	`checkout_session_id` text,
	`checkout_url` text,
	`total_cents` integer,
	`tax_cents` integer,
	`receipt_url` text,
	`paid_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `wallet_topup_status`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "agent_call_purchase_valid" CHECK("agent_call_purchase"."amount_cents" >= 500 AND "agent_call_purchase"."amount_cents" % 100 = 0 AND "agent_call_purchase"."calls" = "agent_call_purchase"."amount_cents" * 10)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_call_purchase_checkout_session_id_unique` ON `agent_call_purchase` (`checkout_session_id`);--> statement-breakpoint
CREATE INDEX `agent_call_purchase_brand_time_idx` ON `agent_call_purchase` (`brand_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `user` ADD `starter_grant_claimed_at` integer;--> statement-breakpoint
ALTER TABLE `user` ADD `starter_grant_brand_id` text;

--> statement-breakpoint
INSERT OR IGNORE INTO `agent_call_entry_kind` (`code`) VALUES ('starter_grant'), ('purchase'), ('call'), ('adjustment');
--> statement-breakpoint
-- Append-only enforcement: ledger rows can never be updated or deleted.
CREATE TRIGGER `agent_call_ledger_no_update` BEFORE UPDATE ON `agent_call_ledger`
BEGIN
	SELECT RAISE(ABORT, 'agent_call_ledger_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `agent_call_ledger_no_delete` BEFORE DELETE ON `agent_call_ledger`
BEGIN
	SELECT RAISE(ABORT, 'agent_call_ledger_immutable');
END;
--> statement-breakpoint
-- Entry sign invariants: starter_grant is +1000, purchase is positive, call is negative, adjustment is any nonzero integer.
CREATE TRIGGER `agent_call_ledger_sign` BEFORE INSERT ON `agent_call_ledger`
WHEN (NEW.`kind` = 'starter_grant' AND NEW.`calls` <> 1000)
	OR (NEW.`kind` = 'purchase' AND NEW.`calls` <= 0)
	OR (NEW.`kind` = 'call' AND NEW.`calls` >= 0)
BEGIN
	SELECT RAISE(ABORT, 'agent_call_amount_sign');
END;
--> statement-breakpoint
-- Atomic non-negative balance guard: abort debits that would drop the brand below zero.
CREATE TRIGGER `agent_call_ledger_guard` BEFORE INSERT ON `agent_call_ledger`
WHEN NEW.`calls` < 0
	AND coalesce((SELECT `calls` FROM `agent_call_balance` WHERE `brand_id` = NEW.`brand_id`), 0) + NEW.`calls` < 0
BEGIN
	SELECT RAISE(ABORT, 'agent_calls_empty');
END;
--> statement-breakpoint
-- Keep materialized brand balance strictly in lockstep with every inserted ledger row.
CREATE TRIGGER `agent_call_ledger_apply` AFTER INSERT ON `agent_call_ledger`
BEGIN
	UPDATE `agent_call_balance`
	SET `calls` = `calls` + NEW.`calls`, `updated_at` = unixepoch() * 1000
	WHERE `brand_id` = NEW.`brand_id`;
END;
