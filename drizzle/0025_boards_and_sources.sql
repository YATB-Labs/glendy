-- docs/design/carousel-boards.md, PR 3: boards and sources. board, board_source and photo replace video_conversion and
-- carousel_photo, and a carousel belongs to a board. Thomas approved wiping carousel and conversion data, so nothing is
-- carried over. Deleting the carousels and conversions first cascades to every child row (slots, slides, revisions,
-- conversations and messages, photo edits, exports, photos), so the table rebuilds and drops below delete nothing more.
-- check-migrations allows this file for that reason.
DELETE FROM `carousel`;--> statement-breakpoint
DELETE FROM `video_conversion`;--> statement-breakpoint
CREATE TABLE `source_kind` (
	`code` text PRIMARY KEY NOT NULL
);--> statement-breakpoint
INSERT INTO `source_kind` (`code`) VALUES ('post');--> statement-breakpoint
CREATE TABLE `board` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE INDEX `board_brand_idx` ON `board` (`brand_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `board_source` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`kind` text NOT NULL,
	`post_id` text,
	`added_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`kind`) REFERENCES `source_kind`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE UNIQUE INDEX `board_source_post_unique` ON `board_source` (`board_id`,`post_id`) WHERE "board_source"."post_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `board_source_post_idx` ON `board_source` (`post_id`);--> statement-breakpoint
CREATE TABLE `photo` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`origin` text NOT NULL,
	`source_id` text,
	`asset_id` text,
	`time_ms` integer,
	`from_photo_id` text,
	`edit` text,
	`r2_key` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`origin`) REFERENCES `photo_origin`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `board_source`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`asset_id`) REFERENCES `post_asset`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE UNIQUE INDEX `photo_r2_key_unique` ON `photo` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `photo_frame_unique` ON `photo` (`board_id`,`asset_id`,`time_ms`) WHERE "photo"."origin" = 'frame';--> statement-breakpoint
CREATE TABLE `__new_carousel` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_detail` text,
	`title` text DEFAULT '' NOT NULL,
	`aspect` text DEFAULT '4:5' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`model` text,
	`progress` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `carousel_status`(`code`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
DROP TABLE `carousel`;--> statement-breakpoint
ALTER TABLE `__new_carousel` RENAME TO `carousel`;--> statement-breakpoint
CREATE INDEX `carousel_board_idx` ON `carousel` (`board_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `carousel_brand_idx` ON `carousel` (`brand_id`,`updated_at`);--> statement-breakpoint
DROP TABLE `photo_edit`;--> statement-breakpoint
CREATE TABLE `photo_edit` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text NOT NULL,
	`source_photo_id` text NOT NULL,
	`edit` text NOT NULL,
	`status` text NOT NULL,
	`result_photo_id` text,
	`applied` integer DEFAULT false NOT NULL,
	`error_code` text,
	`model` text,
	`attempt` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_photo_id`) REFERENCES `photo`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `photo_edit_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`result_photo_id`) REFERENCES `photo`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`carousel_id`,`slide_id`) REFERENCES `carousel_slide`(`carousel_id`,`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `photo_edit_working_unique` ON `photo_edit` (`carousel_id`,`slide_id`) WHERE "photo_edit"."status" = 'working';--> statement-breakpoint
DROP TABLE `carousel_photo`;--> statement-breakpoint
DROP TABLE `video_conversion`;--> statement-breakpoint
DROP TABLE `conversion_status`;
