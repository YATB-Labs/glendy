CREATE TABLE `asset_role` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conversion_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `post_asset` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`role` text NOT NULL,
	`ordinal` integer NOT NULL,
	`r2_key` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`width` integer,
	`height` integer,
	`duration_ms` integer,
	`source` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `asset_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `post_asset_r2_key_unique` ON `post_asset` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `post_asset_post_role_ordinal_unique` ON `post_asset` (`post_id`,`role`,`ordinal`);--> statement-breakpoint
CREATE TABLE `video_conversion` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`post_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_detail` text,
	`scrape_run_id` text,
	`scrape_cost_usd` real,
	`finished_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `conversion_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `video_conversion_brand_idx` ON `video_conversion` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `video_conversion_brand_post_unique` ON `video_conversion` (`brand_id`,`post_id`);--> statement-breakpoint
INSERT INTO `asset_role` (`code`) VALUES ('video'), ('image'), ('audio'), ('cover');--> statement-breakpoint
INSERT INTO `conversion_status` (`code`) VALUES ('queued'), ('downloading'), ('transcribing'), ('storyboarding'), ('ready'), ('failed');
