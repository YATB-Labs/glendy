CREATE TABLE `reply_dm_mode` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reply_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`target` text NOT NULL,
	`media_id` text,
	`trigger` text NOT NULL,
	`keywords` text DEFAULT '[]' NOT NULL,
	`public_replies` text DEFAULT '[]' NOT NULL,
	`dm_mode` text DEFAULT 'text' NOT NULL,
	`status` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `social_connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target`) REFERENCES `reply_target`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trigger`) REFERENCES `reply_trigger`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dm_mode`) REFERENCES `reply_dm_mode`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `reply_rule_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reply_rule_target_media" CHECK(("reply_rule"."target" = 'post') = ("reply_rule"."media_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reply_rule_all_posts_unique` ON `reply_rule` (`connection_id`) WHERE "reply_rule"."target" = 'all_posts';--> statement-breakpoint
CREATE UNIQUE INDEX `reply_rule_post_unique` ON `reply_rule` (`connection_id`,`media_id`) WHERE "reply_rule"."target" = 'post';--> statement-breakpoint
CREATE INDEX `reply_rule_brand_idx` ON `reply_rule` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `reply_rule_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reply_target` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reply_trigger` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `reply_target` (`code`) VALUES ('all_posts'), ('post');--> statement-breakpoint
INSERT INTO `reply_trigger` (`code`) VALUES ('keywords'), ('any_comment');--> statement-breakpoint
INSERT INTO `reply_rule_status` (`code`) VALUES ('active'), ('paused');--> statement-breakpoint
INSERT INTO `reply_dm_mode` (`code`) VALUES ('text');
