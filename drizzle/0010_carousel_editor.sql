CREATE TABLE `actor_via` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `carousel` (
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
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`conversion_id`) REFERENCES `video_conversion`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `carousel_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `carousel_conversion_idx` ON `carousel` (`conversion_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `carousel_brand_idx` ON `carousel` (`brand_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `carousel_export` (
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
CREATE UNIQUE INDEX `carousel_export_revision_unique` ON `carousel_export` (`carousel_id`,`revision`);--> statement-breakpoint
CREATE TABLE `carousel_export_image` (
	`export_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`r2_key` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	PRIMARY KEY(`export_id`, `ordinal`),
	FOREIGN KEY (`export_id`) REFERENCES `carousel_export`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `carousel_export_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE `carousel_revision` (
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
CREATE UNIQUE INDEX `carousel_revision_batch_unique` ON `carousel_revision` (`carousel_id`,`batch_id`);--> statement-breakpoint
CREATE TABLE `carousel_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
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
	FOREIGN KEY (`source_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `photo_edit_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`result_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_edit_working_unique` ON `photo_edit` (`carousel_id`,`slide_id`) WHERE "photo_edit"."status" = 'working';--> statement-breakpoint
CREATE TABLE `photo_edit_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `photo_origin` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `carousel_status` (`code`) VALUES ('generating'), ('draft'), ('failed');--> statement-breakpoint
INSERT INTO `actor_via` (`code`) VALUES ('web'), ('system');--> statement-breakpoint
INSERT INTO `photo_origin` (`code`) VALUES ('frame'), ('edit');--> statement-breakpoint
INSERT INTO `photo_edit_status` (`code`) VALUES ('working'), ('ready'), ('failed'), ('cancelled');--> statement-breakpoint
INSERT INTO `carousel_export_status` (`code`) VALUES ('rendering'), ('ready'), ('failed');