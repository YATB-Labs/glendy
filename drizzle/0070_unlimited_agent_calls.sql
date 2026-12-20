CREATE TABLE `agent_call_alert_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agent_call_subscription` (
	`stripe_subscription_id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`user_id` text NOT NULL,
	`stripe_customer_id` text NOT NULL,
	`stripe_checkout_session_id` text,
	`status` text NOT NULL,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`current_period_end` integer,
	`canceled_at` integer,
	`ended_at` integer,
	`stripe_synced_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `byom_subscription_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_call_subscription_stripe_checkout_session_id_unique` ON `agent_call_subscription` (`stripe_checkout_session_id`);--> statement-breakpoint
CREATE INDEX `agent_call_subscription_brand_idx` ON `agent_call_subscription` (`brand_id`,`status`,`current_period_end`);--> statement-breakpoint
CREATE TABLE `agent_call_weekly_alert` (
	`brand_id` text NOT NULL,
	`week_start_ms` integer NOT NULL,
	`threshold` integer NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`sent_at` integer,
	PRIMARY KEY(`brand_id`, `week_start_ms`, `threshold`),
	FOREIGN KEY (`kind`) REFERENCES `agent_call_alert_kind`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `agent_call_weekly_usage` (
	`brand_id` text NOT NULL,
	`week_start_ms` integer NOT NULL,
	`call_count` integer NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`brand_id`, `week_start_ms`),
	CONSTRAINT "agent_call_weekly_usage_count_valid" CHECK("agent_call_weekly_usage"."call_count" > 0)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `agent_call_alert_kind` (`code`) VALUES ('milestone'), ('exceeded_1m');
