ALTER TABLE `carousel_style` ADD `starter_slug` text;--> statement-breakpoint
-- Starter styles seeded before this column know their starter only by their slides' keys, asset:/starter-styles/<slug>/….
UPDATE `carousel_style` SET `starter_slug` = (
	SELECT substr(substr(i.`r2_key`, 23), 1, instr(substr(i.`r2_key`, 23), '/') - 1)
	FROM `carousel_style_image` i
	WHERE i.`style_id` = `carousel_style`.`id` AND i.`r2_key` LIKE 'asset:/starter-styles/%'
	LIMIT 1
);--> statement-breakpoint
CREATE UNIQUE INDEX `carousel_style_brand_starter_unique` ON `carousel_style` (`brand_id`,`starter_slug`);