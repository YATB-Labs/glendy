-- The Split-Screen Podcast starter gained two lines. Give them to each brand's copy that still has the original text;
-- a copy the creator edited keeps their words. updated_at stays, so the library's order doesn't change.
UPDATE `carousel_style` SET `instructions` = `instructions` || char(10) || 'Where a base image needs cleanup, use any type of image generation: remove burned-in captions, clean up source video frames, or fix anything else that needs it.' || char(10) || 'Do all decoration as editable layers in the frame where possible (divider, subtitles, watermark, CTA), not inside a generated image.'
WHERE `starter_slug` = 'split-dialogue' AND `instructions` = 'Two equal horizontal frames stacked vertically with a thin crisp white divider between them.
Use warm studio or candid video frames, alternating speakers or two moments of the same point.
Center clean chartreuse/soft lime-yellow sans-serif subtitles near the bottom of each panel with a soft dark drop shadow.
Keep each caption short and conversational (one punchy sentence per panel).
Optional minimal uppercase brand watermark in the top-right corner, ending on a single-panel editorial CTA slide.';
