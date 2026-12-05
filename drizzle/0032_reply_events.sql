CREATE TABLE `reply_event` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`media_id` text NOT NULL,
	`commenter_id` text NOT NULL,
	`commenter_username` text,
	`comment_text` text NOT NULL,
	`received_at` integer NOT NULL,
	`reply_state` text NOT NULL,
	`reply_comment_id` text,
	`failure_code` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `social_connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rule_id`) REFERENCES `reply_rule`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reply_state`) REFERENCES `reply_send_state`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `reply_event_brand_time_idx` ON `reply_event` (`brand_id`,`received_at`);--> statement-breakpoint
CREATE INDEX `reply_event_reply_state_idx` ON `reply_event` (`reply_state`,`updated_at`);--> statement-breakpoint
CREATE INDEX `reply_event_reply_comment_idx` ON `reply_event` (`connection_id`,`reply_comment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `reply_event_comment_unique` ON `reply_event` (`connection_id`,`comment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `reply_event_person_unique` ON `reply_event` (`connection_id`,`media_id`,`commenter_id`);--> statement-breakpoint
CREATE TABLE `reply_send_state` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `reply_send_state` (`code`) VALUES ('none'), ('calling'), ('sent'), ('failed'), ('uncertain');
