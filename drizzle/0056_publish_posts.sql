-- A post is one Post click; its jobs are the accounts it went to. publish_job gains post_id by ALTER, not a rebuild,
-- because a rebuild would cascade-delete publish_job_media on D1.
CREATE TABLE `post_source` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `post_source` (`code`) VALUES ('carousel'), ('upload');--> statement-breakpoint
CREATE TABLE `publish_post` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`source` text NOT NULL,
	`carousel_export_id` text,
	`caption` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source`) REFERENCES `post_source`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`carousel_export_id`) REFERENCES `carousel_export`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `publish_post_brand_time_idx` ON `publish_post` (`brand_id`,`created_at`,`id`);--> statement-breakpoint
ALTER TABLE `publish_job` ADD `post_id` text REFERENCES publish_post(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `publish_job_post_idx` ON `publish_job` (`post_id`,`created_at`);--> statement-breakpoint
-- The jobs that posted one carousel export are one post, named after its earliest job, with that job's caption and time.
INSERT INTO `publish_post` (`id`, `brand_id`, `source`, `carousel_export_id`, `caption`, `created_by_user_id`, `created_at`, `updated_at`)
SELECT `j`.`id`, `j`.`brand_id`, 'carousel', `j`.`carousel_export_id`, `j`.`caption`, `j`.`created_by_user_id`, `j`.`created_at`,
	(SELECT max(`k`.`updated_at`) FROM `publish_job` `k` WHERE `k`.`carousel_export_id` = `j`.`carousel_export_id`)
FROM `publish_job` `j`
WHERE `j`.`carousel_export_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `publish_job` `k` WHERE `k`.`carousel_export_id` = `j`.`carousel_export_id`
		AND (`k`.`created_at` < `j`.`created_at` OR (`k`.`created_at` = `j`.`created_at` AND `k`.`id` < `j`.`id`))
);--> statement-breakpoint
-- Every other job was its own Post click.
INSERT INTO `publish_post` (`id`, `brand_id`, `source`, `carousel_export_id`, `caption`, `created_by_user_id`, `created_at`, `updated_at`)
SELECT `id`, `brand_id`, 'upload', NULL, `caption`, `created_by_user_id`, `created_at`, `updated_at` FROM `publish_job` WHERE `carousel_export_id` IS NULL;--> statement-breakpoint
UPDATE `publish_job` SET `post_id` = coalesce(
	(SELECT `p`.`id` FROM `publish_post` `p` WHERE `p`.`carousel_export_id` = `publish_job`.`carousel_export_id`),
	`id`
);
