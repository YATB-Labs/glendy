CREATE TABLE `slide_take` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text NOT NULL,
	`request_id` text,
	`parent_take_id` text,
	`ordinal` integer NOT NULL,
	`origin` text NOT NULL,
	`name` text NOT NULL,
	`direction` text,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`slide` text,
	`content_hash` text,
	`error_code` text,
	`model` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`request_id`) REFERENCES `take_request`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`origin`) REFERENCES `take_origin`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `take_status`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "slide_take_original" CHECK(("slide_take"."origin" = 'original') = ("slide_take"."request_id" IS NULL) AND ("slide_take"."request_id" IS NULL) = ("slide_take"."parent_take_id" IS NULL)),
	CONSTRAINT "slide_take_ready" CHECK("slide_take"."status" <> 'ready' OR ("slide_take"."slide" IS NOT NULL AND "slide_take"."content_hash" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `slide_take_slide_idx` ON `slide_take` (`carousel_id`,`slide_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `slide_take_request_idx` ON `slide_take` (`request_id`);--> statement-breakpoint
CREATE TABLE `take_origin` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `take_request` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text NOT NULL,
	`request_key` text NOT NULL,
	`text` text NOT NULL,
	`parent_take_ids` text NOT NULL,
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
CREATE INDEX `take_request_carousel_idx` ON `take_request` (`carousel_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `take_request_key_unique` ON `take_request` (`carousel_id`,`request_key`);--> statement-breakpoint
CREATE TABLE `take_request_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `take_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `take_request_status` (`code`) VALUES ('planning'), ('planned'), ('failed');--> statement-breakpoint
INSERT INTO `take_status` (`code`) VALUES ('writing'), ('ready'), ('failed');--> statement-breakpoint
INSERT INTO `take_origin` (`code`) VALUES ('original'), ('generated');
