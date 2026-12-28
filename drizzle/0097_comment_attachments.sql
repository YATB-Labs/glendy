CREATE TABLE `carousel_comment_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`message_id` text,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`object_key` text NOT NULL,
	`upload_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `carousel_comment_message`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `carousel_comment_attachment_carousel_idx` ON `carousel_comment_attachment` (`carousel_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `carousel_comment_attachment_message_idx` ON `carousel_comment_attachment` (`message_id`,`created_at`);