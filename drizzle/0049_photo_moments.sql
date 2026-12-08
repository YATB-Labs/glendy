-- A video moment belongs to the photo (carousel_photo.time_ms), not to a slide (docs/design/carousel-editor.md, "Photo
-- layers"). Slides lose their own photo, and photo layers their copy of the moment. Glendy is unreleased, so slide
-- photos are deleted rather than turned into layers, with their Remove captions edits and the undo steps that set
-- them (a revision left with no ops is skipped by the undo stacks). Values are wrapped in json() so they stay JSON.
UPDATE `carousel` SET `doc` = json_set(`doc`, '$.slides', json((SELECT json_group_array(json(json_remove(json_set(s.value, '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(s.value, '$.layers') l))), '$.photo'))) FROM json_each(`carousel`.`doc`, '$.slides') s)))
WHERE `doc` IS NOT NULL;
--> statement-breakpoint
UPDATE `carousel` SET `progress` = json_set(`progress`, '$.slides', json((SELECT json_group_array(json(json_remove(json_set(s.value, '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(s.value, '$.layers') l))), '$.photo'))) FROM json_each(`carousel`.`progress`, '$.slides') s)))
WHERE json_type(`progress`, '$.slides') = 'array';
--> statement-breakpoint
UPDATE `carousel` SET `progress` = json_set(`progress`, '$.building', json((
  SELECT json_group_array(json(json_set(b.value, '$.slide', json(json_remove(json_set(json_extract(b.value, '$.slide'), '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(json_extract(b.value, '$.slide'), '$.layers') l))), '$.photo'))))) FROM json_each(`carousel`.`progress`, '$.building') b
)))
WHERE json_type(`progress`, '$.building') = 'array';
--> statement-breakpoint
UPDATE `carousel_revision` SET `ops` = json((
    SELECT json_group_array(json(CASE WHEN json_type(o.value, '$.slide') IS NULL THEN json_remove(o.value, '$.layer.timeMs', '$.patch.timeMs')
      ELSE json_set(o.value, '$.slide', json(json_remove(json_set(json_extract(o.value, '$.slide'), '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(json_extract(o.value, '$.slide'), '$.layers') l))), '$.photo'))) END))
    FROM json_each(`carousel_revision`.`ops`) o
    WHERE json_extract(o.value, '$.op') NOT IN ('slide.setPhoto', 'slide.setCrop')
  )),
  `inverse` = json((
    SELECT json_group_array(json(CASE WHEN json_type(o.value, '$.slide') IS NULL THEN json_remove(o.value, '$.layer.timeMs', '$.patch.timeMs')
      ELSE json_set(o.value, '$.slide', json(json_remove(json_set(json_extract(o.value, '$.slide'), '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(json_extract(o.value, '$.slide'), '$.layers') l))), '$.photo'))) END))
    FROM json_each(`carousel_revision`.`inverse`) o
    WHERE json_extract(o.value, '$.op') NOT IN ('slide.setPhoto', 'slide.setCrop')
  ));
--> statement-breakpoint
UPDATE `slide_take` SET `slide` = json(json_remove(json_set(`slide_take`.`slide`, '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(`slide_take`.`slide`, '$.layers') l))), '$.photo')) WHERE `slide` IS NOT NULL;
--> statement-breakpoint
UPDATE `slide_take` SET `preview` = json(json_remove(json_set(`slide_take`.`preview`, '$.layers', json((SELECT json_group_array(json(json_remove(l.value, '$.timeMs'))) FROM json_each(`slide_take`.`preview`, '$.layers') l))), '$.photo')) WHERE `preview` IS NOT NULL;
--> statement-breakpoint
-- Every edit was of a slide photo, now deleted. With no rows left, the table is made again with layer_id.
DROP TABLE `photo_edit`;
--> statement-breakpoint
CREATE TABLE `photo_edit` (
	`id` text PRIMARY KEY NOT NULL,
	`carousel_id` text NOT NULL,
	`slide_id` text NOT NULL,
	`layer_id` text NOT NULL,
	`source_photo_id` text NOT NULL,
	`edit` text NOT NULL,
	`status` text NOT NULL,
	`result_photo_id` text,
	`applied` integer DEFAULT false NOT NULL,
	`error_code` text,
	`model` text,
	`attempt` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`carousel_id`) REFERENCES `carousel`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `photo_edit_status`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`result_photo_id`) REFERENCES `carousel_photo`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_edit_working_unique` ON `photo_edit` (`carousel_id`,`layer_id`) WHERE "photo_edit"."status" = 'working';
