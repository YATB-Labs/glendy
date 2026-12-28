ALTER TABLE `video_asset` ADD `comment_id` text REFERENCES video_comment(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `video_asset_comment_idx` ON `video_asset` (`comment_id`);--> statement-breakpoint
ALTER TABLE `video_comment` ADD `moment_draft_id` text REFERENCES video_draft(id) ON DELETE set null;