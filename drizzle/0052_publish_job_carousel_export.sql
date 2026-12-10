-- A job links to the carousel export it posts. Jobs from before carry the link only in their media ids: a slide copied
-- from an export is `<export id>-<ordinal>` (exportMediaId in src/server/publish/media.ts), so the first file names the export.
ALTER TABLE `publish_job` ADD `carousel_export_id` text REFERENCES carousel_export(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `publish_job_carousel_export_idx` ON `publish_job` (`carousel_export_id`);--> statement-breakpoint
UPDATE `publish_job` SET `carousel_export_id` = (
	SELECT `e`.`id` FROM `publish_job_media` `m` JOIN `carousel_export` `e` ON substr(`m`.`media_id`, 1, length(`e`.`id`) + 1) = `e`.`id` || '-'
	WHERE `m`.`job_id` = `publish_job`.`id` AND `m`.`ordinal` = 0 AND substr(`m`.`media_id`, length(`e`.`id`) + 2) GLOB '[0-9]*'
);
