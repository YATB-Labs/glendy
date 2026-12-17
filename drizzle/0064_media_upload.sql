CREATE TABLE `media_upload` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`name` text,
	`expires_at` integer NOT NULL,
	`claimed_at` integer,
	`finalized_at` integer,
	`error_code` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_upload_asset_id_unique` ON `media_upload` (`asset_id`);--> statement-breakpoint
CREATE INDEX `media_upload_created_idx` ON `media_upload` (`created_at`);