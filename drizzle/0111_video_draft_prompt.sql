ALTER TABLE `video_draft` ADD `prompt` text;--> statement-breakpoint
ALTER TABLE `video_draft` ADD `comment_ids` text DEFAULT '[]' NOT NULL;