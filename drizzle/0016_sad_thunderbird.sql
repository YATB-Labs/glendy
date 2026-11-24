ALTER TABLE `carousel` ADD `style` text;--> statement-breakpoint
ALTER TABLE `video_conversion` ADD `style_id` text REFERENCES carousel_style(id) ON DELETE set null;
