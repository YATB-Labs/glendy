CREATE TABLE `script_breakdown` (
	`source_id` text PRIMARY KEY NOT NULL,
	`prompt_version` text NOT NULL,
	`model` text,
	`attempts` integer,
	`status` text NOT NULL,
	`content` text,
	`error` text,
	`started_at` integer,
	`completed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `script_source`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `script_breakdown_status`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "script_breakdown_content_complete" CHECK(("script_breakdown"."content" IS NULL) = ("script_breakdown"."completed_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `script_breakdown_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `script_chat` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`title` text,
	`title_source` text DEFAULT 'default' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `script_workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`title_source`) REFERENCES `script_name_source`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "script_chat_title_length" CHECK(length(trim("script_chat"."title")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE INDEX `script_chat_workspace_updated_idx` ON `script_chat` (`workspace_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `script_chat_workspace_created_idx` ON `script_chat` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `script_message` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`role` text NOT NULL,
	`parts` text NOT NULL,
	`sequence` integer NOT NULL,
	`model` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `script_chat`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role`) REFERENCES `script_message_role`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `script_message_chat_sequence_unique` ON `script_message` (`chat_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `script_message_role` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `script_name_source` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `script_piece` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`source_id` text NOT NULL,
	`added_by_user_id` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `script_workspace`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `script_source`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `script_piece_workspace_position_idx` ON `script_piece` (`workspace_id`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `script_piece_workspace_source_unique` ON `script_piece` (`workspace_id`,`source_id`);--> statement-breakpoint
CREATE TABLE `script_source` (
	`id` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`post_id` text,
	`media_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`error_code` text,
	`error_detail` text,
	`ready_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`origin`) REFERENCES `script_source_origin`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `script_source_status`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "script_source_one_subject" CHECK(("script_source"."post_id" IS NULL) <> ("script_source"."media_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `script_source_post_id_unique` ON `script_source` (`post_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `script_source_media_id_unique` ON `script_source` (`media_id`);--> statement-breakpoint
CREATE TABLE `script_source_origin` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `script_source_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `script_workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`name` text,
	`name_source` text DEFAULT 'default' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`name_source`) REFERENCES `script_name_source`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "script_workspace_name_length" CHECK(length(trim("script_workspace"."name")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE INDEX `script_workspace_brand_updated_idx` ON `script_workspace` (`brand_id`,`updated_at`);--> statement-breakpoint
INSERT INTO `script_name_source` (`code`) VALUES ('default'), ('auto'), ('user');--> statement-breakpoint
INSERT INTO `script_source_origin` (`code`) VALUES ('link'), ('upload');--> statement-breakpoint
INSERT INTO `script_source_status` (`code`) VALUES ('queued'), ('processing'), ('breaking_down'), ('ready'), ('failed');--> statement-breakpoint
INSERT INTO `script_breakdown_status` (`code`) VALUES ('running'), ('complete'), ('failed');--> statement-breakpoint
INSERT INTO `script_message_role` (`code`) VALUES ('user'), ('assistant');
