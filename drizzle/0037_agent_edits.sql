-- Tag and edit (docs/design/carousel-boards.md, PR 7a): Glendy's edit tasks write carousel revisions as the `agent`
-- actor, in the creator's undo stack, each naming the task that wrote it. A plain ADD COLUMN, so existing revisions keep
-- their rows with no task.
ALTER TABLE `carousel_revision` ADD `task_id` text REFERENCES glendy_task(id) ON DELETE SET NULL;--> statement-breakpoint
INSERT INTO `actor_via` (`code`) VALUES ('agent');
