ALTER TABLE `reply_event` ADD `dm_state` text REFERENCES reply_send_state(code);--> statement-breakpoint
ALTER TABLE `reply_event` ADD `dm_message_id` text;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `dm_recipient_id` text;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `dm_failure_code` text;--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `dm_text` text;--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `link_url` text;--> statement-breakpoint
INSERT INTO `reply_send_state` (`code`) VALUES ('skipped');
