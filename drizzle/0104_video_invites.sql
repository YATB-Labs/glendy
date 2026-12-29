CREATE TABLE `video_invite_email` (
	`id` text PRIMARY KEY NOT NULL,
	`sent_by_user_id` text NOT NULL,
	`email` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`sent_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_invite_email_sender_idx` ON `video_invite_email` (`sent_by_user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `video_share_person` ADD `emailed_at` integer;