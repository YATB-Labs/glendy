CREATE TABLE `carousel_ask` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`request_key` text NOT NULL,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`plan` text,
	`error_code` text,
	`model` text,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `take_request_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `carousel_ask_carousel_idx` ON `carousel_ask` (`carousel_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_ask_key_unique` ON `carousel_ask` (`carousel_id`,`request_key`);--> statement-breakpoint
ALTER TABLE `take_request` ADD `ask_id` text;