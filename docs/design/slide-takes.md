# Slide takes

A creator asks Glendy in chat for other designs of a slide, called versions. (The code calls them takes.) They ask in a slide's room, or in the editor's chat by naming the slide. Versions come back in rounds. Within a round they are grouped by the take they came from. **Use this version** puts a take in the carousel as one edit the creator can undo.

## The chat

One chat per carousel, the same in the editor's Glendy panel and in every slide's room, in the same place on both. It shows the conversation that wrote the draft, Glendy's note that the draft is ready, and then every ask, oldest first.

- **An ask.** The creator's message with its chips, then Glendy's reply and how each of its rounds is doing: "1 ready · 2 writing", then "✓ 3 versions in Round 1". An ask that went to several slides has one line per slide, "Slide 3 · 1 writing". While Glendy plans, the chat shows "Thinking…". A failed ask says so and offers **Try again** where it was asked. Enter sends, Shift+Enter adds a line. The composer is disabled while an ask is planning.
- **Chips.** An ask from a room shows the slide ("Slide 3") or the picked takes ("R1 · Big number"). An ask from the editor shows the slides Glendy understood, once it has worked them out.
- **Version cards.** Once a round has nothing writing, its ready versions show under the reply as cards: one quiet row with the slide, its name, "Round 1 · slide 3" (with "· in the carousel" for the one in use), and a chevron. The whole row is a link, named "View edits: Light mode, slide 3" for screen readers, that opens its slide's room with that version picked (`?take=`). The card is too small to judge a version, so it is put in the carousel from the room's preview.
- **Scrolling.** The chat stays on its newest line as it grows, unless the creator scrolled up.

## Asking from the editor

The creator types in the editor's chat with no slide open, such as "Edit slide 1 to make it light mode" or "Make slides 1 and 3 light mode". Glendy works out the slides: by number, "the hook" or "the cover" for slide 1, "the last slide", or what a slide says when only one fits. Each slide gets its own round, with the same count rules as an ask in a room, from the slide as it is. The editor stays open while the versions are written, and the chat shows each slide's progress. Once a slide's round is done, its cards open its room. In a room's strip, the other slides being written have a dashed outline. When Glendy can't tell which slide, or the ask is for versions of every slide at once, it answers with a question and nothing starts.

**Restyle.** The one ask that changes every slide: "update the carousel to fit my yatb style". Glendy calls `restyle_carousel` with the style's name. The name matches the creator's style with that id, else the one title equal to it, else the one title it contains or is part of, ignoring case, quotes and spaces (`matchStyle`, `src/server/carousel/ask-agent.ts`). None, or more than one, answers `style_not_found` or `style_ambiguous` with the titles that could fit, and Glendy asks which with `ask_questions`; nothing starts. A match starts a round of one take on every slide, named after the style, from the slide as it is, with the style on the request, so the writer sees the style's instructions and reference images as `get_style` shows them. The chat shows each slide's progress like any round. Once no take is writing, every ready take whose slide is unchanged goes in the carousel as one revision, so one **Undo** takes the whole restyle back, and every slide keeps its earlier versions in its room. A slide the creator changed meanwhile keeps their change. Glendy's reply then says what changed, such as "restyled all 7 slides in yatb." "What styles do I have?" is answered with `list_styles`.

Using a version from a card in the editor puts it in the carousel as in the room, and the editor shows it. Undo in the editor's header undoes it.

## The focus room

The editor shows **Edit this slide** beside the focused slide's label. It opens `/carousels/{conversionId}/{carouselId}/slides/{slideId}`, the slide's focus room, where the creator edits the slide with Glendy. The room keeps the editor's rail and Glendy's panel, so the chat stays where it is. Below lg, the chat sits under the room. The app nav hides there as it does in the editor.

- **The chat.** An ask from the room is about this slide. Before the slide has any ask, **Show me new versions** sends that message.
- **The header.** **← All slides** goes back to the editor. The slide strip switches slides. **Rounds | Tree** switches views and is kept in the URL (`?view=tree`). A slide's room opens with a take picked from `?take=`.
- **Preview.** The picked take, large. With nothing picked, the newest version Glendy is working on, drawn live under "Writing…", or else the slide as it is in the carousel. **Use this version** shows when one ready take is picked that is not already in use.
- **Rounds.** Newest round first: "Round 2: “make the number huge” · just now", then one row per parent ("from Big number → its takes"). A take being written is drawn live with "Writing…", the way the first draft is: `SlideSlot` from `live-slots.tsx` shows each layer once Glendy's cursor has dragged out its box, then scans the saved slide while Glendy checks it. On a card, narrower than 160 px, the pointer goes without its name tag. A failed one shows **Try again** and "Couldn’t make it". The take in the carousel is ringed and labelled "· in use".
- **Tree.** The same takes, top down from the Original, with the path to the take in use in blue.
- **Picking.** A click picks one take; ⌘-click or Ctrl-click adds or removes one. The next ask starts from the picked takes, or from the slide as it is when none is picked.
- **Use and undo.** Use this version, in the preview, shows a toast, "Slide 3 now uses Big number", with **Undo**, which undoes exactly that revision.

## How many takes

Glendy decides, in the plan call: the number the creator asks for, for each parent (each slide, for an ask from the editor); 1 when they refine one take with a specific change; 3 for an open ask; none, and only a reply, when they are not asking for a design. `clampPlan` (`src/lib/takes.ts`) bounds the answer to 6 takes a parent and 12 a round, dropping the last parents first. An ask from the editor is bounded the same way with its slides as the parents, so it makes 12 takes at most across its slides. A plan that names only unknown parents fails the request with `takes_failed`; in the editor's chat, `make_versions` answers the model with `slide_not_found` instead. There is no count button and no regex fallback.

## Operations

All in `src/server/carousel/takes.ts`, with server functions in `functions.ts`. Each takes the actor.

| Operation | Does | Errors |
| --- | --- | --- |
| `askForTakes({ carouselId, slideId, requestKey, text, parentTakeIds })` | An ask in a slide's room. Saves it and starts the `TAKE_REQUEST` Workflow. The same `requestKey` returns the first request. With no parents, the take equal to the slide as it is starts it, saved as a new Original if no take matches. Returns `requestId` and `parentTakeIds`. | `not_found`, `not_draft`, `take_not_ready` |
| `askGlendy({ carouselId, requestKey, text })` | An ask from the editor's chat. Saves it and starts the `CAROUSEL_ASK` Workflow. The same `requestKey` returns the first ask. Returns `askId`, `status` and `slideIds`, which stay empty until Glendy has worked out the slides: poll `getCarouselChat` for the turn with this id and open its first round's slide. | `not_found`, `not_draft` |
| `getCarouselChat({ carouselId })` | The chat (`ChatView`): the draft's `messages`, every ask as a `turn` with its `rounds` (slide, round number, takes with `inUse`), the slides being `writing`, and `busy` while anything plans or writes. The editor polls it every 800 ms while `busy`. | `not_found` |
| `getSlideTakes({ carouselId, slideId })` | The room: the `chat`, the slide's `takes` and `rounds`, the strip, and `inUseTakeId`. A take being written has `doing`: `writing` with `preview`, the layers written so far, then `checking` once its slide is saved. The focus room polls it every 800 ms while `chat.busy`. | `not_found` |
| `retryTake({ takeId })` | Writes a failed take again as attempt + 1. A double click bumps it once. | `not_found`, `not_draft`, `not_failed` |
| `useTake({ takeId, batchId })` | One `slide.replace` revision by the actor through `applyCarouselOps`, so `undoCarousel` reverts it and the slide keeps its id. Returns the `revision` and the `doc`. | `not_found`, `take_not_ready`, `not_draft`, `invalid_op` |

Round numbers and "in use" are derived, never stored. A round is a take_request with takes, numbered by age per slide, so a chat-only ask takes no number. The take in use is the newest ready take whose `content_hash` equals the hash of the slide in the carousel (`slideHash`: canonical JSON of its photo and layers). Undo, redo and hand edits move it with no bookkeeping. After a hand edit no take is in use, and the next open ask saves the slide as a second Original.

## Workflows

`src/server/carousel/take-workflows.ts`. Model failures are returned from steps, not thrown, so a retried step never pays for them twice.

- **`CarouselAskWorkflow`** (`glendy-carousel-ask`, instance = ask id): load, open (the ask's conversation, `ask-<askId>`, with the creator's words as message 0), then up to 10 turns of a tool loop (`askTurn`, `src/server/carousel/ask-agent.ts`), one model call per step. The model gets every tool in `TOOLS` (see "Glendy's tools, ready for MCP" in `carousel-editor.md`), `make_versions`, the draft's `list_styles` and `get_style` (answered by `styleAnswer`, `src/server/carousel/analysis.ts`, as in the draft; the chat sends no images, so each reference image is a line saying so), and `restyle_carousel`. Each turn starts with every slide's words, numbered, its layers in px with their ids, the transcript, the newest uploads and the chat so far. The loop runs the calls in order and saves each result as it comes, so a retried step runs no call twice. `make_versions` gives each slide it names, if it is still in the carousel, the Original as in `askForTakes` and a `take_request` with the ask's id, a fixed id from the ask, the call and the slide, and its takes already planned, then starts one `TakeRequestWorkflow` per slide, which finds its plan stored and asks the model nothing. A slide that is not in the carousel answers the model with `slide_not_found`. `restyle_carousel` starts the same rounds on every slide, with the style's id on each request, and answers nothing yet: the turn returns `restyling`, and the Workflow sleeps 5 seconds and runs the turn again, which finds the started requests by their keys and asks the model nothing. Once no take is writing, or 10 minutes after the rounds started, it applies the ready takes in one `applyCarouselOps` batch whose id comes from the ask and the call, so a retried step lands it once, and its result lists the slides `restyled`, `failed`, `unfinished` (still writing at the cutoff) and `changed`. Each later turn also starts any of its requests still `planning`, in case the step that saved them died first, and a slide deleted meanwhile holds nothing up. The writer gets the style's first 4 reference images. Finish: Glendy's last words are the reply, stored with the slides it started versions of, and the ask is `planned`. Only a model failure fails the ask.

**Agents work in versions.** An agent never changes a slide in place. Each edit tool call (`src/server/carousel/tools.ts`) saves a new version with `saveVersion` (`src/server/carousel/versions.ts`): a `take_request` that is `planned` already, with the ask's id when it came from the chat and the creator's words as its text, and one ready take, `generated`, made from the slide as it is (its Original, as in `askForTakes`) or from the version `fromTakeId` names. Its ids come from the call's `batchId`, so a retry returns the same version. It shows as a round of its own, in the chat and in the slide's room. `use_version` puts a version in the carousel with `useTake`, as one revision.
- **`TakeRequestWorkflow`** (`glendy-take-request`, instance = request id): load, plan (one forced `plan_takes` call; the plan is stored on the request before anything acts on it), commit (one `slide_take` row per planned take at a fixed id, status `writing`, and the request `planned`, in one batch), start (one `TakeWorkflow` per take).
- **`TakeWorkflow`** (`glendy-take`, instance `{takeId}-{attempt}`): write (forced `write_take`, streamed: `askTool` with `onArgs` reads the `input_json_delta` events, and the layers complete so far are built with `buildTake` and saved to `preview` at most every 300 ms; the write that saves the slide clears `preview`; a slide this attempt already saved is kept), render (the take's render route in Browser Run, stored at `takeImageKey`), check (forced `check_take` on the render; it may rewrite the slide), a second render only when the check rewrote it, then finish (hash and `ready`). Two renders at most, and the stored picture is always of the saved slide. Every write is guarded by `(id, attempt, status = 'writing')`, so a stale attempt changes nothing.

The writer sees the parent's layers in px with their ids, the parent's render when it has one, the request's style when it has one (a style deleted meanwhile fails the take), the ask, the take's name and direction, and its siblings' names. A layer it marks `keep` is the parent's layer as it was, moved to the new box: that is how photos, people and the creator's own text survive, since Glendy never writes `<img>`. `buildTake` in `take-agent.ts` does this, and keeps the parent's photo and the slide id.

## Data

| Table | Holds |
| --- | --- |
| `carousel_ask` | One ask from the editor's chat: `request_key` (unique per carousel), `text`, `status` (`planning`, `planned`, `failed`; lookup `take_request_status`), `plan` (Glendy's `reply` and the takes per slide id), `error_code`, `model`. |
| `take_request` | One ask on one slide: `slide_id`, `ask_id` (the carousel_ask it is one slide of; null for an ask in a room), `style_id` (the creator's style a restyle writes it in; no foreign key, like `ask_id`), `request_key` (unique per carousel), `text`, `parent_take_ids`, `status` (`planning`, `planned`, `failed`; lookup `take_request_status`), `plan` (Glendy's `reply` and the takes per parent), `error_code`, `model`. |
| `slide_take` | One design of one slide: `request_id` and `parent_take_id` (both null only for an Original), `ordinal`, `origin` (`original`, `generated`; lookup `take_origin`), `name`, `direction`, `status` (`writing`, `ready`, `failed`; lookup `take_status`), `attempt`, `slide`, `preview` (the layers written so far, only while the slide is not saved), `content_hash`, `error_code`. |

Migration 0044 adds `take_request`, `slide_take` and their lookups, 0045 adds `slide_take.preview`, 0046 adds `carousel_ask` and `take_request.ask_id`, and 0058 adds `take_request.style_id`. After the draft's conversation, the chat is a projection of `carousel_ask` and the `take_request` rows with no `ask_id`, so nothing is written to `carousel_message`: the showcase never sees it and a retried draft never wipes it. Takes are not copied by Duplicate and stay behind when their slide is deleted; they go with the carousel.

## Error codes

`TakeError` in `src/lib/carousel.ts`: `takes_failed` (the model, for a plan or a take) and `render_failed` (the render). The UI maps them to copy.

## Not in the MVP

A style picker, blank, duplicated or hand-edited takes, rename, delete, compare, and re-rooting deep trees. From the editor's chat: changing every slide at once other than a restyle, adding, removing or moving slides, editing a slide's words without versions, and option buttons when Glendy asks which slide. The editor's chat is not on phones yet.
