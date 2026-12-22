DROP INDEX `reply_event_person_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `reply_event_person_rule_unique` ON `reply_event` (`connection_id`,`media_id`,`commenter_id`,`rule_id`);--> statement-breakpoint
DROP INDEX `reply_rule_post_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `reply_rule_post_unique` ON `reply_rule` (`connection_id`,`media_id`) WHERE "reply_rule"."target" = 'post' AND "reply_rule"."trigger" = 'any_comment';