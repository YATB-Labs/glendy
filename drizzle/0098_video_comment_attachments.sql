CREATE TABLE `video_comment_attachment` (
	`comment_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`comment_id`, `asset_id`),
	FOREIGN KEY (`comment_id`) REFERENCES `video_comment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `brand_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_comment_attachment_asset_idx` ON `video_comment_attachment` (`asset_id`);--> statement-breakpoint
ALTER TABLE `video_comment` ADD `moment_draft_id` text REFERENCES video_draft(id) ON DELETE set null;