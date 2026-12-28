CREATE TABLE `video` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `video_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_brand_slug_unique` ON `video` (`brand_id`,`slug`);--> statement-breakpoint
CREATE INDEX `video_brand_updated_idx` ON `video` (`brand_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `video_asset` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`status` text NOT NULL,
	`object_key` text NOT NULL,
	`upload_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`kind` text NOT NULL,
	`notes` text,
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `media_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`kind`) REFERENCES `video_asset_kind`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `video_asset_video_idx` ON `video_asset` (`video_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `video_asset_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `video_draft` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`status` text NOT NULL,
	`object_key` text NOT NULL,
	`upload_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`version_number` integer,
	`title` text,
	`change_note` text,
	`parent_draft_id` text,
	`branch_name` text,
	`poster_key` text,
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `media_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_draft_id`) REFERENCES `video_draft`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_draft_version_unique` ON `video_draft` (`video_id`,`version_number`);--> statement-breakpoint
CREATE TABLE `video_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `video_status` (`code`) VALUES ('active'), ('archived');
--> statement-breakpoint
INSERT INTO `video_asset_kind` (`code`) VALUES ('raw_footage'), ('audio'), ('image'), ('document'), ('other');
