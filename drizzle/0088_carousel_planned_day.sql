ALTER TABLE `carousel` ADD `planned_day` text;--> statement-breakpoint
CREATE INDEX `carousel_planned_idx` ON `carousel` (`brand_id`,`planned_day`);--> statement-breakpoint
CREATE INDEX `publish_post_carousel_export_idx` ON `publish_post` (`carousel_export_id`);