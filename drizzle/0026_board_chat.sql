-- Board chat (docs/design/carousel-boards.md, PR 4): one chat per board and Glendy's turns replace each carousel's
-- conversations. Thomas approved wiping carousel data for boards, so every board goes first, with everything under it,
-- and every carousel left has the turn that drafted it. Then the old conversation tables go, child first.
DELETE FROM `board`;--> statement-breakpoint
DROP TABLE `carousel_message`;--> statement-breakpoint
DROP TABLE `carousel_conversation`;--> statement-breakpoint
CREATE TABLE `glendy_turn_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `glendy_turn_status` (`code`) VALUES ('queued'), ('waiting_for_sources'), ('running'), ('done'), ('failed');--> statement-breakpoint
CREATE TABLE `chat_message` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`seq` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`refs` text,
	`turn_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `message_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `chat_message_turn_idx` ON `chat_message` (`turn_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `chat_message_seq_unique` ON `chat_message` (`board_id`,`seq`);--> statement-breakpoint
CREATE TABLE `glendy_turn` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`trigger_message_id` text NOT NULL,
	`carousel_id` text,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`live` text,
	`error_code` text,
	`error_detail` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trigger_message_id`) REFERENCES `chat_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`status`) REFERENCES `glendy_turn_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_turn_trigger_message_id_unique` ON `glendy_turn` (`trigger_message_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `glendy_turn_active_unique` ON `glendy_turn` (`board_id`) WHERE "glendy_turn"."status" IN ('queued', 'waiting_for_sources', 'running');--> statement-breakpoint
CREATE INDEX `glendy_turn_board_idx` ON `glendy_turn` (`board_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `glendy_turn_carousel_idx` ON `glendy_turn` (`carousel_id`);
