-- Hand-edited: drizzle-kit leaves ON DELETE cascade off a foreign key it adds in place, so deleting a lead conversation
-- would fail on its slide threads instead of taking them with it.
ALTER TABLE `carousel_conversation` ADD `parent_id` text REFERENCES carousel_conversation(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `carousel_conversation` ADD `slide_index` integer;
