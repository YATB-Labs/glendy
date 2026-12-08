CREATE TABLE `brand_asset` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`uploaded_by_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`origin` text NOT NULL,
	`status` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`r2_key` text NOT NULL,
	`thumbnail_r2_key` text,
	`width` integer,
	`height` integer,
	`duration_ms` integer,
	`fps` real,
	`upload_id` text,
	`error_code` text,
	`deleted_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`kind`) REFERENCES `brand_asset_kind`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin`) REFERENCES `brand_asset_origin`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `brand_asset_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_asset_r2_key_unique` ON `brand_asset` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `brand_asset_thumbnail_r2_key_unique` ON `brand_asset` (`thumbnail_r2_key`);--> statement-breakpoint
CREATE INDEX `brand_asset_library_idx` ON `brand_asset` (`brand_id`,`deleted_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `brand_asset_kind_idx` ON `brand_asset` (`brand_id`,`kind`,`deleted_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `brand_asset_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `brand_asset_origin` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `brand_asset_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `brand_asset_kind` (`code`) VALUES ('photo');--> statement-breakpoint
INSERT INTO `brand_asset_origin` (`code`) VALUES ('upload');--> statement-breakpoint
INSERT INTO `brand_asset_status` (`code`) VALUES ('uploading'), ('processing'), ('ready'), ('failed');--> statement-breakpoint
-- A slide's photo is an image layer again (Slide.photo is gone), so carousels saved with it no longer parse. The feature
-- is unreleased, as in 0023: this deletes carousels, which cascades to their revisions, conversations, photo edits and
-- exports. Conversions and their photos stay.
DELETE FROM `carousel`;
