# Slide comments

`npm run verify:slide-comments` starts its own `vite dev` on port 3195 (`VERIFY_PORT`), with the fakes on the four ports after it, on a fresh local state. It needs installed Chrome. `VERIFY_SHOTS=<dir>` saves screenshots.

## Sub-features

- Operations in `src/server/carousel/comments.ts`. Comments live beside the document, not in it, so undo and export never touch them.
- A comment is on a slide or on the board as a whole. A board comment has no slide, place or layer (`WHOLE_BOARD` in `src/lib/slide-comments.ts`). The input schema and a CHECK in D1 refuse anything in between.
- `use-slide-comments.ts` holds the editor's state: what the server has, the changes on top of it (`comment-threads.ts`) and what is open. `slide-comments.tsx` has the views.
- Pins sit over the board and keep their size at every zoom. Blue waits for the agent, white has its answer. They are dots on the slide being edited.
- A board comment starts from **Comment on the board** in the Comment tool's hint. It has no pin: it is first in the panel, and a **Board** marker in the board's corner opens it.
- A message takes any number of files of any type. Each file is an upload in the brand's library (`src/server/library/files.ts`), and `carousel_comment_attachment` links it to the message. A file uploads first, in parts, under an id the client chose, and joins the message sent with that id in `uploadIds`. The server keeps the parts' etags beside the object, so a browser and an agent's shell upload the same way. Send waits for the uploads.
- `comment-files.tsx` has the files in the box and on a sent message, which open in `FileViewer`. A message can be files alone.
- A file is served with `INERT_FILE`, so a page or SVG someone attached can't run as the app. Deleting a message or the carousel keeps its files in Uploads. Deleting an upload takes it off every comment.
- Sending a file starts the library's analysis, so a video gets its transcript and storyboard (`docs/design/media-library.md`).
- On desktop the panel takes the inspector's place. Below 1280px it covers an open tool panel, as the inspector does. A phone has a drawer, and the Final Carousel strip and the dock make room for it.
- A delete is sent when its toast ends, when another delete starts or when the editor closes. Undo cancels it.
- A failed comment, reply or edit goes back into its box with the same id, so sending it again can't make a second one.
- Any change on the server nudges every open board (`onComments` in `use-carousel-live.ts`), which reads the comments again.

## What it checks

- The tool: C, the hint, the pin and the layer's outline under the mouse, a click beside the slides that adds nothing, and a drag that pans.
- A comment by mouse, by keyboard on a focused slide, and on a board frame, each on the right slide and place in D1.
- A comment on the board as a whole, from the hint: no slide, place or layer in D1 and no new pin. It gets a reply, an agent's answer, Resolve, Undo and a delete, and the marker opens it with the panel closed.
- Replies, an edit saved and one cancelled, a reply deleted and undone, and one deleted for good.
- A reload, and the threads in the order of the slides.
- The panel and the inspector replace each other, the slide stays where it was, and Delete on a pin doesn't delete the slide.
- Resolve, Undo, Show resolved and Reopen. A deleted slide takes its pin, and undo brings both back.
- With the network cut, a reply goes back into its box, and sending it again saves it once. Two new comments that fail together both keep their words.
- Files picked with the paperclip, pasted and dropped on the panel: a picture, text, a PDF, a 26 MB file in two parts, each stored byte for byte. Send waits for them, one is removed, a failed one is tried again, and they open full screen and download. A message of files alone sends.
- The attached files in Uploads, on the page and in the editor's panel, each with its own kind of tile. The video's detail has its length, transcript and storyboard. Clicking a video or a file in the panel opens it and never puts it on a slide. Deleting the comment leaves its files there.
- An agent's file on its reply shows without a reload.
- An agent's reply shows without a reload and leaves unsent words alone. The agent sends it with `reply_to_slide_comments`.
- The prompt dialog without and with a connected agent.
- At 1100px the panel covers the tool panel. In Arabic it is on the left.
- On a phone, a pin shows above the drawer, sending closes it and puts the board back, and Resolve offers Undo. A board comment goes the same way, opened from the marker, and its reply takes a file.

`src/components/carousel-editor/comment-threads.test.ts` covers the merge of unsent changes with the server's comments, and `workspace-fit.test.ts` where the board pans to. The operations are tested beside `src/server/carousel/comments.ts`, and `src/server/db/schema.test.ts` runs migration 0096 over existing comments: it rebuilds both tables and must keep every row.
