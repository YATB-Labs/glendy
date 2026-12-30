CREATE TABLE `video_access_request` (
	`video_id` text NOT NULL,
	`user_id` text NOT NULL,
	`message` text,
	`declined_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`video_id`, `user_id`),
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_access_request_user_idx` ON `video_access_request` (`user_id`);