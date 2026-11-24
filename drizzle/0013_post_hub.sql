PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_post` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`social_account_id` text,
	`platform_post_id` text NOT NULL,
	`permalink` text NOT NULL,
	`author_handle` text,
	`media_type` text,
	`surface` text,
	`title` text,
	`caption` text,
	`duration_ms` integer,
	`width` integer,
	`height` integer,
	`embed_url` text,
	`is_ai_generated` integer,
	`posted_at` integer,
	`cover_url` text,
	`cover_url_expires_at` integer,
	`cover_key` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`platform`) REFERENCES `platform`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`media_type`) REFERENCES `post_media_type`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`surface`) REFERENCES `post_surface`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`social_account_id`,`platform`) REFERENCES `social_account`(`id`,`platform`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "post_cover_pair" CHECK(("__new_post"."cover_url" IS NULL) = ("__new_post"."cover_url_expires_at" IS NULL))
);
--> statement-breakpoint
INSERT INTO `__new_post`("id", "platform", "social_account_id", "platform_post_id", "permalink", "author_handle", "media_type", "surface", "title", "caption", "duration_ms", "width", "height", "embed_url", "is_ai_generated", "posted_at", "cover_url", "cover_url_expires_at", "cover_key", "created_at", "updated_at") SELECT p."id", a."platform", p."social_account_id", p."platform_post_id", p."permalink", NULL, p."media_type", p."surface", p."title", p."caption", p."duration_ms", p."width", p."height", p."embed_url", p."is_ai_generated", p."posted_at", p."cover_url", p."cover_url_expires_at", p."cover_key", p."created_at", p."updated_at" FROM `post` p JOIN `social_account` a ON a."id" = p."social_account_id";--> statement-breakpoint
DROP TABLE `post`;--> statement-breakpoint
ALTER TABLE `__new_post` RENAME TO `post`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `post_account_posted_idx` ON `post` (`social_account_id`,`posted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `post_platform_post_unique` ON `post` (`platform`,`platform_post_id`);