CREATE TABLE `reply_rate` (
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
ALTER TABLE `reply_event` ADD `wait_until` integer;--> statement-breakpoint
CREATE INDEX `reply_event_dm_state_idx` ON `reply_event` (`dm_state`,`updated_at`);--> statement-breakpoint
CREATE INDEX `reply_event_received_idx` ON `reply_event` (`received_at`);