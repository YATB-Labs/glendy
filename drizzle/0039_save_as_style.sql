ALTER TABLE `carousel_export` ADD `style_id` text REFERENCES carousel_style(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `carousel_export` ADD `style_added` integer;--> statement-breakpoint
ALTER TABLE `carousel_style_image` ADD `source_carousel_id` text REFERENCES carousel(id) ON DELETE SET NULL;