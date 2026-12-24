-- Leave edited copies on their existing files. Only the original Scrapbook cover is retired.
DELETE FROM carousel_style_image
WHERE style_id IN (SELECT id FROM carousel_style WHERE starter_slug = 'scrapbook-editorial' AND created_at = updated_at)
  AND r2_key = 'asset:/starter-styles/scrapbook-editorial/slide-01.jpg#' || id;
--> statement-breakpoint
-- Keep image ids and shift Scrapbook slides 2–9 down one position. Match the old path
-- so a retry cannot shift them twice or touch an uploaded image.
WITH refresh(slug, previous, shift, sizes) AS (VALUES
  ('split-dialogue', 'v2/', 0, '[350369, 366327, 359339, 342317, 365125, 373872]'),
  ('editorial-guide', 'v2/', 0, '[342812, 417741, 599733, 436295, 367612, 330568, 584461, 352146]'),
  ('editorial-spotlight', 'v2/', 0, '[327398, 407538, 350443, 450503, 442553, 406159, 437881, 564403, 378848]'),
  ('scrapbook-editorial', '', 1, '[255871, 258034, 259794, 261085, 276042, 290325, 203074, 464572]')
)
UPDATE carousel_style_image AS i
SET ordinal = i.ordinal - r.shift,
    file_name = printf('slide-%02d.jpg', i.ordinal - r.shift + 1),
    r2_key = 'asset:/starter-styles/' || r.slug || '/v3/' || printf('slide-%02d.jpg', i.ordinal - r.shift + 1) || '#' || i.id,
    size_bytes = json_extract(r.sizes, '$[' || (i.ordinal - r.shift) || ']')
FROM carousel_style AS s JOIN refresh AS r ON r.slug = s.starter_slug
WHERE i.style_id = s.id AND s.created_at = s.updated_at
  AND i.ordinal - r.shift BETWEEN 0 AND json_array_length(r.sizes) - 1
  AND i.r2_key = 'asset:/starter-styles/' || r.slug || '/' || r.previous || i.file_name || '#' || i.id;
--> statement-breakpoint
UPDATE carousel_style
SET instructions = replace(instructions,
    'Use expressive dark espresso-brown condensed serif headlines (italic on slide 1, upright on body slides).' || char(10) || 'Slide 1 pairs the large italic headline at the top with a crisp white-outlined centered cutout and subtle accent hearts.',
    'Use upright espresso-brown serif headlines with occasional italic emphasis. Start with the same photo layout as the body slides.')
WHERE starter_slug = 'scrapbook-editorial' AND created_at = updated_at;
