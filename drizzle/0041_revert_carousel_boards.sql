-- Reverts the carousel boards work (docs/design/carousel-boards.md, PRs 1 to 12): board, board_source, chat_message,
-- glendy_turn, glendy_task, carousel_slot, carousel_slide and photo go, and video_conversion, carousel_conversation,
-- carousel_message and carousel_photo come back with carousel's conversion_id and doc. Thomas asked for the revert on
-- 2026-12-07, so, as in 0025, carousel data is not carried over: deleting the boards and carousels first cascades to
-- every child row, and the rebuilds below copy only style images, whose source carousel becomes null.
DELETE FROM `board`;--> statement-breakpoint
DELETE FROM `carousel`;--> statement-breakpoint
CREATE TABLE `carousel_conversation` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`title` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`live` text,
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
CREATE TABLE `carousel_photo` (
	`id` text PRIMARY KEY NOT NULL,
	`conversion_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`origin` text NOT NULL,
	`time_ms` integer,
	`from_photo_id` text,
	`edit` text,
	`r2_key` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`conversion_id`) REFERENCES `video_conversion`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`origin`) REFERENCES `photo_origin`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_photo_r2_key_unique` ON `carousel_photo` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_photo_frame_unique` ON `carousel_photo` (`conversion_id`,`time_ms`) WHERE "carousel_photo"."origin" = 'frame';--> statement-breakpoint
CREATE TABLE `conversion_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `conversion_status` (`code`) VALUES ('queued'), ('ready'), ('failed');
--> statement-breakpoint
DELETE FROM `actor_via` WHERE `code` = 'agent';
--> statement-breakpoint
DELETE FROM `photo_origin` WHERE `code` = 'upload';
--> statement-breakpoint
CREATE TABLE `video_conversion` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`post_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_detail` text,
	`message` text,
	`finished_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `conversion_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `video_conversion_brand_idx` ON `video_conversion` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `video_conversion_brand_post_unique` ON `video_conversion` (`brand_id`,`post_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_carousel` (
	`id` text PRIMARY KEY NOT NULL,
	`conversion_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_detail` text,
	`title` text DEFAULT '' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`doc` text,
	`model` text,
	`progress` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`conversion_id`) REFERENCES `video_conversion`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `carousel_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
DROP TABLE `carousel`;--> statement-breakpoint
ALTER TABLE `__new_carousel` RENAME TO `carousel`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `carousel_conversion_idx` ON `carousel` (`conversion_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `carousel_brand_idx` ON `carousel` (`brand_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `__new_carousel_export` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`revision` integer NOT NULL,
	`aspect` text NOT NULL,
	`status` text NOT NULL,
	`error_code` text,
	`zip_r2_key` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `carousel_export_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
DROP TABLE `carousel_export`;--> statement-breakpoint
ALTER TABLE `__new_carousel_export` RENAME TO `carousel_export`;--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_export_revision_unique` ON `carousel_export` (`carousel_id`,`revision`);--> statement-breakpoint
CREATE TABLE `__new_carousel_revision` (
	`carousel_id` text NOT NULL,
	`revision` integer NOT NULL,
	`batch_id` text NOT NULL,
	`actor_via` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`run_id` text,
	`ops` text NOT NULL,
	`inverse` text NOT NULL,
	`undoes` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`carousel_id`, `revision`),
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_via`) REFERENCES `actor_via`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
DROP TABLE `carousel_revision`;--> statement-breakpoint
ALTER TABLE `__new_carousel_revision` RENAME TO `carousel_revision`;--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_revision_batch_unique` ON `carousel_revision` (`carousel_id`,`batch_id`);--> statement-breakpoint
CREATE TABLE `__new_carousel_style_image` (
	`id` text PRIMARY KEY NOT NULL,
	`style_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`r2_key` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`style_id`) REFERENCES `carousel_style`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "carousel_style_image_type" CHECK("__new_carousel_style_image"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "carousel_style_image_size" CHECK("__new_carousel_style_image"."size_bytes" BETWEEN 1 AND 10485760)
);
--> statement-breakpoint
INSERT INTO `__new_carousel_style_image`("id", "style_id", "ordinal", "r2_key", "file_name", "content_type", "size_bytes", "width", "height", "created_at") SELECT "id", "style_id", "ordinal", "r2_key", "file_name", "content_type", "size_bytes", "width", "height", "created_at" FROM `carousel_style_image`;--> statement-breakpoint
DROP TABLE `carousel_style_image`;--> statement-breakpoint
ALTER TABLE `__new_carousel_style_image` RENAME TO `carousel_style_image`;--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_style_image_r2_key_unique` ON `carousel_style_image` (`r2_key`);--> statement-breakpoint
CREATE INDEX `carousel_style_image_style_idx` ON `carousel_style_image` (`style_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `__new_photo_edit` (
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
	FOREIGN KEY (`source_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `photo_edit_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`result_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TABLE `photo_edit`;--> statement-breakpoint
ALTER TABLE `__new_photo_edit` RENAME TO `photo_edit`;--> statement-breakpoint
CREATE UNIQUE INDEX `photo_edit_working_unique` ON `photo_edit` (`carousel_id`,`slide_id`) WHERE "photo_edit"."status" = 'working';--> statement-breakpoint
DROP TABLE `glendy_task_message`;--> statement-breakpoint
DROP TABLE `glendy_task`;--> statement-breakpoint
DROP TABLE `glendy_turn`;--> statement-breakpoint
DROP TABLE `chat_message`;--> statement-breakpoint
DROP TABLE `carousel_slide`;--> statement-breakpoint
DROP TABLE `carousel_slot`;--> statement-breakpoint
DROP TABLE `photo`;--> statement-breakpoint
DROP TABLE `board_source`;--> statement-breakpoint
DROP TABLE `board`;--> statement-breakpoint
DROP TABLE `glendy_task_kind`;--> statement-breakpoint
DROP TABLE `glendy_task_status`;--> statement-breakpoint
DROP TABLE `glendy_turn_status`;--> statement-breakpoint
DROP TABLE `source_kind`;
