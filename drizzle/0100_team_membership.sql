CREATE TABLE `brand_billing_customer` (
	`brand_id` text PRIMARY KEY NOT NULL,
	`stripe_customer_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_billing_customer_stripe_customer_id_unique` ON `brand_billing_customer` (`stripe_customer_id`);--> statement-breakpoint
CREATE TABLE `brand_invite` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`status` text NOT NULL,
	`invited_by_user_id` text,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `brand_role`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `brand_invite_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_invite_token_hash_unique` ON `brand_invite` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `brand_invite_pending_unique` ON `brand_invite` (`brand_id`,`email`) WHERE "brand_invite"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `brand_invite_email_idx` ON `brand_invite` (`email`,`status`);--> statement-breakpoint
CREATE TABLE `brand_invite_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `brand_member` (
	`brand_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`brand_id`, `user_id`),
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `brand_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `brand_member_user_idx` ON `brand_member` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `brand_role` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE `mcp_oauth_grant` ADD `active_brand_id` text REFERENCES brand(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `wallet_ledger` ADD `brand_id` text;--> statement-breakpoint
CREATE INDEX `wallet_ledger_brand_idx` ON `wallet_ledger` (`brand_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `wallet_topup` ADD `brand_id` text;
--> statement-breakpoint
INSERT INTO `brand_role` (`code`) VALUES ('owner'), ('admin'), ('member');
--> statement-breakpoint
INSERT INTO `use_case` (`code`) VALUES ('invited');
--> statement-breakpoint
INSERT INTO `brand_invite_status` (`code`) VALUES ('pending'), ('accepted'), ('declined'), ('revoked');
--> statement-breakpoint
-- Every brand has its creator as an owner, also one made by the version that is live while this deploys.
INSERT INTO `brand_member` (`brand_id`, `user_id`, `role`, `created_at`, `updated_at`)
SELECT `id`, `owner_user_id`, 'owner', `created_at`, `created_at` FROM `brand`;
--> statement-breakpoint
CREATE TRIGGER `brand_creator_is_owner` AFTER INSERT ON `brand`
BEGIN
	INSERT INTO `brand_member` (`brand_id`, `user_id`, `role`, `created_at`, `updated_at`) VALUES (NEW.`id`, NEW.`owner_user_id`, 'owner', NEW.`created_at`, NEW.`created_at`);
END;
--> statement-breakpoint
-- A brand always has an owner. In the database, because two owners who step down at once would both pass a check in code.
CREATE TRIGGER `brand_member_last_owner_update` AFTER UPDATE ON `brand_member`
WHEN OLD.`role` = 'owner' AND NOT EXISTS (SELECT 1 FROM `brand_member` WHERE `brand_id` = OLD.`brand_id` AND `role` = 'owner')
BEGIN
	SELECT RAISE(ABORT, 'last_owner');
END;
--> statement-breakpoint
-- Not while the brand itself is being deleted, which takes its members with it.
CREATE TRIGGER `brand_member_last_owner_delete` AFTER DELETE ON `brand_member`
WHEN OLD.`role` = 'owner'
	AND EXISTS (SELECT 1 FROM `brand` WHERE `id` = OLD.`brand_id`)
	AND NOT EXISTS (SELECT 1 FROM `brand_member` WHERE `brand_id` = OLD.`brand_id` AND `role` = 'owner')
BEGIN
	SELECT RAISE(ABORT, 'last_owner');
END;
--> statement-breakpoint
-- These rows delete with the user they name. A brand with another owner stays, with its plan, its open top-ups and the
-- images it has paid for; one that nobody else is in goes; one that would lose its last owner stops the delete. A brand
-- whose new owner made one with the same name gets part of its id behind it, for `brand_owner_name_unique`.
CREATE TRIGGER `user_delete_keeps_shared_brands` BEFORE DELETE ON `user`
BEGIN
	UPDATE `brand` SET `name` = substr(`name`, 1, 70) || ' (' || substr(`id`, 1, 6) || ')'
	WHERE `owner_user_id` = OLD.`id` AND EXISTS (SELECT 1 FROM `brand` AS `other` WHERE lower(`other`.`name`) = lower(`brand`.`name`)
		AND `other`.`owner_user_id` = (SELECT `user_id` FROM `brand_member` WHERE `brand_id` = `brand`.`id` AND `role` = 'owner' AND `user_id` <> OLD.`id` ORDER BY `created_at`, `user_id` LIMIT 1));
	UPDATE `brand` SET `owner_user_id` = (SELECT `user_id` FROM `brand_member` WHERE `brand_id` = `brand`.`id` AND `role` = 'owner' AND `user_id` <> OLD.`id` ORDER BY `created_at`, `user_id` LIMIT 1)
	WHERE `owner_user_id` = OLD.`id` AND EXISTS (SELECT 1 FROM `brand_member` WHERE `brand_id` = `brand`.`id` AND `role` = 'owner' AND `user_id` <> OLD.`id`);
	UPDATE `agent_call_subscription` SET `user_id` = (SELECT `owner_user_id` FROM `brand` WHERE `id` = `agent_call_subscription`.`brand_id`)
	WHERE `user_id` = OLD.`id` AND EXISTS (SELECT 1 FROM `brand` WHERE `id` = `agent_call_subscription`.`brand_id` AND `owner_user_id` <> OLD.`id`);
	UPDATE `wallet_topup` SET `user_id` = (SELECT `owner_user_id` FROM `brand` WHERE `id` = `wallet_topup`.`brand_id`)
	WHERE `user_id` = OLD.`id` AND EXISTS (SELECT 1 FROM `brand` WHERE `id` = `wallet_topup`.`brand_id` AND `owner_user_id` <> OLD.`id`);
	UPDATE `image_generation` SET `user_id` = (SELECT `owner_user_id` FROM `brand` WHERE `id` = `image_generation`.`brand_id`)
	WHERE `user_id` = OLD.`id` AND EXISTS (SELECT 1 FROM `brand` WHERE `id` = `image_generation`.`brand_id` AND `owner_user_id` <> OLD.`id`);
	DELETE FROM `brand` WHERE `id` IN (SELECT `brand_id` FROM `brand_member` WHERE `user_id` = OLD.`id`)
		AND NOT EXISTS (SELECT 1 FROM `brand_member` WHERE `brand_id` = `brand`.`id` AND `user_id` <> OLD.`id`);
END;
--> statement-breakpoint
-- The wallet moves from a user to a brand: all of a user's money, and what it paid for, to their first brand, so no
-- balance is split or lost.
UPDATE `wallet_topup` SET `brand_id` = (SELECT `id` FROM `brand` WHERE `owner_user_id` = `wallet_topup`.`user_id` ORDER BY `created_at`, `id` LIMIT 1);
--> statement-breakpoint
DROP TRIGGER `wallet_ledger_no_update`;
--> statement-breakpoint
-- The one change a ledger row may see: a brand, where it has none.
CREATE TRIGGER `wallet_ledger_no_update` BEFORE UPDATE ON `wallet_ledger`
WHEN OLD.`brand_id` IS NOT NULL OR NEW.`reference_id` <> OLD.`reference_id` OR NEW.`entry_type` <> OLD.`entry_type`
	OR NEW.`user_id` <> OLD.`user_id` OR NEW.`amount_micros` <> OLD.`amount_micros` OR NEW.`created_at` <> OLD.`created_at`
BEGIN
	SELECT RAISE(ABORT, 'wallet_ledger_immutable');
END;
--> statement-breakpoint
UPDATE `wallet_ledger` SET `brand_id` = (SELECT `id` FROM `brand` WHERE `owner_user_id` = `wallet_ledger`.`user_id` ORDER BY `created_at`, `id` LIMIT 1);
--> statement-breakpoint
-- The version that is live while this deploys writes rows without a brand. A settlement goes to the wallet of its hold.
CREATE TRIGGER `wallet_ledger_brand` AFTER INSERT ON `wallet_ledger`
WHEN NEW.`brand_id` IS NULL
BEGIN
	UPDATE `wallet_ledger` SET `brand_id` = coalesce(
		(SELECT `brand_id` FROM `wallet_ledger` WHERE `reference_id` = NEW.`reference_id` AND `entry_type` = 'image_hold'),
		(SELECT `id` FROM `brand` WHERE `owner_user_id` = NEW.`user_id` ORDER BY `created_at`, `id` LIMIT 1))
	WHERE `reference_id` = NEW.`reference_id` AND `entry_type` = NEW.`entry_type`;
END;
--> statement-breakpoint
CREATE TRIGGER `wallet_topup_brand` AFTER INSERT ON `wallet_topup`
WHEN NEW.`brand_id` IS NULL
BEGIN
	UPDATE `wallet_topup` SET `brand_id` = (SELECT `id` FROM `brand` WHERE `owner_user_id` = NEW.`user_id` ORDER BY `created_at`, `id` LIMIT 1) WHERE `id` = NEW.`id`;
END;
--> statement-breakpoint
-- Stripe customers become per brand. One whose user has one brand holds only that brand's cards and invoices, so it stays.
INSERT INTO `brand_billing_customer` (`brand_id`, `stripe_customer_id`)
SELECT min(b.`id`), c.`stripe_customer_id` FROM `billing_customer` c JOIN `brand` b ON b.`owner_user_id` = c.`user_id` GROUP BY c.`user_id` HAVING count(*) = 1;
--> statement-breakpoint
-- And one that the version before this still makes while this deploys.
CREATE TRIGGER `billing_customer_brand` AFTER INSERT ON `billing_customer`
WHEN (SELECT count(*) FROM `brand` WHERE `owner_user_id` = NEW.`user_id`) = 1
BEGIN
	INSERT OR IGNORE INTO `brand_billing_customer` (`brand_id`, `stripe_customer_id`) SELECT `id`, NEW.`stripe_customer_id` FROM `brand` WHERE `owner_user_id` = NEW.`user_id`;
END;
