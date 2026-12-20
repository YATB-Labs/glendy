CREATE TABLE `agent_call_free_weekly_usage` (
	`user_id` text NOT NULL,
	`week_start_ms` integer NOT NULL,
	`call_count` integer NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`user_id`, `week_start_ms`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_call_free_weekly_usage_count_valid" CHECK("agent_call_free_weekly_usage"."call_count" > 0)
);
