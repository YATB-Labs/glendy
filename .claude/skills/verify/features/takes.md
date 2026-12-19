---
paths:
  - 'src/server/carousel/take*'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/versions.ts'
  - 'src/server/carousel/ask-agent.ts'
  - 'src/server/carousel/agent-edits.ts'
  - 'src/routes/_app/carousels.$conversionId_.$carouselId_.slides.$slideId.tsx'
  - 'src/components/carousel-editor/takes/**'
  - 'src/components/carousel-editor/glendy-chat.tsx'
  - 'src/lib/takes.ts'
  - 'src/lib/questions.ts'
  - 'src/server/carousel/questions.ts'
  - 'src/components/carousel-editor/questions.tsx'
  - 'scripts/verify-editor.ts'
  - 'scripts/fake-ai.ts'
  - 'src/server/carousel/functions.ts'
  - 'src/server/carousel/render.ts'
  - 'src/server/carousel/keys.ts'
  - 'src/routes/render.carousels.$carouselId.tsx'
  - 'src/components/carousel-editor/editor.tsx'
  - 'src/components/carousel-editor/live-slots.tsx'
  - 'src/components/carousel-editor/workspace.tsx'
  - 'src/lib/live-work.ts'
run:
  - npm run verify:flow -- --features takes
---

# Slide takes

A slide's focus room: ask Glendy in chat for takes on one slide, see them as Rounds or a Tree, use one and undo it. Ask from the editor's chat by naming slides, and open each slide's version with View edits, or have Glendy edit a slide in place (a photo from the video), as one revision Undo takes back. Design: `docs/design/slide-takes.md`.

## Sub-features

- Operations in `src/server/carousel/takes.ts` (`askForTakes`, `askGlendy`, `getCarouselChat`, `getSlideTakes`, `retryTake`, `useTake`) and the `CAROUSEL_ASK`, `TAKE_REQUEST` and `TAKE` Workflows in `take-workflows.ts`. Prompts, tools and `buildTake` are in `take-agent.ts`; `askTool` in `ai.ts` makes each forced-tool call, and streams `write_take` so its layers are saved to `slide_take.preview` as they arrive.
- The route `src/routes/_app/carousels.$conversionId_.$carouselId_.slides.$slideId.tsx` and `src/components/carousel-editor/takes/` (`focus-room.tsx`, `takes-views.tsx`). **Edit this slide** is on the focused slide's label in the editor (`currentAction` on `Workspace`).
- The one chat, `src/components/carousel-editor/glendy-chat.tsx`, which shows a sent ask at once (`withSent` in `src/lib/takes.ts`) and swaps in the server's turn with the same `requestKey`, in the editor's Glendy panel (`EditorChat` in `editor.tsx`, which sends with the `askGlendyInChat` server function, a wrapper of `askGlendy`, and stays on the board) and in the room's (`FocusRoom`, on `EditorPage` from `chrome.tsx`).
- The editor's chat is a tool loop (`askTurn` in `takes.ts`, prompt and tools in `ask-agent.ts`) over every shared board tool in `src/server/carousel/tools.ts` (`create_frame`, `update_frame`, `update_carousel`, etc.), plus the draft's `list_styles` and `ask_questions`. `get_style`, `get_frame` and `get_photo` are shared tools whose images the chat also sees: `runChatCall` stores them in R2 (`askImageKey`) and `askRequest` replays them on the next turn.
- While the editor's chat is busy, the board draws Glendy's work live with the first draft's `SlideSlot` (`live-slots.tsx`): `useGlendyChat` in `editor.tsx` reads the chat and the carousel on each poll, `liveSlots` in `src/lib/live-work.ts` turns them into slots (a take being written, from `ChatView.writing`, over the slide it may replace; a change `use_version` landed, drawn in over the slide it replaced; a written take held until the carousel takes it), and `Workspace` draws each slot in place of the slide, panning to a slide Glendy starts on off screen (zoomed out to fit every slide it works on). Untouched slides stay as they are; takes and held takes settle to the carousel when the run ends, and a landed change finishes drawing in. The focus room is unchanged.
- Each take is rendered through the render route's take mode (`?take=…&attempt=…&token=…`) in Browser Run, a local Chrome in dev, and kept at `brands/{brand}/carousels/{id}/takes/{takeId}.jpg`.

## How to get to it (user POV)

Open a carousel in the editor, click a slide, then **Edit this slide** beside its label. Or type in the editor's Glendy panel, such as "Edit slide 1 to make it light mode" or "Make slides 1 and 3 light mode".

## Driving it with verify:flow

Under "Glendy's own draft" (`verifyDraftAgent` in `scripts/verify-editor.ts`), on the carousel the editor journey left. The fake AI (`scripts/fake-ai.ts`) plays the draft agent. It checks a failed draft and **Try again** built live on the board, a draft that asks questions first, and the Glendy chat sheet at 390px.

Not driven: the focus room and slide takes. The editor redesign in #132 removed the **Edit this slide** entry point, and the built-in agent is off for launch, so `scripts/verify-takes.ts` was deleted rather than rebuilt. Prove a takes change by hand against the fake AI.

## Against the real model (costs Haiku tokens)

Point `AI_GATEWAY_BASE_URL` away from the fake (empty) with `AI_GATEWAY_TOKEN` set, run `npm run dev`, and drive the same steps by hand. An open ask is one plan call and, per take, one write, one check and one or two renders. An ask from the editor is a tool loop: a turn per round of tool calls and one for the answer, then the same per take on each slide that `make_versions` names.
