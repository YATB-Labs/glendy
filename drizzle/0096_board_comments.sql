-- Lets a comment be on the board as a whole: slide_id, x and y may be null. Written by hand, because dropping
-- carousel_comment while its messages reference it would delete them all on D1. So the messages wait in a table with no
-- foreign key, and their own table is made again once the new carousel_comment is in place.
CREATE TABLE `__kept_comment_message` AS SELECT * FROM `carousel_comment_message` ORDER BY rowid;
--> statement-breakpoint
DROP TABLE `carousel_comment_message`;
--> statement-breakpoint
CREATE TABLE `__new_carousel_comment` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text,
	`x` real,
	`y` real,
	`layer_id` text,
	`resolved_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "carousel_comment_position" CHECK(CASE WHEN "slide_id" IS NULL THEN coalesce("x", "y", "layer_id") IS NULL ELSE "x" IS NOT NULL AND "y" IS NOT NULL AND "x" BETWEEN 0 AND 1 AND "y" BETWEEN 0 AND 1 END)
);
--> statement-breakpoint
INSERT INTO `__new_carousel_comment`("id", "carousel_id", "slide_id", "x", "y", "layer_id", "resolved_at", "created_at", "updated_at") SELECT "id", "carousel_id", "slide_id", "x", "y", "layer_id", "resolved_at", "created_at", "updated_at" FROM `carousel_comment` ORDER BY rowid;
--> statement-breakpoint
DROP TABLE `carousel_comment`;
--> statement-breakpoint
ALTER TABLE `__new_carousel_comment` RENAME TO `carousel_comment`;
--> statement-breakpoint
CREATE INDEX `carousel_comment_carousel_idx` ON `carousel_comment` (`carousel_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `carousel_comment_message` (
	`id` text PRIMARY KEY NOT NULL,
	`comment_id` text NOT NULL,
	`body` text NOT NULL,
	`actor_via` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`client_name` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`comment_id`) REFERENCES `carousel_comment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_via`) REFERENCES `actor_via`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `carousel_comment_message`("id", "comment_id", "body", "actor_via", "actor_user_id", "client_name", "created_at", "updated_at") SELECT "id", "comment_id", "body", "actor_via", "actor_user_id", "client_name", "created_at", "updated_at" FROM `__kept_comment_message` ORDER BY rowid;
--> statement-breakpoint
CREATE INDEX `carousel_comment_message_comment_idx` ON `carousel_comment_message` (`comment_id`,`created_at`);
--> statement-breakpoint
DROP TABLE `__kept_comment_message`;
