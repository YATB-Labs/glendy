-- The board's freeform canvas (docs/design/carousel-boards.md, PR 6): where the creator put each carousel. Null until
-- they move it, so existing carousels keep their rows and the canvas places them itself.
ALTER TABLE `carousel` ADD `board_x` real;--> statement-breakpoint
ALTER TABLE `carousel` ADD `board_y` real;