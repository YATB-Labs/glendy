CREATE TABLE `carousel_question` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`seq` integer NOT NULL,
	`tool_call_id` text NOT NULL,
	`ask_id` text,
	`attempt` integer,
	`intro` text NOT NULL,
	`questions` text NOT NULL,
	`status` text NOT NULL,
	`answers` text,
	`reply` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `question_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `carousel_question_carousel_idx` ON `carousel_question` (`carousel_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `question_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `question_status` (`code`) VALUES ('waiting'), ('answered'), ('replied'), ('skipped'), ('expired');
