CREATE TABLE `post_surface` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE `post` ADD `surface` text REFERENCES post_surface(code);--> statement-breakpoint
ALTER TABLE `post_metric_snapshot` ADD `save_count` integer;--> statement-breakpoint
ALTER TABLE `post_metric_snapshot` ADD `reach` integer;--> statement-breakpoint
INSERT INTO `post_media_type` (`code`) VALUES ('image'), ('carousel'), ('text'), ('link');--> statement-breakpoint
INSERT INTO `post_surface` (`code`) VALUES ('feed'), ('reel');
