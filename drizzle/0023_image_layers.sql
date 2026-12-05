-- docs/design/carousel-boards.md, PR 1: a slide's photo became an image layer, so documents saved with Slide.photo no
-- longer parse. The feature is unreleased and Thomas approved wiping carousel data. Deleting the carousels cascades to
-- their revisions, conversations and messages, photo edits and exports. Conversions and their photos stay.
DELETE FROM `carousel`;
