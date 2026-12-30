CREATE TABLE `video_reply_email` (
	`comment_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`comment_id`, `user_id`),
	FOREIGN KEY (`comment_id`) REFERENCES `video_comment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_reply_email_user_idx` ON `video_reply_email` (`user_id`);--> statement-breakpoint
CREATE TABLE `video_reply_email_stop` (
	`video_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`video_id`, `user_id`),
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_reply_email_stop_user_idx` ON `video_reply_email_stop` (`user_id`);--> statement-breakpoint
ALTER TABLE `video_share` ADD `replaced_at` integer;--> statement-breakpoint
-- Any of them may have been replaced before this was kept.
UPDATE `video_share` SET `replaced_at` = `updated_at`;--> statement-breakpoint
CREATE INDEX `video_comment_created_idx` ON `video_comment` (`created_at`);