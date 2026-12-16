CREATE TABLE `mcp_oauth_client` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`redirect_uris` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mcp_oauth_code` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`scope` text NOT NULL,
	`resource` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `mcp_oauth_client`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mcp_oauth_code_expires_idx` ON `mcp_oauth_code` (`expires_at`);--> statement-breakpoint
CREATE TABLE `mcp_oauth_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`redirect_host` text NOT NULL,
	`scope` text NOT NULL,
	`resource` text NOT NULL,
	`access_token_hash` text NOT NULL,
	`access_expires_at` integer NOT NULL,
	`refresh_token_hash` text NOT NULL,
	`previous_refresh_hash` text,
	`refresh_expires_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `mcp_oauth_client`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_oauth_grant_access_token_hash_unique` ON `mcp_oauth_grant` (`access_token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_oauth_grant_refresh_token_hash_unique` ON `mcp_oauth_grant` (`refresh_token_hash`);--> statement-breakpoint
CREATE INDEX `mcp_oauth_grant_user_idx` ON `mcp_oauth_grant` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `mcp_oauth_grant_prev_rt_idx` ON `mcp_oauth_grant` (`previous_refresh_hash`);--> statement-breakpoint
INSERT OR IGNORE INTO `actor_via` (`code`) VALUES ('mcp');