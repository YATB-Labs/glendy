CREATE TABLE `account_sync` (
	`id` text PRIMARY KEY NOT NULL,
	`social_account_id` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`posts` integer,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`social_account_id`) REFERENCES `social_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trigger`) REFERENCES `sync_trigger`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status`) REFERENCES `sync_status`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `account_sync_account_started_idx` ON `account_sync` (`social_account_id`,`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_sync_running_unique` ON `account_sync` (`social_account_id`) WHERE "account_sync"."status" = 'running';--> statement-breakpoint
CREATE TABLE `sync_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_trigger` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `sync_status` (`code`) VALUES ('running'), ('complete'), ('failed');
--> statement-breakpoint
INSERT OR IGNORE INTO `sync_trigger` (`code`) VALUES ('connect'), ('refresh'), ('cron');
