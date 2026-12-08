-- Deletes every person placeholder layer (role "person"). An op that touches one goes from both ops and inverse, so
-- undo and redo keep applying; a revision left with no ops is skipped by the undo stacks.
-- The rewrites wrap values in json() because a JSON value read back from a subquery loses its JSON subtype and would
-- be stored as a quoted string. json_each walks arrays in order, so the layers keep their order.
CREATE TABLE IF NOT EXISTS `person_layer_0047` (`carousel_id` text NOT NULL, `id` text NOT NULL, PRIMARY KEY (`carousel_id`, `id`));
--> statement-breakpoint
-- One statement per column, because D1 rejects a UNION of all six as too many terms in a compound SELECT.
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`id`, json_extract(x.`doc`, t.path || '.id') FROM `carousel` x, json_tree(x.`doc`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`id`, json_extract(x.`progress`, t.path || '.id') FROM `carousel` x, json_tree(x.`progress`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`carousel_id`, json_extract(x.`ops`, t.path || '.id') FROM `carousel_revision` x, json_tree(x.`ops`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`carousel_id`, json_extract(x.`inverse`, t.path || '.id') FROM `carousel_revision` x, json_tree(x.`inverse`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`carousel_id`, json_extract(x.`slide`, t.path || '.id') FROM `slide_take` x, json_tree(x.`slide`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
INSERT OR IGNORE INTO `person_layer_0047` SELECT x.`carousel_id`, json_extract(x.`preview`, t.path || '.id') FROM `slide_take` x, json_tree(x.`preview`) t WHERE t.key = 'role' AND t.atom = 'person';
--> statement-breakpoint
UPDATE `carousel_revision` SET
  `ops` = json((
    SELECT json_group_array(json(CASE WHEN json_type(o.value, '$.slide') IS NULL THEN o.value ELSE json_set(o.value, '$.slide.layers', json((
      SELECT json_group_array(json(l.value)) FROM json_each(o.value, '$.slide.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
    ))) END))
    FROM json_each(`carousel_revision`.`ops`) o
    WHERE NOT EXISTS (
      SELECT 1 FROM `person_layer_0047` p
      WHERE p.`carousel_id` = `carousel_revision`.`carousel_id` AND p.`id` = coalesce(json_extract(o.value, '$.layerId'), json_extract(o.value, '$.layer.id'))
    )
  )),
  `inverse` = json((
    SELECT json_group_array(json(CASE WHEN json_type(o.value, '$.slide') IS NULL THEN o.value ELSE json_set(o.value, '$.slide.layers', json((
      SELECT json_group_array(json(l.value)) FROM json_each(o.value, '$.slide.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
    ))) END))
    FROM json_each(`carousel_revision`.`inverse`) o
    WHERE NOT EXISTS (
      SELECT 1 FROM `person_layer_0047` p
      WHERE p.`carousel_id` = `carousel_revision`.`carousel_id` AND p.`id` = coalesce(json_extract(o.value, '$.layerId'), json_extract(o.value, '$.layer.id'))
    )
  ))
WHERE `carousel_id` IN (SELECT `carousel_id` FROM `person_layer_0047`);
--> statement-breakpoint
UPDATE `carousel` SET `doc` = json_set(`doc`, '$.slides', json((
  SELECT json_group_array(json(json_set(s.value, '$.layers', json((
    SELECT json_group_array(json(l.value)) FROM json_each(s.value, '$.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
  ))))) FROM json_each(`carousel`.`doc`, '$.slides') s
)))
WHERE EXISTS (SELECT 1 FROM json_tree(`carousel`.`doc`) t WHERE t.key = 'role' AND t.atom = 'person');
--> statement-breakpoint
UPDATE `carousel` SET `progress` = json_set(`progress`,
  '$.slides', json((
    SELECT json_group_array(json(json_set(s.value, '$.layers', json((
      SELECT json_group_array(json(l.value)) FROM json_each(s.value, '$.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
    ))))) FROM json_each(`carousel`.`progress`, '$.slides') s
  )),
  '$.building', json((
    SELECT json_group_array(json(json_set(b.value, '$.slide.layers', json((
      SELECT json_group_array(json(l.value)) FROM json_each(b.value, '$.slide.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
    ))))) FROM json_each(`carousel`.`progress`, '$.building') b
  ))
)
WHERE EXISTS (SELECT 1 FROM json_tree(`carousel`.`progress`) t WHERE t.key = 'role' AND t.atom = 'person');
--> statement-breakpoint
UPDATE `slide_take` SET `slide` = json_set(`slide`, '$.layers', json((
  SELECT json_group_array(json(l.value)) FROM json_each(`slide_take`.`slide`, '$.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
)))
WHERE EXISTS (SELECT 1 FROM json_tree(`slide_take`.`slide`) t WHERE t.key = 'role' AND t.atom = 'person');
--> statement-breakpoint
UPDATE `slide_take` SET `preview` = json_set(`preview`, '$.layers', json((
  SELECT json_group_array(json(l.value)) FROM json_each(`slide_take`.`preview`, '$.layers') l WHERE json_extract(l.value, '$.role') IS NOT 'person'
)))
WHERE EXISTS (SELECT 1 FROM json_tree(`slide_take`.`preview`) t WHERE t.key = 'role' AND t.atom = 'person');
--> statement-breakpoint
DROP TABLE `person_layer_0047`;
