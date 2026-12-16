ALTER TABLE `publish_post` ADD `scheduled_at` integer;--> statement-breakpoint
INSERT INTO `publish_status` (`code`) VALUES ('scheduled');--> statement-breakpoint
CREATE INDEX `publish_post_scheduled_idx` ON `publish_post` (`scheduled_at`);--> statement-breakpoint
CREATE INDEX `publish_job_status_idx` ON `publish_job` (`status`,`post_id`);