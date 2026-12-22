ALTER TABLE `post_metric_snapshot` ADD `instagram_view_count` integer;--> statement-breakpoint
ALTER TABLE `post_metric_snapshot` ADD `instagram_like_count` integer;--> statement-breakpoint
ALTER TABLE `post_metric_snapshot` ADD `instagram_comment_count` integer;--> statement-breakpoint
ALTER TABLE `post_metric_snapshot` ADD `facebook_view_count` integer;--> statement-breakpoint
-- Every Instagram snapshot so far holds Instagram's own counts, so label them as that too.
UPDATE `post_metric_snapshot` SET `instagram_view_count` = `view_count`, `instagram_like_count` = `like_count`, `instagram_comment_count` = `comment_count` WHERE `post_id` IN (SELECT `id` FROM `post` WHERE `platform` = 'instagram');
