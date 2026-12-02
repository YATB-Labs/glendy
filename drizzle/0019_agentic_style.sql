-- Hand-written: drizzle-kit rebuilds video_conversion to drop a foreign-key column, and on D1 that drop deletes every
-- carousel. SQLite drops the column in place. A linked style becomes the message it stood for.
ALTER TABLE `video_conversion` ADD `message` text;--> statement-breakpoint
UPDATE `video_conversion` SET `message` = 'Turn this video into an Instagram carousel in my style, ' || (SELECT `title` FROM `carousel_style` WHERE `carousel_style`.`id` = `video_conversion`.`style_id`) || '.' WHERE `style_id` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `video_conversion` DROP COLUMN `style_id`;--> statement-breakpoint
ALTER TABLE `carousel` DROP COLUMN `style`;
