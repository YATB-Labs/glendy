CREATE TABLE `carousel_style` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`title` text NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "carousel_style_title_length" CHECK(length(trim("carousel_style"."title")) BETWEEN 1 AND 60),
	CONSTRAINT "carousel_style_instructions_length" CHECK(length("carousel_style"."instructions") <= 4000)
);
--> statement-breakpoint
CREATE INDEX `carousel_style_brand_idx` ON `carousel_style` (`brand_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `carousel_style_image` (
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
	CONSTRAINT "carousel_style_image_type" CHECK("carousel_style_image"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "carousel_style_image_size" CHECK("carousel_style_image"."size_bytes" BETWEEN 1 AND 10485760)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_style_image_r2_key_unique` ON `carousel_style_image` (`r2_key`);--> statement-breakpoint
CREATE INDEX `carousel_style_image_style_idx` ON `carousel_style_image` (`style_id`,`ordinal`);