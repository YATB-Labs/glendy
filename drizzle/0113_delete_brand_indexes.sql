CREATE INDEX `carousel_photo_conversion_idx` ON `carousel_photo` (`conversion_id`);--> statement-breakpoint
CREATE INDEX `photo_edit_source_idx` ON `photo_edit` (`source_photo_id`);--> statement-breakpoint
CREATE INDEX `photo_edit_result_idx` ON `photo_edit` (`result_photo_id`);--> statement-breakpoint
CREATE INDEX `photo_edit_carousel_idx` ON `photo_edit` (`carousel_id`);--> statement-breakpoint
CREATE INDEX `publish_job_media_media_idx` ON `publish_job_media` (`media_id`);--> statement-breakpoint
CREATE INDEX `reply_event_rule_idx` ON `reply_event` (`rule_id`);--> statement-breakpoint
CREATE INDEX `reply_rule_connection_idx` ON `reply_rule` (`connection_id`);--> statement-breakpoint
CREATE INDEX `video_comment_moment_draft_idx` ON `video_comment` (`moment_draft_id`);--> statement-breakpoint
CREATE INDEX `video_draft_parent_idx` ON `video_draft` (`parent_draft_id`);