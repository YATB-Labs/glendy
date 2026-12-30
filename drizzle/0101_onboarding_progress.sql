CREATE TABLE `onboarding_progress` (
	`user_id` text PRIMARY KEY NOT NULL,
	`welcome_screen` text,
	`welcome_completed_at` integer,
	`connect_passed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Whoever is partway through onboarding with a brand has seen the connect step, so they resume on the agent step.
INSERT INTO `onboarding_progress` (`user_id`, `connect_passed_at`)
SELECT `profile`.`user_id`, unixepoch() * 1000 FROM `profile`
WHERE `profile`.`onboarding_completed_at` IS NULL
	AND EXISTS (SELECT 1 FROM `brand_member` WHERE `brand_member`.`user_id` = `profile`.`user_id`);
