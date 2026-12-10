CREATE TABLE `carousel_style_carousel` (
	`style_id` text NOT NULL,
	`carousel_id` text NOT NULL,
	`revision` integer NOT NULL,
	`slide_ordinals` text,
	`added_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`style_id`, `carousel_id`),
	FOREIGN KEY (`style_id`) REFERENCES `carousel_style`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `carousel_style_carousel_carousel_idx` ON `carousel_style_carousel` (`carousel_id`);