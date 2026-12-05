ALTER TABLE `reply_event` ADD `tapped_at` integer;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `postback_sender_id` text;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `link_state` text REFERENCES reply_send_state(code);--> statement-breakpoint
ALTER TABLE `reply_event` ADD `link_message_id` text;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `link_failure_code` text;--> statement-breakpoint
CREATE INDEX `reply_event_link_state_idx` ON `reply_event` (`link_state`,`updated_at`);--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `dm_button_label` text;--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `link_dm_text` text;--> statement-breakpoint
ALTER TABLE `reply_rule` ADD `link_button_label` text;--> statement-breakpoint
INSERT INTO `reply_dm_mode` (`code`) VALUES ('button');