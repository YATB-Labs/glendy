CREATE TABLE `carousel_style_post` (
	`style_id` text NOT NULL,
	`post_id` text NOT NULL,
	`added_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`style_id`, `post_id`),
	FOREIGN KEY (`style_id`) REFERENCES `carousel_style`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
