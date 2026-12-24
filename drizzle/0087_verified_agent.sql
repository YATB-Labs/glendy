ALTER TABLE `mcp_oauth_grant` ADD `verified_at` integer;--> statement-breakpoint
-- An agent used before verify_connection existed has already shown that it works.
UPDATE `mcp_oauth_grant` SET `verified_at` = `last_used_at` WHERE `last_used_at` IS NOT NULL;
