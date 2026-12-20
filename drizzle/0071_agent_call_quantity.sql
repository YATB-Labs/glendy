CREATE TABLE `agent_call_limit_alert` (
	`brand_id` text NOT NULL,
	`period_start_ms` integer NOT NULL,
	`limit_calls` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`sent_at` integer,
	PRIMARY KEY(`brand_id`, `period_start_ms`, `limit_calls`)
);
--> statement-breakpoint
CREATE TABLE `agent_call_period_usage` (
	`brand_id` text NOT NULL,
	`period_start_ms` integer NOT NULL,
	`call_count` integer NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`brand_id`, `period_start_ms`)
);
--> statement-breakpoint
ALTER TABLE `agent_call_subscription` ADD `quantity` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_call_subscription` ADD `current_period_start` integer;--> statement-breakpoint
-- Pre-launch: the flat Unlimited plan (0070) only ever ran against Stripe test subscriptions, which have no period start
-- and would not match the new 'agent_call_plan' metadata kind. Their rows are disposable.
DELETE FROM `agent_call_subscription`;
