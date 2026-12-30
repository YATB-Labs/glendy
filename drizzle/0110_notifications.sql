CREATE TABLE `notification_delivery` (
	`batch_id` text NOT NULL,
	`receiver` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`batch_id`, `receiver`)
);
--> statement-breakpoint
CREATE INDEX `notification_delivery_next_idx` ON `notification_delivery` (`next_at`) WHERE "notification_delivery"."next_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `notification_delivery_created_idx` ON `notification_delivery` (`created_at`);--> statement-breakpoint
CREATE TABLE `notification_email` (
	`brand_id` text NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`subject_id` text NOT NULL,
	`enabled` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`brand_id`, `user_id`, `type`, `subject_id`),
	FOREIGN KEY (`type`) REFERENCES `notification_type`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`brand_id`,`user_id`) REFERENCES `brand_member`(`brand_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `notification_event` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`type` text NOT NULL,
	`subject_id` text NOT NULL,
	`item_id` text NOT NULL,
	`batch_id` text,
	`due_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type`) REFERENCES `notification_type`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notification_event_waiting_idx` ON `notification_event` (`due_at`) WHERE "notification_event"."batch_id" IS NULL;--> statement-breakpoint
CREATE INDEX `notification_event_batch_idx` ON `notification_event` (`batch_id`);--> statement-breakpoint
CREATE INDEX `notification_event_brand_idx` ON `notification_event` (`brand_id`);--> statement-breakpoint
CREATE INDEX `notification_event_created_idx` ON `notification_event` (`created_at`);--> statement-breakpoint
CREATE TABLE `notification_type` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `notification_type` (`code`) VALUES ('video_guest_comment'), ('video_access_request');
