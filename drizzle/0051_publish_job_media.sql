-- A publish job posts an ordered list of media (a carousel is more than one), so the file moves from publish_job.media_id
-- to publish_job_media. publish_job is rebuilt without media_id first, while no table references it; publish_job_media,
-- the first that does, is created after. Each job keeps its row and its one file, as ordinal 0, copied through a
-- staging table that the rebuild does not touch.
CREATE TABLE `publish_job_media_seed` AS SELECT `id` AS `job_id`, `media_id` FROM `publish_job`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_publish_job` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`social_account_id` text NOT NULL,
	`platform` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`caption` text NOT NULL,
	`settings` text NOT NULL,
	`status` text NOT NULL,
	`remote_id` text,
	`platform_post_id` text,
	`permalink` text,
	`error_code` text,
	`platform_error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `publish_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`social_account_id`,`platform`) REFERENCES `social_account`(`id`,`platform`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_publish_job`("id", "brand_id", "social_account_id", "platform", "created_by_user_id", "caption", "settings", "status", "remote_id", "platform_post_id", "permalink", "error_code", "platform_error", "created_at", "updated_at") SELECT "id", "brand_id", "social_account_id", "platform", "created_by_user_id", "caption", "settings", "status", "remote_id", "platform_post_id", "permalink", "error_code", "platform_error", "created_at", "updated_at" FROM `publish_job`;--> statement-breakpoint
DROP TABLE `publish_job`;--> statement-breakpoint
ALTER TABLE `__new_publish_job` RENAME TO `publish_job`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `publish_job_brand_idx` ON `publish_job` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `publish_job_media` (
	`job_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`media_id` text NOT NULL,
	PRIMARY KEY(`job_id`, `ordinal`),
	FOREIGN KEY (`job_id`) REFERENCES `publish_job`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `publish_job_media` (`job_id`, `ordinal`, `media_id`) SELECT `job_id`, 0, `media_id` FROM `publish_job_media_seed`;--> statement-breakpoint
DROP TABLE `publish_job_media_seed`;
