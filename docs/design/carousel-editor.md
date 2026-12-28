# Carousel editor

Phase 1 of [video to carousel](video-to-carousel.md) prepares a creator's video: Glendy downloads it, transcribes it, and draws one storyboard frame per second. Phase 2 turns that prepared video into a carousel the creator downloads. Glendy writes a first draft on its own, the way a designer would: it finds and studies the style the creator names, plans a story from what the video says, then builds each slide entirely in code (HTML, CSS and SVG layers for backgrounds, headlines, app screens, charts, icons and badges), renders it, looks at it and fixes it. A spot where a photo of the creator belongs is a typed placeholder layer for now. The editor opens on that draft. The creator edits it by hand on a Canva-style infinite canvas, on desktop or phone: they add photos from the video or their uploads, move a photo from the video to a better moment, remove captions burned into it, add, remove and reorder slides, and add and restyle as many text boxes as they like. Then they download the slides as JPEGs.

Every edit is a typed operation on one document. The editor, a future MCP server and Glendy's built-in agent all send the same operations. So when agentic editing arrives later, an agent can do anything a person can, and a person can undo anything an agent did.

- Design canvas: [Glendy carousel editor](https://claude.ai/artifact/1FQ2ijP162DediygLCYgi1), the editor at desktop and 390px phone sizes.
- Design canvas: [Slide photo cleanup](https://claude.ai/artifact/5AeXAsHdK5jcicrzXspZtP), Remove captions in the panel (screens F1 to F6) and the directions it replaced.

## Scope

| | v1 | Later |
| --- | --- | --- |
| Draft | Generated from the video when it is prepped by a tool-using agent (Claude Haiku 5.5): an outline, then each slide written as html layers with no photo, rendered and checked, shown live while it works, and saved as the carousel's first conversation | Instructions for the draft (tone, slide count, hook style), per-platform slide limits (TikTok allows 35), photos of the creator or of a generated person |
| Versions | Duplicate a draft or copy it at another aspect ratio (4:5, 1:1, 9:16, 16:9) from the title menu or agent tools; `/carousels` links to each version under its conversion | Side-by-side compare, guidance for a new version ("shorter", "for founders") |
| Slides | Add, duplicate, delete, reorder. Photo layers from any moment of the video or from Uploads, zoom, **Remove captions** on a photo from the video on request | Generate a photo, other AI photo edits, slide templates, blank color slides |
| Layers | Any number of text boxes in TikTok Sans with an outline or a pill, rectangles, circles, and the html layers Glendy draws (move, resize, turn, crop a photo, opacity, order, delete) | More fonts and brand fonts, stickers, uploaded images (a logo), lines and arrows |
| Editing | An infinite canvas with every slide on it, pan and zoom, move, resize, snapping, layer order, copy and paste between slides, undo and redo, keyboard shortcuts. The same tools on phones | Multi-select (and styling several texts at once), brand kit, contrast warnings, history panel |
| Export | JPEGs at 4:5, 1:1, 9:16 (1080 wide) or 16:9 (1920 × 1080), downloaded as a zip | Video slides, PDF |
| Publish | Share's Post tab posts the pick to connected accounts: Instagram carousels, Facebook Page multi-photo posts and TikTok photo posts | Scheduling |
| Agents | Every operation exists headless, with an MCP-ready schema. The draft's progress and its conversation are readable while it is written | Agentic editing in new conversations, MCP server, a composer in Glendy's panel |

## From a prepared video to a draft

### Generation starts on its own

The creator picked a video to get a carousel, so the first thing they see is one. `convertPost` saves the conversion's first carousel at Convert, `generating` with its draft conversation opened on the creator's request, and Convert opens its editor at once. When the conversion reaches `ready`, the `CONVERT` Workflow's last step starts that carousel's `CAROUSEL` Workflow, or calls `generateCarousel` when no carousel is left. The editor's loading screen covers the whole wait: the video's prep steps first (Grabbing the video and its cover, Listening for what you said, Watching it second by second), then the draft.

### How the draft is written

`generateCarousel` starts a `CAROUSEL` Workflow, which runs Glendy as a tool-using agent: Claude Haiku 5.5 decides each next step from what it has done so far, until it calls `finish` or reaches a limit. There is no fixed format and no forced video frame. Every element of a slide is code. Real photos of the creator, or of a generated person, are a later workstream.

- **Model.** Claude Haiku 5.5 (`DRAFT_MODEL = 'claude-haiku-5-5'` in `src/server/carousel/ai.ts`, one constant so it can be compared with `claude-sonnet-5-5`) through Cloudflare AI Gateway, called with TanStack AI's `chat()` and its Anthropic adapter (`@tanstack/ai-anthropic`). The model, its adapter and its provider options (`max_tokens`) are one function, `draftModel()` in `ai.ts`, so another provider is a change there and the loop, the tools and the stored conversations stay as they are. The adapter takes the gateway's Anthropic endpoint as `baseURL`. The production gateway is authenticated and holds the provider keys; Glendy sends the `AI_GATEWAY_TOKEN` secret as `cf-aig-authorization` with the provider key header removed, and refuses to call a model when neither that token nor a fake server's `AI_GATEWAY_BASE_URL` is set. Each turn streams and is collected into one answer. No tool has `execute` and the agent loop stops after one model call (`maxIterations(1)`), so `chat()` returns the tool calls and the Workflow runs them. Haiku 5.5 thinks adaptively by default at effort `medium`; Glendy sends no prefill and leaves `tool_choice` on `auto`.
- **One turn per step.** The Workflow runs `load`, `reading` (which starts the conversation over after the creator's message and empties the progress), then `turn-1`, `turn-2`, and so on, then `save`. A turn step reads the conversation, rebuilds the draft by replaying the tool calls it answered, asks the model once, runs the calls, and appends the answer and the results as two messages. A step that failed after its answer was saved runs that answer's calls again instead of asking the model again, and every call works the same against the same rebuilt draft, so a retried step converges. The conversation is the loop's only memory (see "Conversations").
- **The context**, first in every request and never changed during a run, so it is cached: the system prompt (`SYSTEM_PROMPT` in `src/server/carousel/draft-agent.ts`), the tools, then a first message with the transcript lines and the rule that maps a storyboard cell to a second, the storyboard sheets, the canvas size, and the creator's message. No style is pushed: Glendy fetches the one the message names with `list_styles` and `get_style`, so a style is a tool result, not a link in the database. A cache breakpoint ends that message, and a second one ends each request, so the next turn reads the whole previous turn from the cache. The breakpoints are Anthropic's `cache_control` in the metadata of the message part they end, which other providers' adapters ignore.
- **The system prompt** is the product. When the creator names a style, Glendy lists their styles, reads the one whose title matches, studies its references and describes their look to itself before the outline; with none named it fetches none and picks a clean, bold look; takes every word, fact and number from the video, never the references; plans a hook, 3 to 6 beats and a closer, usually 5 to 8 slides, each with its idea, layout and exact lines, and a look as design tokens a designer could follow without seeing the other slides; varies layouts the way the references do while the look (fonts, colors, margins) keeps the slides together; draws everything but photos in HTML, CSS and SVG with inline styles and the allowed tags and fonts, and shows a moment of the video or an upload as a photo layer; keeps text 60 px from the edges and large enough for a phone; never draws a person; builds the first slide or two one at a time, rendering each and checking it for overflow, clipping, collisions, contrast, alignment, empty space and likeness to the references, fixing it with at most 3 renders, then, once it is confident in the look, writes and renders several slides in one turn and checks each picture the same way; and once every slide is checked renders the whole carousel and fixes what does not match across slides (margins, type sizes, colors, layout variety) before it finishes.
- **The tools** (zod schemas sent as JSON Schema with `strict: true`, checked again on arrival; `@tanstack/ai-anthropic` 1.2 drops `strict` and the top-level `additionalProperties`, so the adapter's `fetch` puts them back):
  - `list_styles({})` answers with the brand's styles as JSON, newest first: each one's `id`, `title`, the first 200 characters of its instructions, `referenceImages`, `referenceCarousels` and the `updated` day.
  - `get_style({ styleId })` answers with the style's title, its instructions verbatim inside `<style_instructions>` tags, and one image per reference (`styleSnapshot` and `styleReferences`: uploaded images by ordinal, then the slides of its ready inspiration carousels, at most 20; one over 3.5 MB is skipped and they stop at 15 MB). The images are stored as R2 keys like any other, and the result's `metadata.styleTitle` names the style for the panel. A style of another brand, or one that is gone, is an error result.
  - `set_outline({ title, look, slides: [{ idea, layout, content }] })` sets the outline the loading screen shows. Each slide has its idea, its layout in a few words ("big number", "app screen mock", "list", "quote", "before/after") and its `content` (the exact lines and numbers that go on it, from the video). The `look` is design tokens a designer could follow without seeing the other slides: `displayFont` and `bodyFont` from `FONTS`, `sizes` in px (`headline`, `subhead`, `body`, `label`; label 28 or more, body 36 or more, headline 80 to 400, each no bigger than the one above it), hex `colors` by role (`background`, `text`, `muted`, `accent`, `highlight`), `margin` in px (60 to 200), the `background` treatment and the `decoration` rules. A look outside those bounds is an error result. Every planned slide gets a place in the progress, queued. It can be called again to revise.
  - `write_slide({ index, note, layers: [{ name, left, top, width, height, html, photo, crop, opacity }] })` replaces slide `index` (0-based) with its layers, back to front, in px on a 1080-wide canvas of the carousel's shape. A layer with a `photo` (`frame:<ms>` or `upload:<id>`) is a photo layer, cropped by `crop`. Glendy sanitizes the markup with no images allowed, keeps each box on the canvas at its size, and turns px into fractions. The answer says what was saved and what the sanitizer took out, so the model learns. `note` says what a rewrite fixed.
  - `render_slide({ index })` screenshots the slide in Browser Rendering at the export size and returns the JPEG as an image (see "One renderer").
  - `render_carousel({})` screenshots every written slide in one picture, in order, each 300 px wide under its index, up to 4 a row (`contactSheet` in `src/lib/carousel.ts`), and returns it as an image, so Glendy can compare the slides.
  - `view_frame({ ms })` cuts one frame of the video and returns it at full size, for reading what is on screen. Glendy redraws what matters in code; no frame goes on a slide.
  - `delete_slide({ index })` and `move_slide({ from, to })` reorder; the outline follows.
  - `finish({ summary })` ends the loop. The summary is shown to the creator.
- **People.** Glendy never draws a person: no figures, faces, avatars or person icons. Until real photos arrive, the words, the layout and the graphics carry each slide. Decision 17 has the history.
- **Limits.** 40 turns, 3 renders a slide, 3 renders of the whole carousel, 8 slides, 10 frames. Five turns before the end the tool results say how many turns are left. A slide must fit its share of the 256 KB document. A run that reaches a limit, or whose model fails for good (a 4xx other than 429, or a refusal, `finishReason: 'content_filter'`), keeps the slides it wrote; a run with no slide fails as `script_failed`. A 429, a 5xx or a network error retries the step. A failed render is an error result the model can work around. An answer cut off at the output limit may hold a tool call with half its input, so none of it is kept or run: the Anthropic adapter ends it as an error with the code `max_tokens` and no answer, and the next message tells the model to write it again with less markup.
- **Keeping the requests small.** Each request sends only the newest render of each slide, the newest render of the whole carousel and the last three frames viewed as images; a style's references stay for the whole run. An older one goes out as a line of text in its place, so every tool call keeps its result. Haiku 5.5 binds each thinking block to the history before it, so after the first image that went, the request also leaves out the thinking blocks that follow. That costs the cache and the reasoning after that point, once per stale image.
- **Saving.** `save` builds the document from the rebuilt draft (the written slides in order) and saves it as revision 1, written by the `system` actor, with the model `claude-haiku-5-5`. Every turn logs its finish reason and token usage, cache reads included.
- **Silent videos** still get a draft. The model writes from what it sees in the storyboard, and the frame timeline says "No speech here".

### Conversations

Every conversation with Glendy about a carousel is saved. The draft's run is the first, titled "Convert to carousel": message 0 is the creator's request, then each turn's answer (its text, thinking and tool calls) and the tool results. A row holds TanStack AI's provider-neutral messages (`ModelMessage`), so the history replays to another provider's adapter: an assistant row holds the answer, with thinking signatures where TanStack keeps them, and a user row holds one `tool` message per call and Glendy's notes to the model (`metadata.note`), which the creator never sees. Every image is kept in R2 and named by key, `{ type: 'image', source: { type: 'r2', key, mimeType } }`, and read back as base64 when a request is built. An image gone from R2, such as a deleted style's reference, goes out as "[This reference image is no longer available.]". `generateCarousel` opens the conversation in the batch that makes the carousel, with message 0 the creator's message verbatim. A retried step writes each message once (unique `(conversation_id, seq)`), and only while its attempt still runs; a new attempt starts the conversation over after message 0, so a retry keeps the creator's message. A carousel with no conversation gets one with the default request. Render JPEGs are kept under the carousel's R2 prefix, so deleting the carousel deletes them.

`listCarouselConversations(actor, { carouselId })` lists a carousel's conversations and `getCarouselConversation(actor, { conversationId })` returns one with display-ready messages, in order, as a chat: the creator's words, then Glendy's replies, each its words and its tool calls in the order the model wrote them (TanStack's `blockOrder`). Each call is a step, `{ type: 'step', id, tool, label, status, detail }`, labelled for its status: `writing` while the model streams its input, `queued` once written until the Workflow runs it, `running`, then `done` or `failed` once its result is saved ("Writing slide 3", "Checked slide 3", "Couldn't check slide 8", "Read your style: Cozy", "Wrote the outline: 6 slides", "Looked closer at 0:12 in your video"). A rewrite of a slide is a fix, "Fixed slide 3", with the model's note as `detail` ("headline overflowed"). `finish` shows as its summary. Tool results and notes to the model show only through the steps. Later conversations start fresh, with none of the earlier messages in their context; the composer that starts them comes with agentic editing, and the creator's next message slots in as another user message.

**The live reply.** While Glendy answers, its conversation holds the reply in flight on `carousel_conversation.live` (`LiveReply` in `src/server/carousel/conversations.ts`): `{ seq, thinking, parts, status }`, the message number it will be saved as, whether the model is thinking (true from the start of the turn until it says or calls something, and again on each `REASONING_START`), its text and tool calls so far in order (each call with the few facts its label needs, parsed from its partial input), and each call's status by id. The turn writes it as it streams: `watchAnswer` in `src/server/carousel/draft-agent.ts` reads the answer's chunks once (`TEXT_MESSAGE_CONTENT`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `REASONING_START`, `RUN_FINISHED`), parses each call's input once per change, and saves the live reply and `progress.building` from it. It saves the live reply when what it shows changes, at most every 300 ms, at once when a call starts or ends, one save at a time. Saving a message (`appendDraftMessage`) clears it in the same batch, so the saved answer shows instead; the Workflow then writes only the statuses, each call `running` and then `done` or `failed` as it runs, until the results message clears it again. A read shows the live reply as message `seq`: the saved answer with the live statuses once it is saved, else its streamed parts, so no call ever shows twice. Every write is guarded by the attempt (`setLiveReply`), a retried step overwrites it, and a new attempt, saving the draft and a failure clear it. A headless client reads it with `getCarouselConversation`, or with the progress through `getDraftLive`.

### States and failures

`carousel.status` is `generating`, `draft` or `failed`. A draft is the editable state. Export is a separate record, so a carousel never leaves `draft`.

```
generating ─► draft
     └──────► failed ─(retry)─► generating (attempt + 1)
```

- **Waiting on the video.** A first carousel exists from Convert on, before its video is ready. `getCarouselEditor` and `getDraftLive` return the conversion's `status` and `errorCode` with the carousel. While the conversion is not ready and the carousel has no progress, the loading screen below shows the video's prep step in the header chip and under the cover, in the words of the prep steps above. The cover shows once it is downloaded; before that its frame holds a placeholder.
- **Generating.** The editor shows the draft come together, from `carousel.progress` and the draft's conversation. The page reads both, with the video's prep, in one request (`getDraftLive`) every 800 ms, so a layer or a word shows within a second or so of the model writing it, and reloads as soon as the video's prep ends or the draft is saved or fails. A read that changed nothing leaves the page as it is. At lg and up, a Canva-style rail sits on the left, beside the app nav: **Glendy** (the mascot), **Text**, **Elements** and **Uploads** (see `media-library.md`). Each opens a 320px panel beside the rail, Glendy's open by default, and picking the open one again closes it. Glendy's panel holds the conversation as a live chat (see "Conversations"): the creator's message as a bubble with the video's line under it, then Glendy's replies in order, its short notes in brand bubbles and each tool call as a step line. A step under way spins with an ellipsis ("Writing slide 3…", "Checking slide 3…"), one written and waiting its turn has an empty ring, a done one a check ("Wrote slide 3", "Fixed slide 3" over its note), a failed one a red mark ("Couldn't check slide 3"). While the model thinks before it says anything, the last line is "Thinking…"; before the first turn it is "Watching your video and reading your style…". The panel is `aria-live="polite"` and keeps itself scrolled to the newest line unless the creator scrolled up. The center shows the video's cover under a scan line until the outline exists, then one slot per outline slide drawn by the one renderer, the ones not written yet dashed with their idea. The slide Glendy is on is ringed and carries Glendy's cursor, a pointer named Glendy and a selection with marching ants, as a teammate shows in a design tool. The cursor follows the model's real output. While a `write_slide` call streams, each layer shows once the model has finished writing it (`progress.building`): the cursor moves to the layer's top left, drags its box out, and the layer fades in. Layers that arrive in one read are drawn one after another, about 400 ms each, and the cursor then stays on the newest. Before the slide's first layer the cursor waits on the slot as "Glendy · thinking". A rewrite is drawn over the old version, faded, until the new one replaces it. When Glendy checks a render, the whole slide is selected ("Glendy · checking") and a scan line passes over it once. Slides Glendy is not on have no cursor. With reduced motion, layers appear as they arrive and the cursor sits on the newest without moving. The right panel lists the layers of the slide being written as they arrive, or else of the slide Glendy is on; while Glendy's panel is docked it shows from 1280px. The header chip says what is happening (a prep step while the video is prepped, then Watching your video until the outline exists, then Designing slide 3 or Checking slide 3) and Share is disabled. Below lg the conversation sits in a card above the slides, at most 20rem tall, scrolled the same way. Motion is `motion-safe:` only, and the mascot thinks while it works.
- **Progress.** `carousel.progress` is `{ aspect, plan, slides, slideStatus, building }`: the shape, the outline (null while Glendy still reads the video), each slide as it stands by index (null until written), each slide's status, and the slides the answer in flight is writing. A slide is `queued` until it is written, `designing` once written, `checking` once rendered, and `done` once Glendy writes or renders another slide, renders the whole carousel, or saves the draft, so at most one slide is under way. The status is part of the draft the conversation replays, so a retried step writes the same thing. A tool call that changes one slide writes only that slide and the statuses that changed, as one `json_set` on `progress` (`patchProgress`), so writers of different slides never undo each other; the outline, a delete, a move, or a slide past the outline rewrites the whole object (`saveProgress`), one statement each. Both write only while the carousel is generating under that attempt, so a stale run changes nothing. The render route reads slides from it. `building` is a preview of the answer that is streaming: `[{ index, slide }]`, one entry per `write_slide` call in order. The Workflow reads the answer's chunks as they arrive (a `chat()` middleware `onChunk`), parses each call's partial input, and builds its complete layers as the call will (`previewSlide`), sanitized, with the ids the write saves; a layer is complete once the next one starts or the input ends, is built once, and a layer that breaks the schema is left out. It saves `building` with `patchProgress` when a slide starts or gains a layer, at most every 300 ms while the input streams, one save at a time (`watchAnswer`). The last entry is the slide Glendy is on: clients show it as designing and the slide it left as done (`liveStatus` in `src/lib/carousel.ts`). Each write takes its own entry out in the statement that saves the slide, and the end of the turn clears what is left, such as a call that failed. A retried step overwrites it. Saving the draft, a failure and a retry clear it.
- **Draft.** The editor opens on the document. Glendy's panel keeps the conversation that wrote it, ending with Glendy's summary, then says how many slides the draft has, with the mascot happy. Starting a new conversation comes with agentic editing.
- **Failed.** The same page with a card. The card states the error, offers **Try again**, and ends with "Even beans have off days."
- **The video failed.** A carousel waiting on a conversion that failed shows the conversion's card instead of Glendy at work: the error, **Try again** and **Pick another video** (`ConversionFailedCard`, also on `/carousels/$conversionId`). Try again retries the conversion; the page keeps polling, and the same carousel is written once the video is ready.

| `CarouselError` | Shown as |
| --- | --- |
| `script_failed` | Glendy couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute. |
| `frames_failed` | Glendy couldn't cut the photos from your video. Try again. |
| `not_ready` | This video isn't prepped yet. Glendy writes slides as soon as it is. |
| `unknown` | Something went wrong on Glendy's side. Try again. |

### Photos: cut from the video, stored as images

A photo layer shows a stored image, never the video itself. A photo is a JPEG in R2 with a `carousel_photo` row that records where it came from: a frame cut from the video at a moment, an edit of another photo (Remove captions), or a copy of an upload. The row is the only place a photo's moment (`time_ms`) lives; the document names photos by id. Generated photos come later and fit the same row.

- **When frames are cut.** Only when something needs a new image: when Glendy views a moment while it writes the draft (`view_frame`, for reading what is on screen), when the draft puts a moment on a slide as a photo layer, and when the creator takes a moment for a photo layer (`cutFrame`, about 1 to 3 seconds): Pick a moment, Replace → From the video, or Use this moment on the timeline. Dragging along the timeline never cuts a frame. It previews the moment from the source video until the creator saves it or cancels.
- **One image everywhere.** The canvas, the thumbnails and the export all draw stored photos. No slide keeps a video element, so a carousel at any zoom costs one image per photo layer, phones included.
- **Preview.** While the creator previews another moment, only the current slide plays the source file, through `/api/conversions/$conversionId/assets/$assetId`. That route already answers Range requests, so the browser seeks without downloading the whole file.
- **Same frame on both sides.** A browser seek and an ffmpeg seek can land one frame apart. Glendy snaps `timeMs` to the start of a video frame (Phase 1's probe gives the frame rate), so the preview and the saved photo show the same frame.
- **Reuse.** Photos belong to the conversion, not to one carousel. Every version, duplicate and undo of the same moment reuses one frame instead of cutting it again.

### Routes and versions

- `/carousels` lists conversions as today. A conversion with carousels shows the first slide of the newest one as its cover and "3 carousels" in its detail line; when a conversion has more than one carousel, each version appears as a link with its title and aspect ratio.
- `/carousels/$conversionId` redirects to the newest carousel whenever the conversion has one and has not failed, so the editor shows the prep and the draft. A failed conversion stays on it with Try again. With no carousel it shows the prep checklist while the video is prepped, and once the last carousel is deleted "Your video is prepped" with **Make slides** and **Delete** for the whole conversion.
- `/carousels/$conversionId/$carouselId` is the editor.
- The title menu has **Duplicate**, **Copy as 4:5 / 1:1 / 9:16 / 16:9** (for the other three aspect ratios, on drafts), and **Delete carousel**.

## The editor

### Layout: an infinite canvas

Like Canva, the editor is one surface that holds every slide, in a row in carousel order. The creator pans and zooms around it instead of switching between a strip and a single slide.

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ ←  A week in the Bay   Saved      ↶ ↷  ▶ Original post  [4:5 Portrait ▾]           Share │
├────────────────────────────────────────────────────────────────────┬─────────────────┤
│                                                                     │ Layers  3        │
│                                                                     │ ⠿ T I spent…     │
│                 Slide 1 · 0:02              Slide 2 · 0:05          │ ⠿ ▢ Box          │
│                 ┌───────────────────────┐   ┌──────────────┐        │ ⠿ ✦ Headline     │
│                 │   the current slide   │   │  next slide  │        │ ──────────────── │
│                 │   (editable)          │   │              │        │ ▣ Slide 1        │
│                 └───────────────────────┘   └──────────────┘        │ ──────────────── │
│                                              [ − 104% + Fit ]       │ T Text    ⧉  🗑  │
│  ┌ Frame for slide 1 · 0:02                                   ┐     │ ▾ Text           │
│  │ [▒▒▒▒▒▒▒▒▒▒▮▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒]      │     │ ▾ Color          │
│  └ At 0:02 you said: "I spent a week in the Bay meeting…"      ┘     │ ▾ Arrange        │
└────────────────────────────────────────────────────────────────────┴─────────────────┘
                         canvas (zinc-50)                                   340px
```

The editor fills the window below the app bar, and the page never scrolls.

- **Top bar.** A back arrow, the title as an inline-editable field (`doc.setTitle` on blur), the save state, Undo and Redo as icon buttons, **Original post**, the slide shape as a dropdown (4:5 Portrait, 1:1 Square, 9:16 Tall, 16:9 Landscape), and **Share** as the one primary button.
- **Tools, on the rail.** Text opens a panel of three presets, **Add a heading**, **Add a subheading** and **Add a little body text**, each a text layer in the default style at its size. Elements opens a full-width list of shapes, a box and a circle, each drawn as an outline with its name and a short note, and added at once on a click. Each acts on the current slide and is disabled with none. `?` opens the shortcuts.
- **The canvas.** Every slide in a row, each with a header ("Slide 3"). The **current slide** has a `brand-500` ring and is the one whose layers are live. Duplicate and Delete are in the frame's menu, from the ⋯ in the slide panel's header or a right-click on the frame, and ⌥← and ⌥→ move the slide. One click on any other slide makes it current and opens everything for it in the inspector. A click on the empty canvas leaves no slide current: the inspector and the timeline close, the canvas widens in place, and the add tools wait for a slide. Esc with nothing selected does the same. **Add slide**, a dashed tile, ends the row. A new slide gets one text box that says "Your words here".
- **Zoom.** A pill in the canvas's corner: −, the zoom level, + and **Fit**. Fit sizes the current slide to the canvas and centers it. The editor opens fitted to slide 1, with slide 2 peeking in from the side, so the row is obvious.
- **Original post, from the top bar.** An **Original post** button opens the source video in a popover under it, with its own controls, as a reference while the creator edits. Playing it never changes a slide. **Pop out** moves it to the browser's picture-in-picture window, which floats over anything, even another screen; the button stays lit while it is out, and pressing it brings the video back to the popover where it left off. Closing the popover pauses it. Browsers without the picture-in-picture API for pages (Firefox) show no Pop out.
- **Frame timeline, under the canvas.** This is where a photo from the video moves to another moment. It shows only while the selected photo layer's photo was cut from the video. See the next section.
- **Inspector, right, only while a slide is current.** Below 1280px an open tool panel takes its room: a selected layer's inspector then covers the panel, and the rail brings the panel back. Two parts, one above the other. The **layer stack** lists the slide's layers, front to back, with the slide itself last (see "The layer stack"). Under it, the **properties** of what is selected: the **slide panel** when the slide is, or the **layer panel** (below) when a layer is. Both open with a header of the type icon and the title, with its actions on the right: Duplicate and Delete as icon buttons on a layer, and one ⋯ button on the slide, which opens the frame's menu (see "Canvas interactions"). Its Copy frame ID copies the frame's id, such as `sl_3f9a0c1b2d4e`, to name the frame to an AI agent. The id stays the same when a frame joins or leaves the Final Carousel.

### Pick a frame: the timeline

Thomas asked for a per-slide scrubber with the transcript alongside. Glendy shows the whole source video as one horizontal track, because a timeline answers two questions at once. It shows where this slide sits, and it shows how the whole carousel maps onto the video.

- **Only for a frame.** The timeline shows only while the selected photo layer's photo was cut from the video: its `carousel_photo` row has a `time_ms`. It says "Frame for the photo on slide 3". With nothing selected, or a photo from Uploads, there is no moment, so there is no timeline, and on phones no Frame tool.
- **The track** is the video's length, drawn as its storyboard frames. It carries no transcript text and no other photo's moment: slides needn't follow the video's order, so the track shows the selected photo's handle alone.
- **The handle** is the photo's moment. Dragging it **previews**: the source `<video>` plays live inside the layer's box, in its place in the stack, so the creator sees the real result. Releasing saves nothing. A bar under the track says "Previewing 1:12" with **Cancel** and **Use this moment**. Use this moment calls `cutFrame`, which cuts that frame and stores it as a photo with its moment, and the editor swaps the layer's photo as one `layer.update`, about 1 to 3 seconds later. The preview stays on screen until the photo arrives, so nothing flashes. Cancel, Esc or picking another layer or slide drops the preview. On phones the same bar floats over the canvas when the Frame sheet is closed.
- **Under the track:** "At 0:08 you said: 'One. Ship before you feel ready.'"
- **Long videos.** The track shows a window of up to 30 seconds around the handle, so each line is wide enough to read, and the window moves with the handle. A thin overview bar above it shows the whole video, the window and the handle's dot. Scrolling over the timeline (a trackpad swipe or the mouse wheel) moves the window through the whole video, and dragging or clicking the overview jumps it there, so the creator can browse the video without moving the handle. The window returns to the handle when the handle moves. Videos of 30 seconds or less show whole.
- **Fine control:** on the focused handle, ← and → step 1 second, and with Shift they step 0.1 second. Both preview, like dragging.
- **Storyboard filmstrip:** the track's background shows the storyboard cells, one per second. They already exist, so this costs no new media work.

The handle is a real `role="slider"` with `aria-valuetext` set to the time and the line, for example "0:08: One. Ship before you feel ready."

### Photo layers

A photo in a movable frame on a slide, from the brand's Uploads or from the video. A slide has no photo of its own: every photo is a layer. Boards P0 to P7 on the photo layer canvas show every state.

- **Click to add.** A click on an Uploads tile adds it to the selected slide: a frame at the photo's shape, at most 60% of the slide's width, centered and selected, with a toast "Added to Slide 3 · Undo". With no slide selected, a small dialog asks "Add this photo to which slide?" with one number per slide; hovering or focusing a number outlines that slide, and Cancel or Esc closes it.
- **Drag to add.** Dragging a tile onto a slide adds it where it drops. Dropping it on a photo layer swaps that layer's photo instead.
- **Pick a moment.** The top of the Uploads panel, "From your video", adds a frame from the slide's share of the video, by its position and docks the frame timeline for that layer.
- **The layer panel.** A photo layer shows its picture, where it came from ("From your uploads · name" or "From the video · 0:12"), **Replace**, **Crop** and **Zoom**; Opacity stays under Arrange. Replace offers From the video (an upload becomes a frame at the slide's moment), From your uploads (the next tile click swaps instead of adding), and Upload new (the file goes through the Uploads panel and lands in the layer).
- **The layer stack** names a photo layer "Photo · 0:12" or "Photo · its upload's name", with an image icon.

**How it is stored.** An upload is copied once per conversion into `carousel_photo` (origin `library`, `asset_id` naming the upload) by `usePhotoForCarousel`, so every carousel of that video can use it, and deleting the upload later leaves slides intact. A frame is cut by `cutFrame`, which only stores the photo; the editor then sends the `layer.add` or `layer.update`. Each gesture is one revision and undoes like any edit. The editor learns each photo's moment and upload name from `listCarouselPhotos`, which lists every photo of the conversion. Not yet: dropping a file straight onto a frame.

### The photo panel: Remove captions

Many creators burn captions into their videos, so a photo can carry the video's own subtitles under the slide's text. **Remove captions** erases them from one photo from the video. It never runs on its own: some creators want those captions, a podcast clip for example. Screens F1 to F6 on the [Slide photo cleanup](https://claude.ai/artifact/5AeXAsHdK5jcicrzXspZtP) canvas show every state.

- **Where.** The panel of a photo layer from the video, under "From the video", holds one card above Zoom, "Captions in the photo?", with **Remove captions**. A photo from Uploads has no card. On phones the photo's row in the Layers sheet opens the same panel as the Edit sheet.
- **Working.** The photo shimmers with "Removing captions…" and the panel says "About 20 seconds" with **Cancel**. The creator keeps editing, or leaves: the job runs on the server and swaps in the clean photo when it is done.
- **Done.** The layer shows the clean photo, with a toast "Captions removed from slide 4 · Undo". Under "Versions", the panel shows two thumbnails, **Original** and **No captions**, with the one in the layer marked. Picking a thumbnail only compares it: the layer shows that version, the panel marks it as picked, and nothing is saved. **Use this version** switches the layer to it as one `layer.update`, which undoes like any edit, and **Back to current** drops the comparison. Comparing ends by itself when the creator picks another layer or moment. A quiet button offers **Remove captions from the other 8 photos**, the carousel's other photos from the video. It runs only if pressed.
- **Failed.** Clear first: "Couldn't remove the captions. The image model didn't finish. Your original photo is unchanged." with **Try again**.
- **Another moment.** A clean photo belongs to one frame. If the creator then uses another moment, the layer shows that new frame as it is, and the panel offers Remove captions again. Nothing runs or costs money until they press it.

**How it runs.** `removeCaptions` creates a `photo_edit` row and starts a `PHOTO_EDIT` Workflow. The Workflow makes one call to `openai/gpt-image-2.6-flare` through the AI binding, `env.AI.run(model, input, { gateway: { id } })`, which bills the account's AI Gateway credits. It doesn't use the draft model's path: Unified Billing covers this model only through Cloudflare's catalog, and OpenAI's provider-native images endpoint on the gateway forwards the request with no credentials. In dev and verify the same request goes to the fake AI server's `/ai/run`. The call sends the layer's photo with one fixed instruction: remove the burned-in captions and subtitles and change nothing else. There is no agent and no check step: the creator judges the result with Original and No captions, and Try again. The result is a new `carousel_photo` (origin `edit`, from the original photo). If the layer still shows the original photo, the Workflow applies a `layer.update` of its photo as one revision made by Glendy (`system`). It is not on the creator's undo stack and leaves their redo alone, so it undoes by its revision number. If the layer shows another photo meanwhile, the clean photo is kept but not applied. The edit covers the whole frame, so a later crop or shape change never brings a caption back.

The model always edits the original frame, so pressing Remove captions again on a No captions photo starts over from the frame instead of editing an edit. A model failure is final and not retried, so it is paid for once. `photo_edit` has no detail column, so the provider's message goes to the Worker logs. A cancelled edit that the model still answers is thrown away: its photo is deleted and nothing is applied. `getPhotoVersions(carouselId, slideId, layerId)` gives the photo panel what it shows after a reload: the original frame, the newest No captions photo of it, and the newest edit asked for on it.

### The layer stack

The top of the inspector, like the layers list in Figma or Procreate.

- **Rows.** The heading "Layers" has the count beside it. Below, one row per layer, front to back, each with a type icon (a T for text, a rounded square or a circle for a shape, an image for a photo, a sparkle for a layer Glendy drew) and its name: the words of a text layer, the name of an html layer, "Box" or "Circle", "Photo · 0:12" or "Photo · " and its upload's name. The selected row is `brand-50`. The last row, under a hairline and always in view, is the slide itself, "Slide 3", with an image icon. Picking a row selects that layer, or the slide, on the canvas, and picking on the canvas selects its row, scrolled into view.
- **Reorder.** Each layer row has a grip. Drag it with a pointer and the row follows, with the rows it passes making room. Releasing sends one `layer.move`, and only if the row ended somewhere new. With the grip focused, ↑ and ↓ move the layer one step forward or back. The grip is the only part that blocks touch scrolling, so the list still scrolls under a finger.

### The layer panel

Each section is a native disclosure under a hairline, open to start with.

| Layer | Section | Controls |
| --- | --- | --- |
| Text | Text | The words (a textarea mirrors the inline edit), a style preset (Plain, Outline or Pill, each shown as "Aa" on a dark tile and set as one patch of outline and pill), weight (Regular, Bold, Heavy), size in px at 1080 wide, align (Left, Center, Right). No font picker in v1: every layer is TikTok Sans |
| Text | Color | Text color, outline (None or a color), pill behind text (None or a color) |
| Shape | Fill | Fill |
| Photo | Photo | The picture and its source, Replace (From the video, From your uploads, Upload new), Zoom |
| Any | Arrange | Opacity, then Forward and Back |

**Default text style.** TikTok Sans, white, with a black outline and no pill, the look of TikTok's classic caption text. The outline is `-webkit-text-stroke` at 14% of the font size with `paint-order: stroke fill`, so it grows outward and the letters keep their weight. The pill stays one click away for the boxed look.

Colors are six swatches (white, black, Cornflower, yellow, pink, green) plus a hex field. They are the creator's content colors, stored in the document. The UI chrome keeps using `brand-*` and `zinc`.

### Canvas interactions

- **Pan.** Scroll with a mouse wheel or trackpad, or drag the background. On a slide, a drag that starts off any layer also pans. On a phone, drag with one finger.
- **Zoom.** ⌘ or Ctrl and scroll, a trackpad pinch, or a two-finger pinch on a phone, from 15% to 400%, centered on the pointer or between the fingers. The zoom pill does the same in steps of 25%.
- **Follow.** Picking a slide that is off screen (with Page Down, for example) pans it into view. A slide already on screen stays where it is, so the canvas never jumps under the pointer.
- Click selects: a slide, then a layer on it. Drag moves. The selected layer gets Canva's box, drawn outside the slide's clip so its handles stay whole on a full-bleed layer:
  - **Corners** scale the layer and keep its shape and its opposite corner: a text layer's box and font size together, or a shape, html layer or photo.
  - **Sides** stretch one dimension and keep the opposite side. Text gets only the left and right sides, which set its width so it rewraps. A photo's side crops it, as in Canva: the picture stays where it is on the slide, the frame shows more or less of it, and the side stops at the picture's edge.
  - **The turn handle** below the box turns the layer around its center, snapping to every 45° within 4°.
- **Right-click a frame** (or Ctrl-click on a Mac) for its menu: **Copy frame ID**, **Duplicate frame** and **Delete frame**. The frame is outlined while the menu is open, but it is not selected, so the board stays where it is while the creator copies several ids. Copying shows "Frame ID copied". Text being typed keeps the browser's own menu, and loose layers have none. With the Comment tool on, a right-click opens no menu. The ⋯ in the slide panel opens the same one, also in the Edit sheet on phones, which have no right-click.
- **Crop mode** opens on a photo with a double-click, Enter, or **Crop** in the photo panel (the only way in on a phone). The whole picture shows faded past its frame. Drag the picture to move it, its round corners to zoom it, and the handle below it to turn it inside the frame; the frame's L corners and side bars crop. The picture always covers its frame: a move, zoom or turn that would show past it settles at the nearest that doesn't. **Done**, Esc, Enter, a double-click, a click off the picture, or picking anything else ends it, and the crop is saved then as one `layer.update` of the box and `crop`.
- A click or tap on text that is already selected, a double-click, or Enter edits the text in place. Esc or a click outside commits it as one `layer.update`.
- **Snapping guides:** while a layer moves, its edges and center snap to the slide's center line, its 6% safe margin, and other layers' edges and centers, within 1.5% of the slide. A 1px `brand-500` line shows each active guide. Resize snapping and equal spacing come later.
- Drags, resizes and slider moves stay local until release and send one op. Typing sends one op on blur or after 1 second idle. One gesture is one undo step.

### Keyboard shortcuts

`?` opens this sheet. Shortcuts are skipped while focus is in a field or in text being edited.

| Keys | Does |
| --- | --- |
| T | Add text |
| C | Comment on a slide |
| Enter, double-click | Edit the selected text, or crop the selected photo |
| Arrows, Shift+arrows | Nudge the selected layer 0.5% or 5% |
| ⌘C, ⌘X, ⌘V | Copy, cut, or paste the selected layer (within a slide or across slides) |
| ⌘D | Duplicate the layer, or the slide when nothing is selected |
| ⌘] and ⌘[ | Bring forward, send back |
| Delete | Remove the selected layer |
| ⌘Z and ⇧⌘Z | Undo and redo |
| Page Up and Page Down | Previous and next slide |
| ⌥← and ⌥→ | Move the slide left or right |
| Scroll, or drag the background | Pan the canvas |
| ⌘ and scroll, or pinch | Zoom the canvas |
| ← and → on the frame handle | Preview 1 second earlier or later (Shift: 0.1 second) |
| Esc | Leave crop mode or the text being typed, deselect, drop a preview, close a sheet |

### Phones (390px)

Phones get the whole editor, on the same infinite canvas.

- **Top bar** in two rows: back, title, Undo, Redo and Share on the first, then Original post, the slide shape and the save state.
- **The canvas** fills the rest of the screen and opens with the current slide fitted to the width (about 340px at 390px). One finger pans and two fingers pinch to zoom, so the creator can zoom into a text box to place it exactly.
- **A tool bar along the bottom:** Text, Box, Circle, Frame (when the video has a moment to pick), Layers and Edit. Text, Box and Circle add a layer and open the Edit sheet. With no slide current, the tools are disabled until a tap on a slide.
- **Sheets.** Frame, Layers and Edit open a sheet above the tool bar, up to 38% of the screen. Frame holds the timeline, while a photo from the video is selected. Layers holds the layer stack, and picking a row, the Slide row included, goes to the Edit sheet. Edit holds the properties of the selection: a layer's panel, or the slide panel when no layer is selected, under a "Layers" button that goes back. While a sheet is open, the canvas refits to the space above it, so the slide being edited stays in view. Tapping the same tool again closes the sheet.
- **Tap to open.** A tap on a layer on the canvas, with no sheet open, selects it and opens the Layers sheet on its row. A finger that moves under 4px still counts as a tap. A drag moves the layer and opens nothing, and a second tap on selected text edits it in place. With a sheet already open, a tap only changes the selection: Layers highlights that row, Edit shows that layer's properties.
- Every gesture is touch-sized: the resize, turn and crop handles and the timeline handle. Shortcuts and the `?` button are hidden.

## Export and download

A finished carousel leaves the editor two ways: a download, and a post to the brand's connected accounts. Both start from the export records below.

**Share** (the header's one primary button) opens a dialog headed "Share", the shared `Dialog` in `src/components/sheet.tsx`: a centered card on desktop and a bottom sheet on phones, closed by its ×, Escape or a click outside at any time. A **Download | Post | Save as style** tab list sits under the heading (`role="tablist"`, the arrow keys move between the tabs). The slides above the tab's content are shared by the tabs:

- The slides in order, each a toggle (`aria-pressed`, a check badge, a ring when picked, dimmed when not). All are picked to start, "N of M" sits on the right with **Select all** or **Select none**, and a deselected slide stays out of the download and the post. The pick is a sorted list of 0-based slide ordinals held by the dialog; it is never saved.
- There is no size to choose. The export is the board's shape at the size below; to change it, the creator uses the header's shape control.

**Download** is what v1 shipped:

- The full-width button reads **Download N slides (.zip)**, or **Download slide** for one, and is disabled with none picked. It renders the saved revision, as below, then downloads the pick.

| Shape | Size | For |
| --- | --- | --- |
| 4:5 | 1080 × 1350 | Instagram and Facebook feed carousels (default) |
| 1:1 | 1080 × 1080 | Square grids, Facebook |
| 9:16 | 1080 × 1920 | TikTok photo posts, Stories |
| 16:9 | 1920 × 1080 | YouTube and other landscape assets |

The shape belongs to the document (`doc.setAspect`) and not to the export, because it changes the layout the creator approves. When the creator switches to 9:16, the layers keep their relative positions and sizes, and each photo re-covers its layer's box around the same focus point. Export never reflows anything behind the creator's back.

- `exportCarousel(actor, { carouselId, revision })` renders each slide from its stored photos to a JPEG (no frame is cut at export), and writes the JPEGs and a zip to R2. A `carousel_export` row records them in order. The same carousel at the same revision exports once, so a double click or a retried call returns the same export. A failed export is not final: asking again deletes it and starts over. Only the latest document is stored, so `revision` returns the export of that revision if there is one, and otherwise exports the latest. `exportCarousel` saves the document as it is at that revision next to the export (`doc.json`), so an edit made while the slides render does not leak into the zip.
- The export always renders every slide, once per revision. The pick applies only to the download: `GET /api/exports/{id}/zip` is the stored zip, `?slides=0,2,5` (0-based, comma-separated) zips just those slides on request from the stored JPEGs, named by slide number (`03.jpg` for ordinal 2) to match the editor, and `GET /api/exports/{id}/images/{ordinal}?download=1` sends one JPEG as `<title>-NN.jpg`. A slide the export lacks, or a repeat, is `bad_slides` (HTTP 400). The routes share one RFC 6266 `content-disposition`.
- When the export finishes, the browser starts the download of the pick, and the dialog turns into the success state: "Your first carousel is ready", the mascot wiggling, then the full-width download button again for the same pick. The first export a brand makes is the milestone, so it may get a confetti burst (`motion-safe:` only). Later exports say "Your carousel is ready" with no confetti.
- The zip holds `01.jpg` to `NN.jpg`, so the images sort in slide order wherever they land.

### Post

**Post** sends the pick to the accounts the brand has connected: an Instagram carousel, a Facebook Page multi-photo post, or a TikTok photo post (TikTok accounts need `video.publish`, which a connect asks for only while `TIKTOK_PUBLISH_ENABLED` is on). Every connected account shows, and one that can't take this carousel is disabled with its reason.

- **Accounts.** `getShareTargets` (a GET adapter over `listPublishTargets` for the carousel's brand) lists every live connection as a chip: avatar, platform badge and handle, a toggle (`aria-pressed`) and what the account gets (carousel, multi-photo, photo post). The tab is the composer's `PostForm` (`src/components/composer/post-form.tsx`), fed the picked slides as photos at `EXPORT_SIZE`, so each chip comes from `choicesFor` and `whatAccountGets` in `src/lib/publish-rules.ts`, the same table the server checks: the account's own block (`needs_reauth`, `missing_scope`, `unsupported`, with a Reconnect link built from the connection's `reconnectFeatures`), then the platform's limits (too many files, Instagram's 4:5 to 1.91:1, so a 9:16 carousel can't go there and a 16:9 one can). A disabled chip keeps its pick and its reason sits under the chips; the aspect one says to change the shape at the top of the editor. Every postable account is picked until the creator turns it off, so a carousel reshaped to 4:5 picks Instagram again. **+ Connect** is a plain link to Accounts on Posts, so the editor's unsent-edit warning still applies. With no connected account the tab shows an empty state with the mascot and the same link.
- **TikTok settings.** Each picked account has a tab under the chips ("Edit for": All, then one per account). All holds the shared caption; an account's tab holds its own caption, empty until typed in, with Use shared to drop it. A TikTok account's tab adds its `TiktokSettingsForm` for a photo post, kept mounted while the tab is hidden, and All shows an amber pill that opens the tab until it is filled in, as TikTok's Content Sharing Guidelines require: the creator's nickname from `creator_info`, who can view with no default, Comment (photo posts have no Duet or Stitch), Add recommended music (`auto_add_music`, on), the content disclosure switch with Your brand and Branded content, and the consent line. Post stays disabled until every picked TikTok account has its privacy level. The caption becomes the post's description; the optional 90-character title is left out.
- **Caption** is a `TEXTAREA` with an `n / max` counter against the tightest limit of the picked accounts, and "N customized" when accounts have their own. The button reads **Post to Instagram** for one account (the platform's name), **Post to N accounts** for more, **Pick a slide** with none picked, and is disabled with no account picked.
- **One call.** Post saves the last edit, then calls `publishCarousel` (the adapter over `postCarousel` in `src/server/publish/carousel-post.ts`) with the saved revision, the picked slides in order, the shared caption, and one target per account: its client-chosen job id, its own caption if it has one, and its settings (TikTok's form; Instagram and Facebook take none). The ids are made once per attempt (the same accounts, pick, caption and shape), so a click repeated after a failure asks for the same jobs and nothing posts twice. A headless client or an MCP tool makes the same one call.
- **On the server.** `postCarousel` checks each account against the slides as the export will draw them (images at `EXPORT_SIZE` for the carousel's shape): the connection, its grant, the platform's limits and the publisher's own check, the ones `createPublishJob` runs. An account that fails gets its `PublishError` in the result at once. For the others it starts or reuses the export of that revision (the one Download shares) and saves one `publish_job` per account as `preparing`, linked to the export, with the picked slide numbers in `slide_ordinals` and no files yet. Then it reads the export again and returns the jobs. `startPreparedJobs(exportId)` moves them on once the export has finished: each `preparing` job gets its slides as media (`mediaFromExport`), runs the same checks with the real files (Instagram's 8 MB cap only shows here), gets its `publish_job_media` rows, goes to `queued`, and starts its `PUBLISH` Workflow; a failed export ends them `failed` with `render_failed`. Two callers run it: `postCarousel`, for an export that was ready before the jobs existed, and the `EXPORT` Workflow's last step, which runs on every ending, ready, failed or skipped. Whichever sees the finished export and the saved jobs starts them; when both do, the job id as the Workflow instance id makes the second start find the first. A Download-only export has no waiting jobs, so its last step does nothing. Deleting an export (its carousel deleted, or a failed export retried) fails its `preparing` jobs in a trigger (migration 0053), so a job never waits forever.
- **State.** The sheet's Post step is `compose`, `sending` (the one call is out), `posting` (the jobs made, and for an account whose job could not be made, its error code) or `failed` (the call did not go through, with Try again on the button). While sending or posting the sheet drops the tabs and slides and shows one row per account: avatar, handle and status. **Exporting carousel** while the call is out and while a job is `preparing`, then the job's status as it moves (`useJobs` polls every job that isn't final), then **Posted · carousel** (what the account got) with **View post ↗** to the permalink. The rows are the composer's `PostProgress`. A TikTok row adds "It can take a few minutes to show on your profile.", which TikTok's guidelines require, and links only a public post (TikTok gives a private one no id).
- **Close any time, come back.** The server owns the post from the moment the call returns, so closing the dialog (or the tab) cancels nothing. Opening Share again reads this carousel's posts with `getPublishJobs({ brandId, carouselId })` (over `listPublishJobs`), and when any is still going it shows the newest per account in the same rows until the creator acts. A failed row there has **Try again**, which goes back to the Post tab, since the sheet no longer holds that post's choices.
- **Done.** When every job is published the mascot is happy and the sheet says "Your carousel is live", with "Your first carousel is live" and the confetti burst when the export is the brand's first (`first` in the result). Each row can end differently: `needs_reauth` and `missing_scope` offer **Reconnect**; `unconfirmed` shows the error and "It may have posted anyway. Check the account before you post it again." with no retry; any other failure, `render_failed` included, shows `ERROR_MESSAGE[code]` and **Try again**, which makes a new job (a new id) from the same choices for that account only. With a failure or an unconfirmed post, a full-width **Download instead** switches to the Download tab with the pick, caption and accounts kept.

### Save as style

The third tab keeps the pick in any number of carousel styles at once (`share-style.tsx`; the data is in [styles](styles.md#carousel_style_carousel)). Under the strip, **Styles** with "N selected" on the right heads one checklist of rows, each a checkbox (`role="checkbox"`, keyboard operable):

- **+ New style** is the first row, a dashed tile. Clicking it makes it a checked row holding one name field, filled with the carousel's title (at most 60 characters); unchecking it folds it back.
- Styles that already hold this carousel are pinned next, checked: the style's cover with the carousel's cover over its corner, the title, "Saved {date} · N slides", a **Saved** pill and the check. Unchecking one gives it a thin red ring, "Comes out when you save" and a grey pill; nothing changes until Save.
- Other styles show a cover, the title and their counts. A checked row has a 2px brand ring, a pale brand fill and a filled check, so the choice reads at a glance.
- A style that already holds 10 carousels made in Glendy is last, disabled, "Full · 10 carousels", with a dashed check.

The one button reads **Save to selected styles**. It is disabled until a check changes or the slides picked differ from what is saved, and with no slide picked.

- **One call.** The click waits for `sync.whenSaved()`, then calls `saveToStyle` (over `saveCarouselToStyles`) once with the picked slides (omitted when all are picked), the styles to add to and the styles to remove from. The list and the saved slides come from `fetchStyles` and `fetchCarouselStyleLinks`. Each style succeeds or fails on its own. A style shows the carousel's newest finished export, so the save starts an export only when the carousel has none that is finished or drawing; a later Download then shows in every style that holds it, with no new save. The sheet does not wait for the render. A retry reuses the same new-style id, so it is one style.
- **Done.** The mascot is happy. Several saved: "Saved to N styles", "Drawing the slides now." while any draws, and a row per style with **Open ›** to `/styles/$styleId`. One saved: "Saved to {style}" and **Open {style}**, with "Took it out of {style}." when one was removed. Only removals: "Took it out of {style}". If some failed: "Saved to K of N styles", an alert with each failed style's reason, and **Back to styles**, which returns to the list with the ticks kept.

### One renderer

The canvas, the export preview and the exported JPEG all come from one slide component that draws a document slide at any width. Geometry is stored as fractions of the slide, and text size is a fraction of the slide's width, so a 160px thumbnail and a 1080px export are the same picture. Export loads that component on a render-only route and screenshots it with Cloudflare Browser Rendering, one browser session per export for all slides. Browser Rendering is headless Chrome, the same engine that draws the editor, so outlines, pills that wrap across lines and line breaks come out as the creator saw them. TikTok Sans is a bundled `woff2` file that the editor and the renderer both load, so neither falls back to another font. The other fonts an html layer may use (`FONTS` in `src/lib/fonts.ts`: Inter, Archivo, Archivo Black, Anton, Bebas Neue, Oswald, Montserrat, Poppins, Space Grotesk, DM Sans, Instrument Serif, Newsreader, Playfair Display, DM Serif Display, Caveat) come from one Google Fonts stylesheet that the editor route and the render route link.

An html layer's markup is laid out at its design size, `w × 1080` by `h × 1080` CSS px, and scaled to the slide's width, so its type and graphics keep their proportions at any width. Its `photo:<id>` images resolve through the slide component's `photoSrc`, the same as a photo layer's, and its SVG ids are scoped to each drawing, so two slides' gradients never mix.

The render route is `/render/carousels/$carouselId?revision=N&slide=I&token=T`, with `I` counted from 0. It has no session. `T` is an HMAC over the carousel id, the revision and an expiry 15 minutes out, keyed from `TOKEN_ENCRYPTION_KEY` the way signed media URLs are, and the page loads its slide with `renderSlide`, which checks the token. The page shows one slide at the export size, with no other chrome, and sets `document.body.dataset.ready = '1'` once its photos and fonts have loaded, and for html layers once a frame has laid them out and their fonts and images have loaded too. Every photo the slide shows, in photo layers and html layers, comes from `/api/render/$carouselId/photos/$photoId` with the same token, which serves any photo of the carousel's conversion. The Workflow drives one page over the Chrome DevTools Protocol: it sets the viewport to the export size, opens each slide's URL, waits for `ready`, and captures a JPEG.

While Glendy writes a draft, `render_slide` uses the same route as `/render/carousels/$carouselId?attempt=A&slide=I&token=T`: `T` is an HMAC over the carousel id, the attempt and the slide, under its own purpose, and `renderSlide` draws slide `I` of `carousel.progress` while that attempt is still generating. Each photo on such a slide gets a URL signed by the same token (`/api/render/$carouselId/photos/$photoId?attempt=A&slide=I&token=T`, or `sheet=1` for the sheet). `render_carousel` uses `?attempt=A&sheet=1&token=T`, with `T` an HMAC over the carousel id, the attempt and `sheet` under a purpose of its own, and `renderSheet` draws every written slide of the progress with the same slide component at 300 px in the grid `contactSheet` gives, which also sizes the one screenshot.

The alternative was Satori, a library that turns JSX into an SVG inside the Worker without a browser. It is cheaper and faster, but it implements only part of CSS. It has no `box-decoration-break`, so a pill that wraps renders differently, and its text layout is its own, so a line can break at a different word than in the editor. Thomas asked for an export that matches the editor exactly, which rules it out.

## Agents and MCP: one operation layer

### The document

A carousel is one JSON document, checked by zod on every write. Geometry is normalized: `x` and `w` are fractions of the slide's width, and `y` is a fraction of its height. Every size (a text box's width, a shape's or html layer's width and height, the font size) is a fraction of the slide's width, so a circle stays round and text keeps its size when the shape changes.

```ts
const Id = z.string().regex(/^[a-z]{2}_[A-Za-z0-9]{8,}$/) // made by the client, so retries and optimistic UI agree
const Color = z.string().regex(/^#[0-9a-f]{6}$/)
const Font = z.enum(['TikTok Sans']) // more fonts later are new enum values, so documents never migrate

const Base = { id: Id, x: z.number(), y: z.number(), w: z.number().positive(), rotation: z.number().default(0), opacity: z.number().min(0).max(1) }
const Layer = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('text'), ...Base, // height follows the text
		text: z.string().max(500), font: Font, size: z.number().positive(), weight: z.union([z.literal(400), z.literal(700), z.literal(800)]),
		color: Color, align: z.enum(['left', 'center', 'right']), outline: Color.nullable(), background: Color.nullable(),
	}),
	z.object({ type: z.literal('shape'), ...Base, h: z.number().positive(), shape: z.enum(['rect', 'ellipse']), fill: Color }),
	// Markup Glendy wrote, for a box w × 1080 by h × 1080 CSS px. Photos in it are <img src="photo:ph_…">.
	z.object({ type: z.literal('html'), ...Base, h: z.number().positive(), name: z.string().max(80), html: z.string().max(16_000) }),
])
// zoom and a focus point (cx, cy) in the picture, and the picture's turn inside its frame. Up to 10×: crop mode keeps the picture still while the frame shrinks.
const Crop = z.object({ zoom: z.number().min(1).max(10), cx: z.number().min(0).max(1), cy: z.number().min(0).max(1), rotation: z.number().min(-180).max(180).default(0) })
// A photo in a movable frame (see "Photo layers"). photoId names a carousel_photo, whose row keeps where it came
// from and its video moment. The photo fills the box by `crop`.
// Layer also includes: z.object({ type: z.literal('photo'), ...Base, h: z.number().positive(), photoId: Id, crop: Crop })
// A slide draws its layers on a plain background. Every photo is a layer.
const Slide = z.object({ id: Id, layers: z.array(Layer).max(100) }) // back to front
const CarouselDoc = z.object({ v: z.literal(1), title: z.string().max(120), aspect: z.enum(['4:5', '1:1', '9:16', '16:9']), slides: z.array(Slide).min(1) })
```

Changes from the Phase 1 sketch, and why:

- **Crop is `{ zoom, cx, cy, rotation }`, not a box.** The crop names a zoom and a focus point, so it stays valid when the shape changes. A box would need to be recomputed for every shape. A turned picture covers its frame's bounding box in the picture's own axes, so zoom 1 still covers at any turn. `src/lib/carousel-geometry.ts` converts between a crop and the picture's place on the slide for crop mode's gestures.
- **No `slide.script` or `transcriptRange`.** The words live in the text layers, and a photo's "what you said" comes from the transcript at its row's `time_ms`. Two copies of the script would drift apart the first time someone edited one.
- **No `caption`.** A caption belongs to a post, not to the carousel: Share's Post tab holds it for that post and `postCarousel` saves it on the job, so the document has no `caption` and no `doc.setCaption`.
- **No `role` on text layers.** A slide holds any number of text boxes, as in Canva, and none is "the headline". An agent finds text by its words and position, and styling several texts at once comes with multi-select.
- **A layer points at a photo, not at a time.** What a photo layer renders is a stored image. Remove captions, uploads, and later generated images only point the layer at another photo, so the document never changes shape for them. The moment lives on the photo's row alone, so it never goes stale in the document.
- **A slide has no photo of its own.** Slides once had a `photo` and the ops `slide.setPhoto` and `slide.setCrop`, and photo layers a copy of the moment, `timeMs`. Migration 0049 removed all three, from documents, drafts, takes and the revision log, and deleted the slide photos rather than turning them into layers, since Glendy was unreleased.
- **Html layers.** Glendy draws its slides as html layers: a name ("Headline", "Badge") and markup with inline styles. Markup is a trust boundary, so `src/server/carousel/html.ts` sanitizes it wherever it enters: the generator's answer, with no img allowed at all, and every `layer.add`, `layer.update`, `slide.add`, `slide.replace`, and `pool.add` that carries one. It keeps div, span, p, b, strong, i, em, u, br, an img whose `src` is `photo:<id>`, and SVG (g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, gradients, stop, clipPath) with its presentational attributes. It drops scripts, handlers, classes, ids outside SVG, links, `<style>`, and any style declaration that loads or runs something (`url(` except `url(#id)` in an SVG paint, `image-set(`, `expression`, `javascript:`, `@import`, `behavior`, `-moz-binding`, CSS escapes). The photos inside must belong to the conversion, like a photo layer's. A `layer.update` can rename, move, resize, fade, and update sanitized markup on an html layer.
- **Photo layers.** `photoId` is required: no flow makes an empty frame. The server checks that it names a photo of the conversion. Replacing the photo resets `crop` to the default, since a crop chosen for one picture means nothing for another.
- **Limits:** no cap on slides or board frames, so a board can hold variants side by side. Each platform's slide maximum is checked when posting (`maxItems` in `src/lib/publish-rules.ts`), not in the editor. 100 layers per slide, 500 characters per text layer, 16000 characters of markup per html layer, a document of at most 256 KB. No creator reaches 100. The cap keeps an agent loop or a bad paste from writing a document too big to save.

### Operations on the document

```ts
type Op =
	| { op: 'slide.add'; after: SlideId | null; slide: Slide }
	| { op: 'slide.remove'; slideId: SlideId }
	| { op: 'slide.move'; slideId: SlideId; toIndex: number }
	| { op: 'layer.add'; slideId: SlideId; layer: Layer; index?: number }
	| { op: 'layer.update'; slideId: SlideId; layerId: LayerId; patch: Partial<Omit<Layer, 'id' | 'type'>> }
	| { op: 'layer.remove'; slideId: SlideId; layerId: LayerId }
	| { op: 'layer.move'; slideId: SlideId; layerId: LayerId; toIndex: number }
	| { op: 'doc.setAspect'; aspect: Aspect }
	| { op: 'doc.setTitle'; title: string }
```

A photo a layer names must belong to the carousel's conversion, or the op is rejected as `photo_not_found`. A pure reducer, `apply(doc, op) → { doc, inverse } | { error }`, lives in `src/lib/carousel-doc.ts`. The client runs it for optimistic updates and the server runs it as the authority, so both always agree. Every editor action maps to these nine ops:

| Person does | Ops |
| --- | --- |
| Add, duplicate, delete, move a slide | `slide.add`, `slide.add` with a copy, `slide.remove`, `slide.move` |
| Pick a moment, Use this moment, Replace, pick Original or No captions, zoom | `layer.add` or `layer.update` of `photoId` and `crop` (after `cutFrame`, `usePhotoForCarousel` or `removeCaptions` made the photo) |
| Text, Box, Circle, ⌘D or ⌘V on a layer | `layer.add` |
| Move, resize, type, restyle | `layer.update` |
| Forward, Back, Delete, ⌘X | `layer.move`, `layer.remove` |
| Slide shape, title | `doc.setAspect`, `doc.setTitle` |

### Server operations

Each one lives in `src/server/carousel/carousels.ts`, takes `actor`, parses a zod input, checks ownership through the conversion's brand, and returns `{ ok: true, … } | { ok: false, error }`.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `generateCarousel` | `conversionId`, `aspect?`, `requestId?`, `message?` (the creator's words, at most 2,000 characters; default the conversion's message, else "Turn this video into an Instagram carousel."), or `carouselId` to retry a failed one | `CarouselView` (status `generating`) | `not_found`, `not_ready` |
| `getCarousel` | `carouselId` | `CarouselView` with `doc` and `revision` | `not_found` |
| `listCarousels` | `conversionId?`, `brandId?`, `before?`, `limit` | `CarouselView[]` without `doc` or `progress`, each with its cover slide and slide count, newest first, and `next` | `not_found` |
| `applyCarouselOps` | `carouselId`, `batchId` (uuid), `baseRevision?`, `ops` (1 to 200) | `{ revision, doc }` | `not_found`, `not_draft`, `invalid_op { index, reason }` |
| `undoCarousel` | `carouselId`, `revision?` | `{ revision, doc }` | `not_found`, `nothing_to_undo`, `conflict` |
| `redoCarousel` | `carouselId` | `{ revision, doc }` | `not_found`, `nothing_to_redo`, `conflict` |
| `listCarouselRevisions` | `carouselId`, `before?`, `limit` | `{ revision, actor, opCount, undoes, createdAt }[]` | `not_found` |
| `duplicateCarousel` | `carouselId`, `aspect?`, `title?`, `requestId?` | `CarouselView` | `not_found`, `not_draft` |
| `deleteCarousel` | `carouselId` | `{ ok: true }` | `not_found` |
| `exportCarousel` | `carouselId`, `revision?` | `ExportView` (status `rendering`) | `not_found` |
| `exportZip` (the zip route) | `exportId`, `slides?` (0-based ordinals, at least one) | the stored zip, or a zip built from the chosen slides' JPEGs; the file name is the carousel's title | `not_found`, `bad_slides` |
| `exportImage` (the image route) | `exportId`, `ordinal` | one slide's JPEG and its name, `<title>-NN.jpg` | `not_found` |
| `getExport` | `exportId` | `ExportView` with the zip URL and ordered image URLs once `ready`, and `first` when it is the brand's first ready export | `not_found` |
| `cutFrame` | `carouselId`, `timeMs` | `{ photoId, timeMs }`. Cuts the frame (or reuses the stored one) without touching the document, for a photo layer | `not_found`, `not_draft`, `out_of_range`, `frame_failed` |
| `usePhotoForCarousel` (`library-photos.ts`) | `carouselId`, `assetId` | `{ photoId }`. Copies a ready upload of the same brand into the conversion's photos once; a second pick, or two at once, returns the same copy | `not_found`, `not_ready` |
| `listCarouselPhotos` (`library-photos.ts`) | `carouselId` | `{ photoId, timeMs, name }[]`: every photo of the conversion, with its moment (null for an upload) and its upload's name | `not_found` |
| `removeCaptions` | `carouselId`, `slideId`, `layerId` (a photo layer) | `PhotoEditView` (status `working`) | `not_found`, `not_draft` |
| `getPhotoEdit` | `editId` | `PhotoEditView`: status `working`, `ready` (with the new `photoId` and whether it was applied) or `failed` (with `edit_failed`) | `not_found` |
| `cancelPhotoEdit` | `editId` | `PhotoEditView` (status `cancelled`) | `not_found`, `already_finished` |
| `previewSlide` (later, for agents) | `carouselId`, `slideId`, `revision?` | A rendered JPEG, so a vision model can check its own work | `not_found` |

`invalid_op.reason` is one of `slide_not_found`, `layer_not_found`, `last_slide`, `too_many_layers`, `id_taken`, `photo_not_found`, `invalid_value`. The UI maps each to copy, such as "A carousel needs at least one slide."

### How a batch is applied

1. Parse the ops with zod. Load the carousel with its `revision`.
2. If `(carousel_id, batch_id)` already exists in `carousel_revision`, return that revision. A retried request applies once.
3. Run the reducer over the ops against the **latest** document. Ops name ids, not positions, so a batch made against an older revision still lands on the right slide. An op whose slide or layer is gone fails the whole batch with `invalid_op`.
4. In one D1 batch, write `doc` and `revision + 1` with `WHERE revision = ?`, and insert the `carousel_revision` row with the ops and their inverse. If another write won the race, go back to step 1. Two writers on one carousel are rare, so a retry loop is enough.
5. Return the new revision and the whole document. A document is small (a 20-slide carousel is about 30 KB), and returning it lets every client resync in one round trip.

Conflicts resolve last write wins, per field. If the agent changes a text's color while the creator moves it, both changes land.

### Undo and redo

- Undo is per actor. ⌘Z calls `undoCarousel` with no revision, which takes the actor's newest revision that is not undone and applies its stored inverse as a new revision with `undoes` set. History is never rewritten.
- Redo undoes that undo.
- An inverse whose target is gone (the creator undoes a layer change after the agent deleted the slide) fails with `conflict`. The toast says "That slide changed since, so Glendy can't undo it." The undo stack moves past it.
- An agent's batch is one revision. A toast "Glendy changed 3 slides · Undo" calls `undoCarousel` with that exact revision, so the creator can revert the agent without first reverting their own later edits.

### Optimistic UI

The editor holds the document and a queue of unsent batches. A gesture runs the reducer locally, renders at once, and queues its batch with a fresh `batchId`. One batch is in flight at a time.

- **Normal case:** the server answers `revision = base + 1`. Nothing else changes.
- **Someone else edited** (the answer skipped revisions): the client takes the returned document and replays its still-queued batches on top. The canvas updates in place without a reload.
- **Rejected batch:** the client drops it, replays the queue on the server's document, and shows the mapped copy in a small alert under the canvas.
- **Offline or 5xx:** the batch stays queued and retries with the same `batchId`. The save state reads "Saving…", then "Saved", or "Not saved. Retrying." after 10 seconds.
- **Live updates** while an agent works (later): the editor polls `getCarousel` every 3 seconds while the tab is visible and a run is active. A Durable Object per carousel that pushes ops over a WebSocket comes when "Ask Glendy" ships.

### Glendy's tools, ready for MCP

Every change a creator can make to a slide is also one of Glendy's tools. `src/server/carousel/tools.ts` lists them in `TOOLS`, each with a name, a description, a zod input and `run(actor, input, ctx)` over the same operations the editor calls. Glendy's chat uses them today, and the MCP server will list `TOOLS` as they are and call `runTool(actor, name, input)`, which parses the input and returns typed results and error codes.

**An agent never changes what an existing slide shows in place.** Every edit tool saves a new version of its slide: a ready take in a round of its own (`saveVersion`, `src/server/carousel/versions.ts`), from the slide as it is in the carousel or from the version `fromTakeId` names, so an agent stacks changes by passing the `takeId` the last call returned. `use_version` puts ready versions in place of their slides as one revision the creator can undo, the same `useTake` the editor's **Use this version** calls; the agent decides when. So every edit an agent makes to a slide lands in the slide's version tree, next to the designer's takes. The creator still edits slides in place in the editor.

- **Reads.** `get_carousel` gives every layer's box in px on the 1080-wide canvas, and for a photo layer its `photoId`, crop, video moment and `said`, the transcript line at that moment, so an agent can find "the slide where I talk about users". `get_transcript` gives a video's lines with their moments, by the `videoId` `get_carousel` gives, for picking a frame. `list_uploads` searches the creator's Uploads, or lists them (newest or oldest first, in a carousel or not), with how many carousels use each. `create_carousel` takes `uploadIds` to start with one full-bleed photo slide per upload. `list_versions` gives a slide's versions with their `takeId`s and which one the carousel uses.
- **Edits, each one a new version.** `add_photo`, `replace_photo`, `update_layer` (box, turn, opacity, and a photo's zoom, pan and turn inside its box), `remove_layer` and `move_layer`. A photo comes from a `PhotoSource`, one string: a moment of the video (`frame:4200`, cut once and reused), an upload (`upload:<id>`, copied into the carousel's photos) or a photo the carousel already has (`photo:<id>`). Their inputs and the ops each makes are pure, in `src/server/carousel/agent-edits.ts`. `edit_slide` takes raw layer ops on one slide, in the document's fractions, for anything else, such as words or colors; an op on another slide, or one that adds, removes or moves a slide, is `not_one_slide`. A `batchId` makes a retry return the same version. A version is named by `name`, or after the change.
- **The carousel itself.** `use_version`. `update_carousel` adds, deletes and reorders slides, retitles the carousel and changes its shape, as one revision; an op that changes an existing slide's content (`layer.*`, `slide.replace`) is `slide_edit_needs_version`. `undo_carousel` (an exact revision, or the actor's newest change) and `redo_carousel`.
- **The rest.** `remove_captions` makes a caption-free copy of a layer's photo without changing the slide, and `get_photo_edit` reads it; `replace_photo` with `photo:<id>` then puts it in a version.

Boxes are px because Glendy writes slides in px; the tools turn them into the document's fractions and keep them on the canvas. Still to come with the MCP server: `list_carousels`, `generate_carousel`, `export_carousel`, `get_export`, `preview_slide`, a `photoUrl` per photo, and the actor's `via` (`agent`, `mcp`) and `runId` on each revision. Today a `use_version` by Glendy is recorded as the creator's own revision.

**Where Glendy uses them.**

- **The editor's chat** (`docs/design/slide-takes.md`). The chat is a tool loop with every tool in `TOOLS`, plus `make_versions` and the draft's `list_styles` and `get_style`, and the model picks which to call. A restyle is those generic tools in a row: `list_styles`, `get_style`, `make_versions` on every slide with the style written into each direction, then one `use_version` with every version (`slide-takes.md`, "Restyle") (`src/server/carousel/ask-agent.ts`). "Put the frame where I show the dashboard on slide 2", "zoom into the photo" and "make it see-through" are precise changes, each a version Glendy makes with the edit tools; "new ideas for slide 3" calls `make_versions`, and a designer writes versions in the background. Glendy decides when to call `use_version`. The first turn sees every slide's layers in px with their ids, the transcript and the newest uploads; later turns can call `get_carousel` again. The loop fills in `carouselId`, and a `batchId` from the ask and the call, so the model never names another carousel and a retried step makes a version once; each version it makes shows as a round under the chat turn. A call that fails answers the model with its error code, and the model fixes it or says so. The tools' schemas are sent without `strict`, which allows only 16 union-typed fields in one request; `runTool` checks each input when it runs. The editor reads the carousel again once the chat settles.
- **Versions.** A take writer can draw a photo layer from a frame or an upload the direction names, and zoom, pan or fade a photo it keeps. The planner sees the transcript and uploads, so a direction can name them.
- **The draft.** `write_slide` layers can be photos, from the video or the creator's uploads (listed in the run's context). The Workflow resolves each source before it replays the conversation, so the replay stays pure, and the render route signs each draft photo for the slide or sheet its token is for.

## Data model

### One JSON document per carousel, plus an edit log

Thomas cares most about this part. Four shapes were compared:

| Shape | Good | Bad |
| --- | --- | --- |
| **A. Rows per slide and layer** (`carousel_slide`, `slide_layer`) | SQL can query single layers | Every op touches several rows, a reorder rewrites positions, layer types need nullable columns or JSON anyway, undo needs inverses per row. An earlier editor built this and has no undo or conflict handling |
| **B. JSON document in D1, append-only op log** | One row read and one guarded write per batch, atomic with the log row, cheap undo and attribution | No SQL into slides |
| **C. JSON document in R2, pointer in D1** | Huge documents | Two stores to keep consistent, slower reads. Documents are small |
| **D. A Durable Object per carousel** | Live multiplayer, writes ordered for free | More infrastructure, a second source of truth |

**B** is the choice. Nothing needs SQL into a slide: no query asks "which carousels use frame 0:08". A whole document is a few tens of KB, far under D1's 2 MB row limit, and every op already names ids. D stays as the upgrade path for live co-editing with the agent. The Durable Object would hold the same document and reducer and write through to the same tables.

```
video_conversion 1──* carousel 1──* carousel_revision
                 │        1──* carousel_export 1──* carousel_export_image
                 │        1──* photo_edit
                 │        1──* carousel_conversation 1──* carousel_message
                 1──* carousel_photo (photo layers point at these by photoId)
```

### `carousel`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `conversion_id` | text fk `video_conversion` cascade | |
| `brand_id` | text fk `brand` cascade | Copied from the conversion so lists and ownership checks need no join |
| `created_by_user_id` | text fk `user` | |
| `status` | text fk `carousel_status` | `generating`, `draft`, `failed` |
| `attempt` | int | The Workflow instance id is `${id}-${attempt}`, as for conversions |
| `error_code`, `error_detail` | text null | A `CarouselError`, and the provider's message for support |
| `title` | text | A copy of `doc.title`, written in the same statement, for lists |
| `revision` | int | 0 while generating. The optimistic lock |
| `doc` | json null | Null until the first draft |
| `model` | text null | The model that wrote the draft |
| `progress` | json null | While generating, how far the draft has come (see "States and failures"). Null otherwise |
| `created_at`, `updated_at` | ms | |

Indexes `(conversion_id, created_at)` and `(brand_id, updated_at)`.

### `carousel_revision`

| Column | Type | Notes |
| --- | --- | --- |
| `carousel_id` | text fk `carousel` cascade | |
| `revision` | int | pk `(carousel_id, revision)` |
| `batch_id` | text | The client's uuid. Unique `(carousel_id, batch_id)` makes a retried batch apply once |
| `actor_via` | text fk `actor_via` | `web` and `system` (the draft) in v1. `agent` and `mcp` later |
| `actor_user_id` | text fk `user` | |
| `run_id` | text null | The agent run or MCP session |
| `ops`, `inverse` | json | The batch as sent, and the batch that reverts it |
| `undoes` | int null | The revision this one undoes |
| `created_at` | ms | |

Revision 1 is the generated draft (`system`, empty ops). The log explains how the document changed. It does not rebuild old documents. "Restore version from yesterday" would add periodic snapshots later. A long session writes about 0.5 KB per revision, so the log needs no pruning in v1.

### `carousel_conversation` and `carousel_message`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_conversation` | `id`, `carousel_id` fk cascade, `title`, `created_by_user_id` fk `user`, `live` json null, `created_at`, `updated_at` | The draft's is `draft-{carouselId}`, "Convert to carousel". `live` is Glendy's reply in flight ("Conversations", migration `0020_carousel_live_reply`). Index `(carousel_id, created_at)` |
| `carousel_message` | `id`, `conversation_id` fk cascade, `seq`, `role` fk `message_role` (`user`, `assistant`), `content` json, `created_at` | Unique `(conversation_id, seq)`. `content` is the row's TanStack AI messages (`ModelMessage`), with each image as `{ type: 'image', source: { type: 'r2', key, mimeType } }` |

### `carousel_photo` and `photo_edit`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_photo` | `id`, `conversion_id` fk cascade, `brand_id`, `origin` fk `photo_origin` (`frame`, `edit`, `library`; later `generated`), `time_ms` null (an edit copies its source's), `from_photo_id` null, `asset_id` null fk `brand_asset` set null (for `library`), `edit` null (`remove_captions`), `r2_key`, `width`, `height`, `created_at` | Unique `(conversion_id, time_ms)` where `origin = 'frame'`, so a moment is cut once, and `(conversion_id, asset_id)` where `origin = 'library'`, so an upload is copied once (migration 0048). A `library` photo has its own R2 copy under the photos prefix. Belongs to the conversion, so versions and duplicates share photos |
| `photo_edit` | `id`, `carousel_id` fk cascade, `slide_id`, `layer_id`, `source_photo_id`, `edit` (`remove_captions`), `status` fk `photo_edit_status` (`working`, `ready`, `failed`, `cancelled`), `result_photo_id` null, `applied` bool, `error_code`, `model`, `attempt`, `created_at`, `finished_at` | The Workflow instance id is `${id}-${attempt}`. One `working` edit per photo layer at a time (migration 0049) |

### `carousel_export` and `carousel_export_image`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_export` | `id`, `carousel_id` fk cascade, `revision`, `aspect`, `status` (`rendering`, `ready`, `failed`), `error_code`, `zip_r2_key` (unused: the zip has a fixed key), `created_at`, `finished_at` | Unique `(carousel_id, revision)`: one export per revision |
| `carousel_export_image` | `export_id` fk cascade, `ordinal`, `r2_key`, `width`, `height` | pk `(export_id, ordinal)`. `mediaFromExport` copies the picked ones into `media` rows, which a post uses |
| `publish_job.carousel_export_id` | fk `carousel_export` set null, indexed | The export a post was made from, null for uploaded files. `listPublishJobs({ carouselId })` lists a carousel's posts |

`carousel_status`, `actor_via`, `photo_origin`, `photo_edit_status`, `message_role` and the export status are lookup tables, as the README requires.

### R2

```
brands/{brandId}/conversions/{conversionId}/photos/{photoId}.jpg        slide photos: cut frames and edits
brands/{brandId}/carousels/{carouselId}/exports/{exportId}/{nn}.jpg     exported slides
brands/{brandId}/carousels/{carouselId}/exports/{exportId}/carousel.zip  the download
brands/{brandId}/carousels/{carouselId}/exports/{exportId}/doc.json    the document as exported
brands/{brandId}/carousels/{carouselId}/drafts/{attempt}/{toolUseId}.jpg a slide Glendy rendered to check it
```

Photos sit under the conversion because every carousel of that conversion can use them. Deleting a carousel deletes its rows, its export files and its draft renders. Deleting the conversion deletes its photos and every carousel's files.

## Lessons from a real video

On 2026-11-16 an Instagram Reel from @youraveragetechbro, 2:56 long with 60 transcript lines, went through Phase 1 in local dev and opened in an early version of the editor. Three things it showed shaped the design:

1. **The timeline must window long videos.** At 2:56 with 60 lines, every transcript block is a few pixels wide and shows no words. On a phone the whole track reads as one blank pill. The fix is the 30-second window with an overview bar, in "Pick a frame".
2. **Creators burn captions into their videos.** This Reel has its own subtitles ("I merge code") and a title card at the top. Text in the lower third lands on them. A photo layer's Zoom can crop a caption band out, and **Remove captions** erases them on request (see "The photo panel: Remove captions").
3. **Whisper lines are fragments, not slide lines.** One line ends mid-thought ("…which sounds crazy, but by following"). The model has to merge and rewrite lines into short slide text.

## Design language

The editor follows the soft UI from PR #28: pill buttons and segmented controls, `rounded-3xl` panels with `shadow-soft`, `rounded-2xl` thumbnails and canvas, and `zinc-50` behind the canvas so the slide reads as the object. It uses `Button`, `buttonClass()`, `INPUT`, `Picker`, `TEXTAREA` and `CARD` from `src/components/ui.tsx`. Selection, guides and the frame handle use `brand-500` and `brand-600`. The one filled button per screen is **Share**.

Whimsy goes where the creator waits or wins, once per screen:

| Screen | The moment |
| --- | --- |
| Writing your slides | Glendy's cursor on the slide it works on, and the mascot thinking in its panel |
| Couldn't write slides | "Even beans have off days.", after the error and the fix |
| Editor | None. The editor is a tool, and its delight is speed |
| First export | The mascot wiggles. Confetti, once per brand, `motion-safe:` only |
| Empty carousel list | The Phase 1 empty state, unchanged |

Accessibility:

- Every canvas layer is a focusable element with a label ("Text: Ship before you feel ready"). Tab moves between layers, the arrows nudge, and Enter edits.
- Slide thumbnails are buttons with `aria-current`. A reorder announces "Slide 3 moved to position 2" in a live region.
- The frame handle is a slider whose value text includes the spoken line.
- Animation runs only under `motion-safe:`.
- UI text meets AA. Text over a video frame is the creator's choice. The default style (white with a black outline) stays readable on light and dark frames alike, because the outline separates every letter from the photo. A "hard to read" hint is listed as later.

## What an earlier editor taught

The carousel editor of an earlier app is the closest prior work. Glendy keeps three of its ideas: a chat agent beside the canvas, one shared text-layout module for the editor and the renderer, and a Chromium screenshot for export. Glendy avoids four of its problems:

- **Two write paths.** Its agent tools write to the database directly while the UI goes through tRPC, so validation exists twice. In Glendy, every client goes through `applyCarouselOps`.
- **No undo, no history, last write wins without a check.** Glendy logs every batch with its inverse and guards writes with a revision.
- **Mixed units.** It stored a normalized center, a percent width and a font size in canvas pixels, so the font size changes meaning when the shape changes. Glendy stores every size as a fraction of the slide's width.
- **A table column per style property.** Its text blocks are rows, so a new layer type needs a migration. Glendy's layers are a zod union in one document.

## Delivery

1. This document.
2. `src/lib/carousel-doc.ts`: the schemas, the reducer and its inverses, with unit tests.
3. The tables, the document operations (`applyCarouselOps`, undo, redo, reads), and photos (`cutFrame` and an ffmpeg route that cuts several frames per call).
4. The `CAROUSEL` Workflow and `generateCarousel`. Convert opens the first carousel's editor, whose loading screen shows the video's prep.
5. The editor on real data at `/carousels/$conversionId/$carouselId`.
6. Export: the render route, `exportCarousel` and the Share sheet.
7. Remove captions: `photo_edit`, the `PHOTO_EDIT` Workflow and its card in the panel.
8. Later: MCP adapters, then agentic editing and "Ask Glendy".

## Decisions

Thomas answered two rounds of questions on 2026-11-16 and more on 2026-11-18. Where a later answer changed an earlier one, the later one wins.

1. **Glendy generates the first carousel** from the selected video, automatically when it is prepped. The creator then edits by hand. Agentic editing comes later.
2. **The model** is Claude Sonnet 5.5 through Cloudflare AI Gateway, called with TanStack AI.
3. **The export matches the editor exactly,** so it renders in Browser Rendering, not Satori.
4. **Fonts.** TikTok Sans only. Custom fonts come later.
5. **Default text style.** TikTok Sans, white, black outline, no background.
6. **Posting goes through the publish jobs.** Share's Post tab makes one call, `postCarousel`, which saves the same publish jobs the composer makes and, once the export is drawn, turns the slides into `media` rows like any upload (`mediaFromExport`). The editor holds no hosting or publishing code, and the server owns the post from Post to the end (2026-12-09, Thomas: the creator can close the dialog right after Post).
7. **No cap** on versions per conversion.
8. **Slides show stored photos.** A frame is cut when the draft is generated and when the creator presses Use this moment. Dragging the timeline only previews. (On 2026-11-16 frames were cut only at export. Thomas reversed that on 2026-11-18, so the slide points at the image it renders.)
9. **Phones get full editing,** on a Canva-style infinite canvas that desktop shares.
10. **Text is free-form.** A slide has any number of text boxes, each with its own position and style. The draft's model output is a list of texts per slide, not a headline and a body, and layers have no `role`.
11. **Remove captions is one option, never automatic,** in the panel (direction A on the canvas; it moved from the slide panel to the photo layer's panel in migration 0049). It is one call to `openai/gpt-image-2.6-flare` through AI Gateway's catalog (`env.AI.run`), run in the background, with no agent. The tool loop covers the draft, not this call (see "How it runs").
12. **A new moment shows its frame as it is.** After Remove captions, moving the photo to another moment does not re-run it. The creator presses Remove captions again if they want.
13. **The first prompt is bare bones:** "Convert this video into a carousel", plus how to read the inputs. No rules on slide count, hooks, calls to action or text length. The model picks the slide count within the document's 1 to 20. A creator's own instructions make it more opinionated later.
14. **The draft is designed, not just written** (2026-12-01, iteration 1 of the agentic generator). Claude Haiku 5.5 plans the carousel, then designs each slide as html layers so the look follows the style; the loading screen shows its steps and the slides as they are built. This replaces 2 and 13 for the draft, and html layers may use the fonts in `FONTS` beside TikTok Sans. Editing a draft with Glendy, generated graphics, person photos and new export formats come later.

15. **The draft is written by an agent, in code** (2026-12-01, iteration 2). The fixed pipeline of iteration 1 made near-identical slides (a video frame, a fade, a badge, a headline). Glendy now studies the style, plans a story from the transcript, and builds each slide entirely in HTML, CSS and SVG with no video frame, rendering and fixing it until it is good, as a tool loop of one model turn per Workflow step. Slides have no photo; a person placeholder is a typed layer. Every run is saved as the carousel's first conversation, and later conversations start fresh. The loop runs on TanStack AI's `chat()` and stores its conversations in TanStack's provider-neutral message shape, so the draft model can move to another provider by changing its adapter (it ran on `@anthropic-ai/sdk` at first). This replaces the pipeline of 14; 10 still holds for text layers, which have no role.

16. **The style is a tool, not a link** (2026-12-01, iteration 3). The run starts from the creator's message, such as "Turn this video into an Instagram carousel in my style, Cozy.", and Glendy finds the style it names with `list_styles` and `get_style`. `video_conversion.style_id` and the `carousel.style` snapshot are gone (migration `0019_agentic_style`); the conversion keeps the creator's message for its first draft instead. A style can now be named in any conversation, which agentic editing ("redo this in style X") will use. A draft no longer keeps a style it read after the style is deleted: a retry finds it gone.

17. **No person placeholders** (2026-12-08, Thomas's call). The generic person icon was a stand-in until real images. Glendy no longer draws a person in any form, the `role` field is gone from html layers, and migration 0047 deleted every stored person layer from documents, drafts, takes and revisions. Real photos of the creator, or of a generated person, come as their own project. This replaces the person placeholder of 15.

18. **A video moment belongs to a photo, not to a slide** (2026-12-08, Thomas's call). A slide has no photo of its own; every photo is a layer, and its moment lives only on its `carousel_photo` row. The frame timeline shows only while a photo layer from the video is selected, and Remove captions works on that layer. Glendy was unreleased, so migration 0049 deleted the slide photos and their edits instead of converting them.
19. **Resize, turn and crop like Canva** (2026-12-09, Thomas's call). A selected layer gets corner, side and turn handles, and a photo's side crops it with the picture held still. A double-click opens crop mode, where the picture moves, zooms and turns inside a frame that crops; the picture always covers the frame. The crop gained `rotation` and zoom up to 10×, so crop mode and the export draw the same picture. The handles sit outside the slide's clip, so a full-bleed layer's handles stay whole.
20. **Glendy can do what the creator can** (2026-12-09, Thomas's call). Glendy's photo and layer changes are tools over the editor's operations (`src/server/carousel/tools.ts`), listed for the MCP server to come. In the editor's chat Glendy has every one of these tools and `make_versions`, and picks which to call: a change straight to the carousel, versions to pick from, or both; versions and drafts can show frames of the video and uploads as photo layers. This replaces "the draft's slides have no photos".
21. **Agents edit slides in versions** (2026-12-09, Thomas's call). An agent never changes what an existing slide shows in place: every edit Glendy or an MCP client makes to a slide is a new version of it, and `use_version` puts a version in the carousel, when the agent judges it right. Agents still add, delete and reorder slides, retitle the carousel, change its shape, undo and redo directly. The creator still edits slides in place. This replaces decision 20's edits straight to a slide.

Defaults chosen in the design without Thomas, easy to change:

- The draft starts on its own when the video is prepped, not from a button.
