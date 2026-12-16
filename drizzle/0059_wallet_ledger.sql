CREATE TABLE `wallet_entry_type` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wallet_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`entry_type` text NOT NULL,
	`amount_micros` integer NOT NULL,
	`idempotency_key` text NOT NULL,
	`reference_id` text,
	`carousel_id` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`entry_type`) REFERENCES `wallet_entry_type`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "wallet_ledger_amount_nonzero" CHECK("wallet_ledger"."amount_micros" <> 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_ledger_idempotency_key_unique` ON `wallet_ledger` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `wallet_ledger_user_time_idx` ON `wallet_ledger` (`user_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `wallet_ledger_carousel_idx` ON `wallet_ledger` (`carousel_id`) WHERE "wallet_ledger"."carousel_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `wallet_topup` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`amount_micros` integer NOT NULL,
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
	CONSTRAINT "wallet_topup_amount_valid" CHECK("wallet_topup"."amount_micros" > 0 AND "wallet_topup"."amount_micros" % 10000 = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_topup_checkout_session_id_unique` ON `wallet_topup` (`checkout_session_id`);--> statement-breakpoint
CREATE INDEX `wallet_topup_user_time_idx` ON `wallet_topup` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wallet_topup_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `wallet_entry_type` (`code`) VALUES ('topup'), ('free_grant'), ('ai_charge'), ('adjustment');
--> statement-breakpoint
INSERT OR IGNORE INTO `wallet_topup_status` (`code`) VALUES ('open'), ('processing'), ('paid'), ('failed'), ('expired');
--> statement-breakpoint
-- Append-only enforcement: ledger rows can never be updated or deleted.
CREATE TRIGGER `wallet_ledger_no_update` BEFORE UPDATE ON `wallet_ledger`
BEGIN
	SELECT RAISE(ABORT, 'wallet_ledger_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `wallet_ledger_no_delete` BEFORE DELETE ON `wallet_ledger`
BEGIN
	SELECT RAISE(ABORT, 'wallet_ledger_immutable');
END;
--> statement-breakpoint
-- Entry sign invariants: topups and free grants are positive; ai charges are negative; adjustments are any nonzero integer.
CREATE TRIGGER `wallet_ledger_sign` BEFORE INSERT ON `wallet_ledger`
WHEN (NEW.`entry_type` IN ('topup', 'free_grant') AND NEW.`amount_micros` <= 0)
	OR (NEW.`entry_type` = 'ai_charge' AND NEW.`amount_micros` >= 0)
BEGIN
	SELECT RAISE(ABORT, 'wallet_amount_sign');
END;
--> statement-breakpoint
-- Retire legacy per-carousel charge triggers from 0057; legacy tables stay frozen.
DROP TRIGGER IF EXISTS `carousel_charge_needs_balance`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `carousel_id_not_reused`;
