CREATE TABLE `asset_analysis_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `asset_name_source` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `brand_asset_analysis` (
	`asset_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`model` text,
	`title` text,
	`description` text,
	`tags` text,
	`colors` text,
	`visible_text` text,
	`name_was_descriptive` integer,
	`embedding_model` text,
	`indexed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `brand_asset`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `asset_analysis_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `brand_asset` ADD `name` text;--> statement-breakpoint
ALTER TABLE `brand_asset` ADD `name_source` text REFERENCES asset_name_source(code);--> statement-breakpoint
INSERT INTO `asset_analysis_status` (`code`) VALUES ('queued'), ('working'), ('ready'), ('failed');--> statement-breakpoint
INSERT INTO `asset_name_source` (`code`) VALUES ('generated'), ('user');
