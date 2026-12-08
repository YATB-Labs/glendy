# Slide takes

A creator opens one slide of a carousel and asks Glendy in chat for other designs of it, called versions. (The code calls them takes.) Versions come back in rounds. Within a round they are grouped by the take they came from. **Use this version** puts a take in the carousel as one edit the creator can undo.

## The focus room

The editor shows **Edit this slide** beside the focused slide's label. It opens `/carousels/{conversionId}/{carouselId}/slides/{slideId}`, the slide's focus room, where the creator edits the slide with Glendy. The app nav hides there as it does in the editor.

- **Chat, on the left.** One chat per carousel, oldest first, with every slide's asks. Each ask shows its chips: "Slide 3" when it started from the slide as it is, or the picked takes ("R1 · Big number"). Glendy answers with its reply and how the round is doing: "1 ready · 2 writing", then "✓ 3 versions in Round 1". While Glendy plans, the chat shows "Thinking…". A failed ask says so and offers **Try again**. Enter sends, Shift+Enter adds a line. The composer is disabled while an ask is planning. Before the slide has any ask, **Show me new versions** sends that message.
- **The header.** **← All slides** goes back to the editor. The slide strip switches slides. **Rounds | Tree** switches views and is kept in the URL (`?view=tree`).
- **Preview.** The picked take, large. With nothing picked, the newest version Glendy is working on, drawn live under "Writing…", or else the slide as it is in the carousel. **Use this version** shows when one ready take is picked that is not already in use.
- **Rounds.** Newest round first: "Round 2: “make the number huge” · just now", then one row per parent ("from Big number → its takes"). A take being written is drawn live with "Writing…", the way the first draft is: `SlideSlot` from `live-slots.tsx` shows each layer once Glendy's cursor has dragged out its box, then scans the saved slide while Glendy checks it. On a card, narrower than 160 px, the pointer goes without its name tag. A failed one shows **Try again** and "Couldn’t make it". The take in the carousel is ringed and labelled "· in use".
- **Tree.** The same takes, top down from the Original, with the path to the take in use in blue.
- **Picking.** A click picks one take; ⌘-click or Ctrl-click adds or removes one. The next ask starts from the picked takes, or from the slide as it is when none is picked.
- **Use and undo.** Use this version shows a toast, "Slide 3 now uses Big number", with **Undo**, which undoes exactly that revision.

## How many takes

Glendy decides, in the plan call: the number the creator asks for, for each parent; 1 when they refine one take with a specific change; 3 for an open ask; none, and only a reply, when they are not asking for a design. `clampPlan` (`src/lib/takes.ts`) bounds the answer to 6 takes a parent and 12 a round, dropping the last parents first. A plan that names only unknown parents fails the ask with `takes_failed`. There is no count button and no regex fallback.

## Operations

All in `src/server/carousel/takes.ts`, with server functions in `functions.ts`. Each takes the actor.

| Operation | Does | Errors |
| --- | --- | --- |
| `askForTakes({ carouselId, slideId, requestKey, text, parentTakeIds })` | Saves the ask and starts the `TAKE_REQUEST` Workflow. The same `requestKey` returns the first request. With no parents, the take equal to the slide as it is starts it, saved as a new Original if no take matches. | `not_found`, `not_draft`, `take_not_ready` |
| `getSlideTakes({ carouselId, slideId })` | The carousel's chat (`turns`), the slide's `takes` and `rounds`, the strip, `inUseTakeId`, and `busy` while anything plans or writes. A take being written has `doing`: `writing` with `preview`, the layers written so far, then `checking` once its slide is saved. Clients poll it while `busy`; the focus room polls every 800 ms. | `not_found` |
| `retryTake({ takeId })` | Writes a failed take again as attempt + 1. A double click bumps it once. | `not_found`, `not_draft`, `not_failed` |
| `useTake({ takeId, batchId })` | One `slide.replace` revision by the actor through `applyCarouselOps`, so `undoCarousel` reverts it and the slide keeps its id. | `not_found`, `take_not_ready`, `not_draft`, `invalid_op` |

Round numbers and "in use" are derived, never stored. A round is an ask with takes, numbered by age per slide, so a chat-only ask takes no number. The take in use is the newest ready take whose `content_hash` equals the hash of the slide in the carousel (`slideHash`: canonical JSON of its photo and layers). Undo, redo and hand edits move it with no bookkeeping. After a hand edit no take is in use, and the next open ask saves the slide as a second Original.

## Workflows

`src/server/carousel/take-workflows.ts`. Model failures are returned from steps, not thrown, so a retried step never pays for them twice.

- **`TakeRequestWorkflow`** (`glendy-take-request`, instance = request id): load, plan (one forced `plan_takes` call; the plan is stored on the request before anything acts on it), commit (one `slide_take` row per planned take at a fixed id, status `writing`, and the request `planned`, in one batch), start (one `TakeWorkflow` per take).
- **`TakeWorkflow`** (`glendy-take`, instance `{takeId}-{attempt}`): write (forced `write_take`, streamed: `askTool` with `onArgs` reads the `input_json_delta` events, and the layers complete so far are built with `buildTake` and saved to `preview` at most every 300 ms; the write that saves the slide clears `preview`; a slide this attempt already saved is kept), render (the take's render route in Browser Run, stored at `takeImageKey`), check (forced `check_take` on the render; it may rewrite the slide), a second render only when the check rewrote it, then finish (hash and `ready`). Two renders at most, and the stored picture is always of the saved slide. Every write is guarded by `(id, attempt, status = 'writing')`, so a stale attempt changes nothing.

The writer sees the parent's layers in px with their ids, the parent's render when it has one, the ask, the take's name and direction, and its siblings' names. A layer it marks `keep` is the parent's layer as it was, moved to the new box: that is how photos, people and the creator's own text survive, since Glendy never writes `<img>`. `buildTake` in `take-agent.ts` does this, and keeps the parent's photo and the slide id.

## Data

| Table | Holds |
| --- | --- |
| `take_request` | One ask: `slide_id`, `request_key` (unique per carousel), `text`, `parent_take_ids`, `status` (`planning`, `planned`, `failed`; lookup `take_request_status`), `plan` (Glendy's `reply` and the takes per parent), `error_code`, `model`. |
| `slide_take` | One design of one slide: `request_id` and `parent_take_id` (both null only for an Original), `ordinal`, `origin` (`original`, `generated`; lookup `take_origin`), `name`, `direction`, `status` (`writing`, `ready`, `failed`; lookup `take_status`), `attempt`, `slide`, `preview` (the layers written so far, only while the slide is not saved), `content_hash`, `error_code`. |

Migration 0044 adds both and their lookups, and 0045 adds `slide_take.preview`. The chat is a projection of `take_request`, so nothing is written to `carousel_message`: the showcase never sees it and a retried draft never wipes it. Takes are not copied by Duplicate and stay behind when their slide is deleted; they go with the carousel.

## Error codes

`TakeError` in `src/lib/carousel.ts`: `takes_failed` (the model, for a plan or a take) and `render_failed` (the render). The UI maps them to copy.

## Not in the MVP

A style picker, blank, duplicated or hand-edited takes, rename, delete, compare, and re-rooting deep trees.
