INSERT INTO `reply_target` (`code`) VALUES ('next_post');--> statement-breakpoint
CREATE TABLE `reply_answered` (
	`connection_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`media_id` text NOT NULL,
	`commenter_id` text NOT NULL,
	`received_at` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `comment_id`),
	FOREIGN KEY (`connection_id`) REFERENCES `social_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reply_answered_person_idx` ON `reply_answered` (`connection_id`,`media_id`,`commenter_id`);--> statement-breakpoint
CREATE INDEX `reply_answered_received_idx` ON `reply_answered` (`received_at`);--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `exclude_keywords` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `reply_rule_next_post_unique` ON `reply_rule` (`connection_id`) WHERE "reply_rule"."target" = 'next_post' AND "reply_rule"."trigger" = 'any_comment';