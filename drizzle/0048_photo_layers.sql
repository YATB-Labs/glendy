-- Photo layers (docs/design/carousel-editor.md, "Photo layers"): a photo from Uploads goes on a slide as its own copy in
-- carousel_photo, so deleting the upload never breaks a slide. drizzle-kit leaves ON DELETE out of an added column.
INSERT OR IGNORE INTO `photo_origin` (`code`) VALUES ('library');--> statement-breakpoint
ALTER TABLE `carousel_photo` ADD `asset_id` text REFERENCES brand_asset(id) ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_photo_library_unique` ON `carousel_photo` (`conversion_id`,`asset_id`) WHERE "carousel_photo"."origin" = 'library';
