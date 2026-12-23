CREATE TABLE `image_generation` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`prompt` text NOT NULL,
	`settings` text NOT NULL,
	`reference_asset_ids` text NOT NULL,
	`asset_id` text NOT NULL,
	`status` text NOT NULL,
	`hold_micros` integer NOT NULL,
	`cost_micros` integer,
	`error_code` text,
	`created_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `image_generation_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `image_generation_open_idx` ON `image_generation` (`created_at`) WHERE "image_generation"."status" = 'generating';--> statement-breakpoint
CREATE TABLE `image_generation_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wallet_entry_type` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wallet_ledger` (
	`reference_id` text NOT NULL,
	`entry_type` text NOT NULL,
	`user_id` text NOT NULL,
	`amount_micros` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`reference_id`, `entry_type`),
	FOREIGN KEY (`entry_type`) REFERENCES `wallet_entry_type`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `wallet_ledger_user_idx` ON `wallet_ledger` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wallet_topup` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `wallet_topup_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `wallet_topup_user_idx` ON `wallet_topup` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wallet_topup_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `wallet_entry_type` (`code`) VALUES ('topup'), ('image_hold'), ('image_settle');
--> statement-breakpoint
INSERT INTO `wallet_topup_status` (`code`) VALUES ('open'), ('processing'), ('paid'), ('failed'), ('expired');
--> statement-breakpoint
INSERT INTO `image_generation_status` (`code`) VALUES ('generating'), ('ready'), ('failed');
--> statement-breakpoint
-- The ledger is append-only: a row is never changed or deleted.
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
-- A hold takes money, a top-up adds it, and a settlement does either.
CREATE TRIGGER `wallet_ledger_sign` BEFORE INSERT ON `wallet_ledger`
WHEN NEW.`amount_micros` = 0 OR (NEW.`entry_type` = 'image_hold' AND NEW.`amount_micros` > 0) OR (NEW.`entry_type` = 'topup' AND NEW.`amount_micros` < 0)
BEGIN
	SELECT RAISE(ABORT, 'wallet_ledger_sign');
END;
