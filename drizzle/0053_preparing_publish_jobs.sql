-- A carousel's publish job is `preparing` while the export it posts renders, with the slides it will post in
-- slide_ordinals; the export's last step (or the Post call, if the export was ready first) moves it to `queued`.
ALTER TABLE `publish_job` ADD `slide_ordinals` text;--> statement-breakpoint
INSERT INTO `publish_status` (`code`) VALUES ('preparing');--> statement-breakpoint
-- An export is deleted when its carousel is, or when a failed export is retried. Its preparing jobs end failed
-- (nothing was posted) instead of waiting forever on an export that will never finish.
CREATE TRIGGER `publish_job_preparing_fails_with_its_export` BEFORE DELETE ON `carousel_export`
BEGIN
  UPDATE `publish_job` SET `status` = 'failed', `error_code` = 'render_failed', `updated_at` = unixepoch() * 1000
  WHERE `carousel_export_id` = OLD.`id` AND `status` = 'preparing';
END;
