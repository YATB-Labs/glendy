CREATE TABLE `storyboard_sheet` (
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
	FOREIGN KEY (`asset_id`) REFERENCES `post_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `storyboard_sheet_r2_key_unique` ON `storyboard_sheet` (`r2_key`);--> statement-breakpoint
CREATE TABLE `video_transcript` (
	`asset_id` text PRIMARY KEY NOT NULL,
	`model` text NOT NULL,
	`language` text,
	`has_speech` integer NOT NULL,
	`text` text NOT NULL,
	`segments` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `post_asset`(`id`) ON UPDATE no action ON DELETE cascade
);
