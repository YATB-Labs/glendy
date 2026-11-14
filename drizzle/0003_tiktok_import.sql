CREATE TABLE `account_metric_snapshot` (
	`social_account_id` text NOT NULL,
	`captured_at` integer NOT NULL,
	`follower_count` integer,
	`following_count` integer,
	`likes_count` integer,
	`post_count` integer,
	PRIMARY KEY(`social_account_id`, `captured_at`),
	FOREIGN KEY (`social_account_id`) REFERENCES `social_account`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `post` (
	`id` text PRIMARY KEY NOT NULL,
	`social_account_id` text NOT NULL,
	`platform_post_id` text NOT NULL,
	`permalink` text NOT NULL,
	`media_type` text NOT NULL,
	`title` text,
	`caption` text,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`embed_url` text,
	`is_ai_generated` integer,
	`posted_at` integer NOT NULL,
	`cover_url` text,
	`cover_url_expires_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`social_account_id`) REFERENCES `social_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_type`) REFERENCES `post_media_type`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "post_cover_pair" CHECK(("post"."cover_url" IS NULL) = ("post"."cover_url_expires_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `post_account_platform_post_unique` ON `post` (`social_account_id`,`platform_post_id`);--> statement-breakpoint
CREATE TABLE `post_media_type` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `post_metric_snapshot` (
	`post_id` text NOT NULL,
	`captured_at` integer NOT NULL,
	`view_count` integer,
	`like_count` integer,
	`comment_count` integer,
	`share_count` integer,
	PRIMARY KEY(`post_id`, `captured_at`),
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `social_account` ADD `bio` text;--> statement-breakpoint
ALTER TABLE `social_account` ADD `profile_url` text;--> statement-breakpoint
ALTER TABLE `social_account` ADD `is_verified` integer;--> statement-breakpoint
ALTER TABLE `social_account` ADD `following_count` integer;--> statement-breakpoint
ALTER TABLE `social_account` ADD `likes_count` integer;--> statement-breakpoint
ALTER TABLE `social_account` ADD `post_count` integer;--> statement-breakpoint
ALTER TABLE `social_account` ADD `last_synced_at` integer;--> statement-breakpoint
INSERT INTO `post_media_type` (`code`) VALUES ('video');
