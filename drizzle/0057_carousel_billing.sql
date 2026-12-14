CREATE TABLE `billing_customer` (
	`user_id` text PRIMARY KEY NOT NULL,
	`stripe_customer_id` text NOT NULL,
	`card_brand` text,
	`card_last4` text,
	`card_exp_month` integer,
	`card_exp_year` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_customer_stripe_customer_id_unique` ON `billing_customer` (`stripe_customer_id`);--> statement-breakpoint
CREATE TABLE `carousel_charge` (
	`carousel_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `carousel_charge_user_idx` ON `carousel_charge` (`user_id`);--> statement-breakpoint
CREATE TABLE `carousel_purchase` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`lines` text NOT NULL,
	`subtotal_cents` integer NOT NULL,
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
	CONSTRAINT "carousel_purchase_quantity" CHECK("carousel_purchase"."quantity" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_purchase_checkout_session_id_unique` ON `carousel_purchase` (`checkout_session_id`);--> statement-breakpoint
CREATE INDEX `carousel_purchase_user_time_idx` ON `carousel_purchase` (`user_id`,`created_at`);--> statement-breakpoint
-- The balance check behind every charge, in the same write as the charge, so two creations racing for the last
-- carousel can't both take it. A charge the carousel already has is a retry and always passes.
CREATE TRIGGER `carousel_charge_needs_balance` BEFORE INSERT ON `carousel_charge`
WHEN NOT EXISTS (SELECT 1 FROM `carousel_charge` WHERE `carousel_id` = NEW.`carousel_id`)
	AND (SELECT coalesce(sum(`quantity`), 0) FROM `carousel_purchase` WHERE `user_id` = NEW.`user_id` AND `status` = 'paid')
		<= (SELECT count(*) FROM `carousel_charge` WHERE `user_id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no_carousels_left');
END;
--> statement-breakpoint
-- A charge outlives its carousel, so the charge trigger above treats a deleted carousel's id as a retry. Saving a new
-- carousel under that id would then be free: refuse it. A real retry passes, because its carousel row still exists.
CREATE TRIGGER `carousel_id_not_reused` BEFORE INSERT ON `carousel`
WHEN EXISTS (SELECT 1 FROM `carousel_charge` WHERE `carousel_id` = NEW.`id`)
	AND NOT EXISTS (SELECT 1 FROM `carousel` WHERE `id` = NEW.`id`)
BEGIN
	SELECT RAISE(ABORT, 'carousel_id_used');
END;
