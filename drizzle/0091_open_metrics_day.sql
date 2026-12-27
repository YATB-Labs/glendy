CREATE TABLE `open_metrics_day` (
	`day` text PRIMARY KEY NOT NULL,
	`signups` integer DEFAULT 0 NOT NULL,
	`carousels` integer DEFAULT 0 NOT NULL,
	`posts` integer DEFAULT 0 NOT NULL,
	`active_creators` integer DEFAULT 0 NOT NULL,
	`auto_replies` integer DEFAULT 0 NOT NULL,
	`auto_replies_internal` integer DEFAULT 0 NOT NULL,
	`paying_customers` integer,
	`mrr_cents` integer,
	`mcp_calls` integer,
	`weekly_active_creators` integer
);
