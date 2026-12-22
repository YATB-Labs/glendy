CREATE TABLE `billing_analytics_event` (
	`event_key` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
