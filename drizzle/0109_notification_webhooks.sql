CREATE TABLE `notification_webhook` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`name` text NOT NULL,
	`sealed_url` text NOT NULL,
	`hint` text NOT NULL,
	`failed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notification_webhook_brand_idx` ON `notification_webhook` (`brand_id`);--> statement-breakpoint
CREATE TABLE `notification_webhook_type` (
	`webhook_id` text NOT NULL,
	`type` text NOT NULL,
	PRIMARY KEY(`webhook_id`, `type`),
	FOREIGN KEY (`webhook_id`) REFERENCES `notification_webhook`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type`) REFERENCES `notification_type`(`code`) ON UPDATE no action ON DELETE no action
);
