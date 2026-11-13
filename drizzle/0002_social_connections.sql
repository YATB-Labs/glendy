CREATE TABLE `connection_status` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `connection_token` (
	`connection_id` text PRIMARY KEY NOT NULL,
	`access_token` text NOT NULL,
	`access_expires_at` integer,
	`refresh_token` text,
	`refresh_expires_at` integer,
	`issued_at` integer NOT NULL,
	`refresh_lease_until` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `social_connection`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "connection_token_refresh_pair" CHECK(("connection_token"."refresh_token" IS NULL) = ("connection_token"."refresh_expires_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `oauth_return_to` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_state` (
	`state` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`platform` text NOT NULL,
	`return_to` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`platform`) REFERENCES `platform`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`return_to`) REFERENCES `oauth_return_to`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `platform` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `social_account` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`platform_account_id` text NOT NULL,
	`app_user_id` text,
	`handle` text,
	`display_name` text,
	`avatar_url` text,
	`follower_count` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`platform`) REFERENCES `platform`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `social_account_app_user_idx` ON `social_account` (`platform`,`app_user_id`) WHERE "social_account"."app_user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `social_account_platform_account_unique` ON `social_account` (`platform`,`platform_account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `social_account_id_platform_unique` ON `social_account` (`id`,`platform`);--> statement-breakpoint
CREATE TABLE `social_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`social_account_id` text NOT NULL,
	`platform` text NOT NULL,
	`status` text NOT NULL,
	`scopes` text NOT NULL,
	`connected_by_user_id` text NOT NULL,
	`status_changed_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `connection_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`connected_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`social_account_id`,`platform`) REFERENCES `social_account`(`id`,`platform`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `social_connection_brand_account_live` ON `social_connection` (`brand_id`,`social_account_id`) WHERE "social_connection"."status" <> 'disconnected';--> statement-breakpoint
CREATE INDEX `social_connection_account_idx` ON `social_connection` (`social_account_id`,`status`);--> statement-breakpoint
INSERT INTO `platform` (`code`) VALUES ('tiktok'), ('instagram'), ('facebook');--> statement-breakpoint
INSERT INTO `connection_status` (`code`) VALUES ('active'), ('needs_reauth'), ('revoked'), ('disconnected');--> statement-breakpoint
INSERT INTO `oauth_return_to` (`code`) VALUES ('onboarding'), ('app'), ('settings');--> statement-breakpoint
-- Tokens exist only while their connection is active.
CREATE TRIGGER `connection_token_requires_active` BEFORE INSERT ON `connection_token`
WHEN (SELECT `status` FROM `social_connection` WHERE `id` = NEW.`connection_id`) IS NOT 'active'
BEGIN
  SELECT RAISE(ABORT, 'connection_token requires an active connection');
END;--> statement-breakpoint
CREATE TRIGGER `connection_token_drop_on_inactive` AFTER UPDATE OF `status` ON `social_connection`
WHEN NEW.`status` <> 'active'
BEGIN
  DELETE FROM `connection_token` WHERE `connection_id` = NEW.`id`;
END;--> statement-breakpoint
-- Retire the use cases renamed in 0001, now that no deployed code writes them.
UPDATE `profile` SET `use_case` = CASE `use_case` WHEN 'personal' THEN 'creator' WHEN 'work' THEN 'manager' END
WHERE `use_case` IN ('personal', 'work');--> statement-breakpoint
DELETE FROM `use_case` WHERE `code` IN ('personal', 'work');
