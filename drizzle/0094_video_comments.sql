CREATE TABLE `video_comment` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_id` text NOT NULL,
	`parent_id` text,
	`author_user_id` text NOT NULL,
	`agent` text,
	`body` text NOT NULL,
	`time_ms` integer,
	`resolved_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `video_draft`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `video_comment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_comment_draft_idx` ON `video_comment` (`draft_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `video_comment_parent_idx` ON `video_comment` (`parent_id`);