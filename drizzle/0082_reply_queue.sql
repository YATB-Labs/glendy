CREATE TABLE `reply_lane` (
	`key` text PRIMARY KEY NOT NULL,
	`retry_at` integer NOT NULL,
	`refusals` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `reply_event` ADD `reply_wait_until` integer;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `dm_wait_until` integer;--> statement-breakpoint
ALTER TABLE `reply_event` ADD `link_wait_until` integer;--> statement-breakpoint
CREATE INDEX `reply_event_dm_queue_idx` ON `reply_event` (`connection_id`,`dm_state`,`received_at`);--> statement-breakpoint
CREATE INDEX `reply_event_link_queue_idx` ON `reply_event` (`connection_id`,`link_state`,`tapped_at`);--> statement-breakpoint
-- Sends counted by the clock hour now count from its last minute, so none stops counting within an hour of going out.
UPDATE `reply_rate` SET `window_start` = `window_start` + 3540000;--> statement-breakpoint
-- A message that hadn't been tried because its public reply was waiting joins its own queue.
UPDATE `reply_event` SET `dm_failure_code` = 'waiting_limit' WHERE `dm_state` = 'none' AND `dm_failure_code` IS NULL AND `reply_state` = 'none' AND `failure_code` IN ('waiting_limit', 'waiting_provider_limit');
