CREATE TABLE `changelog_entry` (
	`slug` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`date` text NOT NULL,
	`version` text NOT NULL,
	`category` text NOT NULL,
	`summary` text NOT NULL,
	`short_video_url` text,
	`long_video_url` text,
	`pr_numbers` text NOT NULL,
	`in_app` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `changelog_entry_version_unique` ON `changelog_entry` (`version`);