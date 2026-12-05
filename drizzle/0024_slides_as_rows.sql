-- docs/design/carousel-boards.md, PR 2: a carousel's slides become carousel_slot and carousel_slide rows, and
-- carousel.doc goes. Thomas approved wiping carousel data, so no document is carried over. Deleting the carousels cascades
-- to their revisions, conversations and messages, photo edits and exports. Conversions and their photos stay.
DELETE FROM `carousel`;--> statement-breakpoint
CREATE TABLE `carousel_slide` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`content` text NOT NULL,
	`selected` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`carousel_id`,`slot_id`) REFERENCES `carousel_slot`(`carousel_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_slide_selected_unique` ON `carousel_slide` (`carousel_id`,`slot_id`) WHERE "carousel_slide"."selected" = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_slide_carousel_id_unique` ON `carousel_slide` (`carousel_id`,`id`);--> statement-breakpoint
CREATE TABLE `carousel_slot` (
	`carousel_id` text NOT NULL,
	`id` text NOT NULL,
	`position` real NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`carousel_id`, `id`),
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `carousel` ADD `aspect` text DEFAULT '4:5' NOT NULL;--> statement-breakpoint
ALTER TABLE `carousel` DROP COLUMN `doc`;