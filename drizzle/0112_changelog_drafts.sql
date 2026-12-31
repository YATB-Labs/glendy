ALTER TABLE `changelog_entry` ADD `published_at` integer;
--> statement-breakpoint
UPDATE `changelog_entry` SET `published_at` = `created_at`;