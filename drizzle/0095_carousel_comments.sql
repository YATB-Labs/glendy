CREATE TABLE `carousel_comment` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`layer_id` text,
	`resolved_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "carousel_comment_position" CHECK("carousel_comment"."x" BETWEEN 0 AND 1 AND "carousel_comment"."y" BETWEEN 0 AND 1)
);
--> statement-breakpoint
CREATE INDEX `carousel_comment_carousel_idx` ON `carousel_comment` (`carousel_id`,`created_at`);--> statement-breakpoint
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
CREATE INDEX `carousel_comment_message_comment_idx` ON `carousel_comment_message` (`comment_id`,`created_at`);