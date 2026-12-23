-- Only untouched starters have identical creation and edit times. Keep their ids,
-- ordering and per-image key suffixes. Edited copies still use the original files.
WITH refreshed(slug, sizes) AS (VALUES
  ('split-dialogue', '[457807, 452174, 454593, 445458, 451329, 448116]'),
  ('editorial-guide', '[436795, 486582, 599733, 435086, 415868, 480393, 584461, 515572]'),
  ('editorial-spotlight', '[456581, 512413, 350443, 450503, 442553, 406159, 437881, 564403, 446106]')
)
UPDATE carousel_style_image AS i
SET r2_key = replace(i.r2_key, '/slide-', '/v2/slide-'),
    size_bytes = json_extract(r.sizes, '$[' || i.ordinal || ']')
FROM carousel_style AS s JOIN refreshed AS r ON r.slug = s.starter_slug
WHERE i.style_id = s.id AND s.created_at = s.updated_at
  AND i.ordinal < json_array_length(r.sizes)
  AND i.r2_key = 'asset:/starter-styles/' || r.slug || '/' || i.file_name || '#' || i.id;
--> statement-breakpoint
-- Remove only the three old closing slides.
DELETE FROM carousel_style_image
WHERE style_id IN (SELECT id FROM carousel_style WHERE created_at = updated_at AND starter_slug IS NOT NULL)
  AND r2_key IN (
    'asset:/starter-styles/split-dialogue/slide-07.jpg#' || id,
    'asset:/starter-styles/editorial-guide/slide-09.jpg#' || id,
    'asset:/starter-styles/editorial-spotlight/slide-10.jpg#' || id
  );
--> statement-breakpoint
UPDATE carousel_style
SET instructions = replace(replace(instructions, char(10) || 'Optional minimal uppercase brand watermark in the top-right corner, ending on a single-panel editorial CTA slide.', ''),
    '(divider, subtitles, watermark, CTA)', '(divider, subtitles)')
WHERE created_at = updated_at AND starter_slug = 'split-dialogue';
--> statement-breakpoint
UPDATE carousel_style
SET instructions = replace(instructions, '; close on a centered CTA slide.', '.')
WHERE created_at = updated_at AND starter_slug = 'editorial-guide';
