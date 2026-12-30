# The welcome story

A new user sees this story once the account exists and before onboarding's first step, About you. It shows what Glendy does and how each feature is used. It asks for nothing, and every new user goes through it: there is no Skip.

## Where it sits

- The story is the route `/onboarding/welcome` (`src/routes/onboarding_.welcome.tsx`). The route is outside the `/onboarding` layout so that it can fill the screen.
- `/onboarding` sends a user to the story until they finish it, and then to the first thing they have not finished (`resumePage` in `src/lib/access.ts`). About you and the later steps send them back to the story until then. A user who has finished onboarding is redirected into the app and never sees the story.
- The last screen's button finishes the story and goes on to About you. Nothing holds a screen back, so a user can press Continue as fast as they like.
- The app saves the screen a user last saw and when they finished the story (`onboarding_progress`, written by `src/server/onboarding-progress.ts`). They come back to that screen after a reload, a new login or on another device. PostHog gets each screen viewed and the finish ([onboarding-funnel.md](onboarding-funnel.md)).
- Whoever has saved About you is past the story, finished or not. That covers people who signed up before it was required, and teammates who joined by an invite.
- If you remove a screen, a user who was on it starts the story over.

## Screens

Each screen has a headline, a scene, and a Continue button. Screen 2 also has a line under the headline. The scenes have no explainer text. They run the app's own components on the showcase's real posts and carousel, which the route's loader reads with `getShowcase()` as the landing page does. Without a showcase post or carousel, a scene shows the landing demos' snapshot instead: Thomas's latest TikTok videos and a carousel he made in production from one of them (`src/lib/landing-demo.ts`). The first screen always shows the same video and carousel (`YATB_VIDEO` and Part 1 in `src/lib/landing-yatb.ts`). The calendar week, the second and third style names, the brand kit colors, the scratch topic and the agent's chat are invented in every case.

| # | Headline | What the scene shows | What the user takes away |
| - | -------- | -------------------- | ------------------------ |
| 1 | Give your AI agents the tools to make beautiful carousels | Thomas's "Ep. 1 of 7" TikTok plays, muted, on its own. It moves aside and the carousel made from it arrives next to it, in the phone that Share previews a post in. The user can swipe through all its slides. The mascot turns happy beside "One video, two posts". Under reduced motion the video holds its poster. | The promise: with Glendy, the AI they already use turns each video into a second post, as a carousel. |
| 2 | Made to pair with your existing AI subscription. Under it: "glendy doesn’t charge additional AI credits and instead uses the AI you already pay for." | A desktop AI app's window: the chat on the left, and on the right a browser on Glendy's carousel editor. One message leads to Glendy tool calls. The carousel opens in the browser when it is created, and a slide lands on the canvas as each `create_frame` call finishes. The job runs in Claude. The finished job then shows in the window dressed as ChatGPT, Claude Code and Codex CLI, and holds on the last. A switcher above the window names the four. | Glendy is meant to be used through the AI subscription they already have, over MCP. It is not optional. |
| 3 | All your posts in one place | The account's posts arrive in a grid. A cursor picks the video the carousel was made from and presses Convert to carousel. | Posts holds everything they have published, and it is where a carousel starts. |
| 4 | glendy turns a video into a carousel | The draft editor replays Glendy designing the carousel slide by slide. The mascot sits on top and says what it is doing. | Glendy does the design work, and they can watch it. |
| 5 | Or start a carousel from scratch | On the Carousels page, a cursor presses Create from scratch. In the dialog, a style is picked, a topic is typed, and the cursor presses Draft with glendy. The dialog closes, the carousel arrives slide by slide, and the mascot turns happy. | A carousel does not need a video: a style and a topic are enough. |
| 6 | Save your look once, reuse it everywhere | One slide of the carousel, the last that has an accent color, changes font when a Carousel Style is picked, then changes accent when a Brand kit color is picked. Uploads fills with media. | Styles, the Brand kit and Uploads keep every carousel on brand. |
| 7 | Post now, or schedule it for later | The composer picks three accounts, takes a caption, and switches to Schedule. The post then appears on its day in the content calendar, under its first slide, beside two posted videos under their covers, and the mascot confirms the time. | They can publish to every account from one place, now or later. |
| 8 | Four quick steps to set up | The mascot and four steps: About you, Your brand, Your accounts, Connect your AI. The last is the step at `/onboarding/agent`, which lets them go on once their agent is connected. The button reads Get started. | What comes next, that it is short, and that connecting their AI is part of it. |

## How the scenes work

- `src/components/welcome-story.tsx` is the shell: progress bars, Back, the headline, the stage and Continue. The Left and Right arrow keys also move between screens.
- Under 1024px wide (Tailwind's `lg`), the shell is one column, like a phone app's first run: Back and the progress bars on top, then the headline, the scene, and a full-width Continue.
- From 1024px, the shell is two panels. The left panel holds the logo on top, then the progress bars, the headline, and Continue with Back beside it. This block has a fixed height, so Continue does not move between screens. The right panel is a tinted surface that holds the scene.
- `src/components/welcome-scenes.tsx` holds the phone scenes and the parts both layouts share: the beats, the composer, the Create from scratch dialog and the look shelves. `src/components/welcome-scenes-desktop.tsx` holds the desktop scenes. `src/components/welcome-agent.tsx` holds the agent scene's chat and browser, which both layouts place.
- A scene moves through a few timed beats, then holds the last one. It never blocks Continue. Both layouts of a scene use the same beats.
- A scene is a picture that ignores the pointer, except one marked `live` in `WELCOME_SCREENS`. The first is: its phone is `PhoneCarousel` from `src/components/carousel-editor/feed-preview.tsx`, with a trackpad, touch, its dots, the arrow keys while it has focus and, on a desktop, the buttons beside it.
- With `prefers-reduced-motion`, a scene starts on its last beat and nothing moves.
- A phone scene is laid out on a 360 by 520 canvas (`STAGE`). A desktop scene is laid out on an 800 by 720 canvas (`DESKTOP_STAGE`), except the agent scene, whose canvas is 720 by 736 (`DESKTOP_STAGE_OF`): close to the panel's shape on a 1280 by 800 screen, so the window's text is as large as the panel allows. The stage scales the canvas to the room.
- The desktop scenes show the app as it looks on a desktop:
  - Posts, Create from scratch, the look and the calendar sit in the app's window, with the sidebar beside the page. The sidebar's labels are `DEMO_NAV`, a copy of the nav in `src/routes/_app.tsx`.
  - Posts is a grid of five columns.
  - In the look scene, the sidebar moves from Carousel Styles to Brand kit to Uploads as each shelf lights up.
  - Create from scratch is a dialog over the Carousels page. Its style list is drawn for the story, because the app's style picker loads the user's styles.
  - The calendar is the app's `WeekGrid`, with the composer as a dialog over it. It shows Monday to Friday, so that each day's column is wide enough to read.
  - The agent scene is one window, the chat beside the browser, with the editor's tool rail and the slides in two rows. On a phone, the chat and the browser are two windows, one above the other, the chat keeps to its newest lines, and the slides sit in one row.
  - The draft editor plays at close to its own size.
  - The four setup steps are a row of cards.
- `src/lib/welcome-story.ts` holds the headlines, each scene's description for screen readers, the restyling of a slide, the invented data named above, and the agent scene's job beat by beat (`agentJob`).
- The agent scene's window is dressed as each agent from `AGENT_SKINS` in the same file: that agent's colors, fonts, wording for a tool call, and mark. These are other products' colors, so they stay in that table and reach the markup as CSS variables. The tools in the chat are real tools of the MCP server (`src/server/mcp/tools.ts`). The scene shows no model names.
- The calendar's posts have no stored media, so the scenes pass `WeekGrid` and `PhoneWeek` a `thumb` that draws each cover. The draft editor's `Slots` takes a `photoSrc` in the same way, for the carousel's cover photo.
- The mascot is `GlendyMark`, at most once per screen. In the agent scene it is the browser tab's icon on desktop, and the phone layout has none. There is no confetti: the story is not a milestone.
