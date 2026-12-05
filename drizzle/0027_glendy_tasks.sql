-- Glendy's tasks (docs/design/carousel-boards.md, PR 5): a turn's create_carousel calls start tasks, each drafting its
-- own carousel with its own chat. A turn no longer drafts a carousel itself, so glendy_turn is rebuilt without
-- carousel_id first, while no table references it yet; glendy_task, the first that does, is created after. Turns keep
-- their rows; the carousels they drafted keep theirs, without a link to the turn. A turn or draft under way when this
-- runs was started by the old code, which the new code can't finish, so each fails and can be run again.
CREATE TABLE `glendy_task_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `glendy_task_kind` (`code`) VALUES ('create'), ('edit'), ('vary');--> statement-breakpoint
CREATE TABLE `glendy_task_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `glendy_task_status` (`code`) VALUES ('queued'), ('running'), ('done'), ('failed');--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_glendy_turn` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`trigger_message_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`live` text,
	`error_code` text,
	`error_detail` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trigger_message_id`) REFERENCES `chat_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `glendy_turn_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_glendy_turn`("id", "board_id", "trigger_message_id", "status", "attempt", "live", "error_code", "error_detail", "created_at", "finished_at") SELECT "id", "board_id", "trigger_message_id", "status", "attempt", "live", "error_code", "error_detail", "created_at", "finished_at" FROM `glendy_turn`;--> statement-breakpoint
DROP TABLE `glendy_turn`;--> statement-breakpoint
ALTER TABLE `__new_glendy_turn` RENAME TO `glendy_turn`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_turn_trigger_message_id_unique` ON `glendy_turn` (`trigger_message_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_turn_active_unique` ON `glendy_turn` (`board_id`) WHERE "glendy_turn"."status" IN ('queued', 'waiting_for_sources', 'running');--> statement-breakpoint
CREATE INDEX `glendy_turn_board_idx` ON `glendy_turn` (`board_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `glendy_task` (
	`id` text PRIMARY KEY NOT NULL,
	`turn_id` text NOT NULL,
	`board_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`carousel_id` text,
	`input` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`live` text,
	`error_code` text,
	`error_detail` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`turn_id`) REFERENCES `glendy_turn`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`kind`) REFERENCES `glendy_task_kind`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`status`) REFERENCES `glendy_task_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `glendy_task_board_idx` ON `glendy_task` (`board_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `glendy_task_carousel_idx` ON `glendy_task` (`carousel_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_task_turn_key_unique` ON `glendy_task` (`turn_id`,`key`);--> statement-breakpoint
CREATE TABLE `glendy_task_message` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`seq` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `glendy_task`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `message_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_task_message_seq_unique` ON `glendy_task_message` (`task_id`,`seq`);--> statement-breakpoint
UPDATE `glendy_turn` SET `status` = 'failed', `error_code` = 'unknown', `error_detail` = 'stopped by the move to tasks', `live` = NULL, `finished_at` = unixepoch() * 1000 WHERE `status` IN ('queued', 'waiting_for_sources', 'running');--> statement-breakpoint
UPDATE `carousel` SET `status` = 'failed', `error_code` = 'unknown', `error_detail` = 'stopped by the move to tasks', `progress` = NULL WHERE `status` = 'generating';
