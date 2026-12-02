CREATE TABLE `carousel_conversation` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`title` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `carousel_conversation_carousel_idx` ON `carousel_conversation` (`carousel_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `carousel_message` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`seq` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `carousel_conversation`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `message_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_message_seq_unique` ON `carousel_message` (`conversation_id`,`seq`);--> statement-breakpoint
CREATE TABLE `message_role` (
	`code` text PRIMARY KEY NOT NULL
);--> statement-breakpoint
INSERT INTO `message_role` (`code`) VALUES ('user'), ('assistant');
