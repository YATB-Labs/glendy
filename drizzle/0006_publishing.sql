CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`uploaded_by_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`upload_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`kind`) REFERENCES `media_kind`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `media_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `media_brand_idx` ON `media` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `media_kind` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `publish_job` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`social_account_id` text NOT NULL,
	`platform` text NOT NULL,
	`media_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`caption` text NOT NULL,
	`settings` text NOT NULL,
	`status` text NOT NULL,
	`remote_id` text,
	`platform_post_id` text,
	`permalink` text,
	`error_code` text,
	`platform_error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `publish_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`social_account_id`,`platform`) REFERENCES `social_account`(`id`,`platform`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `publish_job_brand_idx` ON `publish_job` (`brand_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `publish_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `media_kind` (`code`) VALUES ('video'), ('image');--> statement-breakpoint
INSERT INTO `media_status` (`code`) VALUES ('uploading'), ('ready');--> statement-breakpoint
INSERT INTO `publish_status` (`code`) VALUES ('queued'), ('uploading'), ('processing'), ('published'), ('failed'), ('unconfirmed');
