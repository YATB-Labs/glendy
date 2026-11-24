CREATE TABLE `post_process_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `post_process_status` (`code`) VALUES ('queued'), ('scraping'), ('downloading'), ('transcribing'), ('storyboarding'), ('ready'), ('failed');--> statement-breakpoint
ALTER TABLE `post` ADD `process_status` text REFERENCES post_process_status(code);--> statement-breakpoint
ALTER TABLE `post` ADD `process_attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `post` ADD `process_error_code` text;--> statement-breakpoint
ALTER TABLE `post` ADD `process_error_detail` text;--> statement-breakpoint
ALTER TABLE `post` ADD `scrape_run_id` text;--> statement-breakpoint
ALTER TABLE `post` ADD `scrape_cost_usd` real;--> statement-breakpoint
ALTER TABLE `post` ADD `processed_at` integer;--> statement-breakpoint
ALTER TABLE `video_conversion` DROP COLUMN `scrape_run_id`;--> statement-breakpoint
ALTER TABLE `video_conversion` DROP COLUMN `scrape_cost_usd`;--> statement-breakpoint
-- A conversion now waits as queued while its post is processed. An in-flight one restarts when retried.
UPDATE `video_conversion` SET `status` = 'queued' WHERE `status` IN ('downloading', 'transcribing', 'storyboarding');--> statement-breakpoint
DELETE FROM `conversion_status` WHERE `code` IN ('downloading', 'transcribing', 'storyboarding');
