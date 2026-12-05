ALTER TABLE `social_connection` ADD `replies_subscription_pending` integer;--> statement-breakpoint
INSERT INTO `oauth_return_to` (`code`) VALUES ('replies');
