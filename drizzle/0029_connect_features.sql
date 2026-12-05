CREATE TABLE `connect_feature` (
	`code` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_state_feature` (
	`state` text NOT NULL,
	`feature` text NOT NULL,
	PRIMARY KEY(`state`, `feature`),
	FOREIGN KEY (`state`) REFERENCES `oauth_state`(`state`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`feature`) REFERENCES `connect_feature`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `social_connection_feature` (
	`connection_id` text NOT NULL,
	`feature` text NOT NULL,
	PRIMARY KEY(`connection_id`, `feature`),
	FOREIGN KEY (`connection_id`) REFERENCES `social_connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`feature`) REFERENCES `connect_feature`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `connect_feature` (`code`) VALUES ('view'), ('publish'), ('replies');
