CREATE TABLE `brand_asset_storyboard` (
	`asset_id` text NOT NULL,
	`sheet` integer NOT NULL,
	`r2_key` text NOT NULL,
	`start_ms` integer NOT NULL,
	`interval_ms` integer NOT NULL,
	`columns` integer NOT NULL,
	`rows` integer NOT NULL,
	`frame_count` integer NOT NULL,
	`tile_width` integer NOT NULL,
	`tile_height` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`asset_id`, `sheet`),
	FOREIGN KEY (`asset_id`) REFERENCES `brand_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_asset_storyboard_r2_key_unique` ON `brand_asset_storyboard` (`r2_key`);--> statement-breakpoint
CREATE TABLE `brand_asset_transcript` (
	`asset_id` text PRIMARY KEY NOT NULL,
	`model` text NOT NULL,
	`language` text,
	`has_speech` integer NOT NULL,
	`text` text NOT NULL,
	`srt` text DEFAULT '' NOT NULL,
	`segments` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `brand_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `carousel_comment_attachment` (
	`message_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`message_id`, `asset_id`),
	FOREIGN KEY (`message_id`) REFERENCES `carousel_comment_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `brand_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `carousel_comment_attachment_asset_idx` ON `carousel_comment_attachment` (`asset_id`);--> statement-breakpoint
INSERT INTO `brand_asset_kind` (`code`) VALUES ('video'), ('file');
