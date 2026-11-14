CREATE TABLE `brand` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "brand_name_length" CHECK(length(trim("brand"."name")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_owner_name_unique` ON `brand` (`owner_user_id`,lower("name"));--> statement-breakpoint
CREATE TABLE `referral_source` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `use_case` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
-- 'personal' and 'work' stay until the next migration: code deployed before this one still writes them
-- while the deploy finishes. Rows holding them are mapped to the new values below.
INSERT INTO `use_case` (`code`) VALUES ('creator'), ('manager'), ('exploring'), ('personal'), ('work');--> statement-breakpoint
INSERT INTO `referral_source` (`code`) VALUES ('tiktok'), ('instagram'), ('youtube'), ('x'), ('linkedin'), ('search'), ('friend'), ('podcast_newsletter'), ('other');--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_profile` (
	`user_id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`use_case` text NOT NULL,
	`referral_source` text,
	`referral_detail` text,
	`product_updates` integer DEFAULT false NOT NULL,
	`onboarding_completed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`use_case`) REFERENCES `use_case`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`referral_source`) REFERENCES `referral_source`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_profile`("user_id", "display_name", "use_case", "referral_source", "referral_detail", "product_updates", "onboarding_completed_at", "created_at", "updated_at") SELECT "user_id", "display_name", CASE "use_case" WHEN 'personal' THEN 'creator' WHEN 'work' THEN 'manager' ELSE "use_case" END, NULL, NULL, "product_updates", "onboarding_completed_at", "created_at", "updated_at" FROM `profile`;--> statement-breakpoint
DROP TABLE `profile`;--> statement-breakpoint
ALTER TABLE `__new_profile` RENAME TO `profile`;--> statement-breakpoint
PRAGMA foreign_keys=ON;