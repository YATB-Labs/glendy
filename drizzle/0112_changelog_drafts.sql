ALTER TABLE `changelog_entry` ADD `published_at` integer DEFAULT (unixepoch() * 1000);
--> statement-breakpoint
UPDATE `changelog_entry` SET `published_at` = `created_at`;