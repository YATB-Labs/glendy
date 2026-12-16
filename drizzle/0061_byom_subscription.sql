CREATE TABLE `byom_interval` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `byom_subscription` (
	`stripe_subscription_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`stripe_customer_id` text NOT NULL,
	`stripe_checkout_session_id` text,
	`interval` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text NOT NULL,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`current_period_end` integer,
	`canceled_at` integer,
	`ended_at` integer,
	`stripe_synced_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`interval`) REFERENCES `byom_interval`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `byom_subscription_status`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "byom_subscription_amount_valid" CHECK("byom_subscription"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `byom_subscription_stripe_checkout_session_id_unique` ON `byom_subscription` (`stripe_checkout_session_id`);--> statement-breakpoint
CREATE INDEX `byom_subscription_user_idx` ON `byom_subscription` (`user_id`,`status`,`current_period_end`);--> statement-breakpoint
CREATE TABLE `byom_subscription_status` (
	`code` text PRIMARY KEY NOT NULL
);--> statement-breakpoint
INSERT OR IGNORE INTO `byom_interval` (`code`) VALUES ('month'), ('year');--> statement-breakpoint
INSERT OR IGNORE INTO `byom_subscription_status` (`code`) VALUES ('incomplete'), ('incomplete_expired'), ('trialing'), ('active'), ('past_due'), ('canceled'), ('unpaid'), ('paused');
