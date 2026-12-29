CREATE TABLE `agent_call_free_weekly_alert` (
	`user_id` text NOT NULL,
	`week_start_ms` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`sent_at` integer,
	PRIMARY KEY(`user_id`, `week_start_ms`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
