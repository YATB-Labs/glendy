ALTER TABLE `carousel` ADD `video_id` text REFERENCES video(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `carousel_video_idx` ON `carousel` (`video_id`,`created_at`);