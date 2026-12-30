CREATE TABLE `video_share` (
	`video_id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`access` text DEFAULT 'team' NOT NULL,
	`link_role` text DEFAULT 'comment' NOT NULL,
	`off_at` integer,
	`allow_download` integer DEFAULT false NOT NULL,
	`show_earlier_versions` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`access`) REFERENCES `video_share_access`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`link_role`) REFERENCES `video_share_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_share_token_unique` ON `video_share` (`token`);--> statement-breakpoint
CREATE TABLE `video_share_access` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `video_share_person` (
	`video_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`invited_by_user_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`video_id`, `email`),
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `video_share_role`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `video_share_person_email_idx` ON `video_share_person` (`email`);--> statement-breakpoint
CREATE TABLE `video_share_role` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `video_share_access` (`code`) VALUES ('team'), ('invited'), ('link');
--> statement-breakpoint
INSERT INTO `video_share_role` (`code`) VALUES ('view'), ('comment');
