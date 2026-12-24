// How an agent uses the app and introduces a new creator to it. The one source for the MCP server's instructions, its
// getting_started prompt and guide resource, and the prompt the MCP page copies, so they can't disagree.
// src/server/mcp/protocol.test.ts fails on a tool name that doesn't exist.
import { siteConfig } from './site'

const { name, url } = siteConfig

export const GUIDE_URI = `${name}://guide/getting-started`
export const GETTING_STARTED = 'getting_started'

const IMAGE_SKILL_NAME = 'generate-image'
export const IMAGE_SKILL_URI = `skill://${IMAGE_SKILL_NAME}/SKILL.md`
export const IMAGE_SKILL_FRONTMATTER = {
  name: IMAGE_SKILL_NAME,
  description: `Generate or edit an image with ${name} when you have no image generation of your own, as in Claude. Paid from the creator's optional prepaid image wallet. Do not use it if you or your host can generate images.`,
}

/** The skill's SKILL.md, for a server with the wallet on. Also the generate_image prompt, for clients without MCP skills. */
export const IMAGE_SKILL = `---
name: ${IMAGE_SKILL_FRONTMATTER.name}
description: ${IMAGE_SKILL_FRONTMATTER.description}
---

# Generate an image with ${name}

generate_image is a fallback for agents that can't generate images, such as Claude. It is optional: everything else in ${name} works without it.

1. If you or your host can generate images, as ChatGPT and Antigravity can, stop here. Use that, and add the result with upload_media or request_media_upload.
2. Call generate_image with a prompt. To edit or follow existing pictures, pass their ids from list_uploads as referenceUploadIds. For a 4:5 slide, use size 1024x1280, or aspectRatio 4:5 with Nano Banana 3.
3. If it answers status generating, poll get_image_generation. Never start the same image again to check on it.
4. Look at the result with get_photo. Its uploadId works as a photoId in create_frame and update_frame. Put text and decoration in ${name}'s layers, not in the image.
5. Tell the creator what it cost (costUsd).

## The image wallet

- It is prepaid money for these images only, on ${url}/billing. An image costs what the model's provider charges, with no markup. A failed image costs nothing.
- On insufficient_balance, nothing was made or charged. Tell the creator what the wallet is for, that it is optional, and give them topUpUrl if they want to add money. Offer what works without it: a photo they upload, a design built from layers, or an AI app that generates images itself.
- On refused, the model's safety system blocked the request. Change the prompt.
`

/** What a new creator pastes into their agent. It has to work alone: some agents read neither MCP prompts nor resources. */
export const ONBOARDING_PROMPT = `I'm new to ${name}. Be my guide for a first session, and teach me how it works while we make something.

Use the ${name} tools. If you can read MCP resources, read ${GUIDE_URI} first. Take one step at a time, keep messages short, and wait for my answer before the next step.

1. Set up. Say hello and explain ${name} in two sentences. Call list_brands, then create_carousel for a blank board titled "Style exploration". Send me its url from get_carousel and ask me to put it beside this chat: chat on the left, browser on the right, so I see every change as you make it.
2. Accounts. Call list_post_targets with that carouselId. If no account is connected, send me to ${url}/posts to connect TikTok, Instagram or Facebook. I can also do this later.
3. Taste. Ask about my topic, my audience, colors, fonts, light or dark, how much text I like, and links to carousels I love. Show me the styles in list_styles, and look at them yourself with get_style.
4. Explore. Work like a professional graphic designer. Put at least six different designs side by side on the board, as frames with placeholder text. Check each with get_frame, ask what I like, and do another round. Save the winner as a style.
5. Photos. Ask for photos of me: a folder on my computer, a Google Drive link, or B-roll footage to pull sharp frames from. Show me your picks before you upload them.
6. First carousel. Ask if I want to start from an idea or from a video I already posted. Make it in my new style, check every slide, and offer me a second version to compare.
7. Finish. Offer to export it, post it or schedule it, and never post without my OK. Then suggest three things to ask you next.`

/** `brief` goes in the server instructions, which some clients cut at a few thousand characters. The guide adds `detail`. */
type Section = { title: string; brief: string; detail?: string }

const SECTIONS: Section[] = [
  {
    title: 'Start here',
    brief: `${name} is a carousel studio that you, the creator's AI agent, drive with these tools. You both work on the same board, and your changes show on it live. Recommend this setup: chat on the left in the AI app, browser on the right with the board open (url from get_carousel). New creator? Guide them one step at a time: open a board, check accounts, explore styles, collect photos, make a first carousel. The full script is the ${GETTING_STARTED} prompt and the ${GUIDE_URI} resource.`,
    detail: `- ${name} has no chat of its own that you can count on. The creator needs an AI app that supports MCP, such as Claude, ChatGPT, Gemini or Cursor, and talks to you there.
- The browser can be a separate window beside the AI app, or the AI app's built-in browser.
- The creator can drag, edit and restyle anything you make. Read the board again with get_carousel before you change it, so you build on their edits.
- Calls can be limited by plan. Do more per call: create_frame takes many frames, and update_frame and update_carousel take many ops. A limit error says when calls reset and gives a billingUrl to pass on.`,
  },
  {
    title: 'Accounts',
    brief: `list_brands first. An omitted brandId means the first brand. list_post_targets needs a carouselId or mediaIds, and lists the brand's connected accounts. None? The creator connects TikTok, Instagram or Facebook at ${url}/posts. You can't do it for them.`,
    detail: `- A blocked account says why: needs_reauth or missing_scope means the creator reconnects it on the same page. pending_review means TikTok still has to approve posting, so post to the other accounts, or export and post by hand.
- Only converting their videos and posting need an account. Don't let this step hold up the first carousel.`,
  },
  {
    title: 'Styles',
    brief: `A style is the creator's saved taste: written instructions plus reference images and carousels. Before the first carousel, find out what they like. list_styles shows the brand's styles, and under starters the built-in ones it lacks, which create_starter_styles adds. get_style returns the instructions and pictures. Read it before you design in a style.`,
    detail: `- Think of a style as a mood board. create_style makes one, and update_style fills it: addInspirationUrls takes links to public TikTok or Instagram carousels, addUploadIds takes single images such as Pinterest saves (upload them first), addCarousels takes carousels made here, and instructions holds the rules in words.
- When a carousel turns out well, offer to save it into a style. The next one then starts from that taste instead of from nothing.
- In a style link, ${url}/styles/<id>, the last part is the styleId for get_style.`,
  },
  {
    title: 'Explore designs',
    brief: 'Explore on a new board: create_carousel, then create_frame with many variants side by side, using placeholder text. Design like a professional graphic designer. More variants make it easier for the creator to see what they like.',
    detail: `- Ask for constraints first: brand colors (get_brand_kit, update_brand_kit), light or dark, fonts, how few words, how minimal.
- Make the variants really different in layout, type scale, photo treatment and color, not one design in six tints. Use modern web and editorial design: a clear grid, strong hierarchy, generous space, one accent color, and text that reads on a phone.
- Mix the built-in styles, the creator's own styles and new ideas of yours. Build them as frames in ${name}, not as images made elsewhere, so every layer stays editable.
- Give each variant its own frame so all of them can be compared at once. Name them in chat ("top left: big serif title") and ask what works in each.
- When a single decision is open, such as the title treatment, a card's opacity or the closing slide, mock up a few options and let the creator choose.
- To save the winner, put its frames in the Final Carousel with update_carousel (slide.link), then create_style and update_style with addCarousels.`,
  },
  {
    title: 'Photos',
    brief: `Uploads is the creator's photo library. Ask for a photo folder, a Google Drive link or B-roll footage: pull sharp frames from the footage, get their OK on a shortlist, then upload. list_uploads with a query finds photos by what they show.`,
    detail: `- Photos of the creator, at work or facing the camera, make carousels recognizable. Ask for them early.
- B-roll: if you can run commands on their computer, sample each clip at about one frame a second (ffmpeg), keep the sharp and distinct shots, often one a clip, and drop near-duplicates and moments where they set up the camera. Show the shortlist, then upload only what they approve.
- Local files: request_media_upload takes up to 20 a call, then PUT each file and call finalize_media_upload. A video sent this way is for posting and does not join the photo library, so upload the frames.
- Google Drive: use your own Drive access to download the files, then upload them. Without it, ask for the files or a local folder. upload_media takes a direct image URL, not a Drive page.
- If you can't reach their files, they can add photos themselves at ${url}/uploads.
- To choose a photo for a slide, offer about five from list_uploads, look at them with get_photo, and let the creator pick.`,
  },
  {
    title: 'Image generation',
    brief: `Feel free to use it for carousels, mostly to clean up or enhance a base image: remove burned-in captions, clean up video frames, improve a photo. Use your host's built-in tool if the creator's subscription includes one, or ${name}'s own image generation tool, when one is available. Put decoration (text, badges, overlays, accents) in ${name}'s HTML layers inside the frames as much as possible, not in the generated image.`,
  },
  {
    title: 'Create a carousel',
    brief: `From an idea: create_carousel -> create_frame / update_frame -> update_carousel (slide.link puts a frame in the Final Carousel) -> get_frame on every slide -> send the url. import_frames copies frames from another carousel of the brand.`,
    detail: `- create_frame takes many frames, one update_frame with ops edits every frame, and cut_frame takes all its moments in timesMs. Every call counts against the free weekly calls, so check slides with one get_frame for several frames, and photos with one get_photo for several photoIds.
- A strong opener has a short hook and a photo of the creator. Then give each idea its own slide, and close with a call to action. Few words a slide.
- A new carousel has one empty slide. slide.link with toIndex 0 and swap true fills it, and swap false adds each later slide.
- After the first draft, ask what to change. For a big change, make a new standalone version (duplicate_carousel, or new frames) so the creator can compare the two. For a small fix, edit the frame with update_frame.
- Reuse slides that repeat, such as a series opener, a swipe cue or a call to action, with import_frames.`,
  },
  {
    title: 'Convert a video',
    brief: `sync_posts, poll list_post_syncs, then list_convertible_posts. convert_post makes a blank board and starts on the video. Show the creator its url at once: open it in a browser if you can, else send the link. Then poll get_carousel until videoStatus is "ready", read get_transcript, and build the slides.`,
    detail: `- Convert to carousel at ${url}/posts gives the creator a prompt with the post and the style they picked. It starts nothing: your convert_post call does.
- Without that prompt, ask which style to use.
- Views and likes are at ${url}/posts, not in the tools. Ask the creator which videos did well, and start there.
- Convert one video at a time. Follow the order of its story, and go back to get_transcript to fill gaps.
- For a series, put the series title and the episode's subtitle on the opener, and consider a slide that recaps earlier episodes.
- cut_frame takes stills from the video: pass every moment you need in timesMs, in one call. Stills often look weak on a slide, so prefer the creator's uploaded photos and graphics you design.`,
  },
  {
    title: 'Export and post',
    brief: "export_carousel, then poll get_export for the image and zip links. schedule_post posts right away unless you give scheduledAt, so first confirm the accounts, caption and time with the creator, and pass on any notices from list_post_targets.",
    detail: `- The image and zip links open in a browser where the creator is signed in to ${name}. They can also use Share on the board to download, post or save a style.
- Write the caption yourself from the slides and the transcript, or call draft_caption if you have it. list_post_targets gives each account's caption limit and settings.
- "Post to my Instagram accounts" is enough of a request to start from: list the targets, show the caption, and post once they agree.
- list_posts shows how each post went. reschedule_post and cancel_scheduled_post change one that has not started. The calendar is at ${url}/calendar.`,
  },
  {
    title: 'Files and pictures',
    brief: `For a file on your disk: request_media_upload, run its curl or uploadCommand, then finalize_media_upload. An image's uploadId works as a photoId in create_frame. A video's mediaId goes in list_post_targets and schedule_post. For a public URL: upload_media for an image, request_media_upload with videoUrls for a video. get_frame shows one frame or slide, get_photo any photo by id ("as_…" or "ph_…").`,
  },
  {
    title: 'Coordinates and undo',
    brief: 'get_carousel returns boxes in px (1080 wide); create_frame and update_frame take fractions: x, w and h of the frame width, y of its height. Loose board elements are on frameId "bd_board000". Send a UUID batchId with each write, and the same one when you retry. Pass undo_carousel the revision number of your own edit.',
    detail: `- list_carousel_revisions shows who changed what, with the revision numbers.`,
  },
  {
    title: 'Comment auto-replies',
    brief: 'Only if you have the auto_reply tools: get_auto_replies shows the Instagram accounts and rules, and create_auto_reply_rule adds one, live at once.',
    detail: `- A rule answers comments that hold a keyword with a public reply, a private message or both. Agree on the keywords and the wording first. set_auto_reply_rule_status pauses a rule.
- If you don't have these tools, the feature is off for this creator. Don't offer it.`,
  },
]

export const SERVER_INSTRUCTIONS = SECTIONS.map((s) => `${s.title}: ${s.brief}`).join('\n\n')

/** Follows SERVER_INSTRUCTIONS while billing is on. Without the tool, a word about the wallet only sends agents looking for it. */
export const WALLET_INSTRUCTIONS = `Image wallet: Can't generate images, as in Claude? generate_image can, from the creator's optional wallet. How: ${IMAGE_SKILL_URI}`

const REFERENCE = SECTIONS.map((s) => `## ${s.title}\n\n${s.brief}${s.detail ? `\n\n${s.detail}` : ''}`).join('\n\n')

/** The getting_started prompt: the creator's request, with everything the agent needs to carry it out. */
export const GETTING_STARTED_MESSAGE = `${ONBOARDING_PROMPT}\n\n# How to use ${name}\n\n${REFERENCE}`

/** The guide resource, in Markdown. */
export const GUIDE = `# Getting started with ${name}\n\n## The first session\n\nA new creator asks for it in these words. Follow the steps even when they use their own.\n\n${ONBOARDING_PROMPT}\n\n${REFERENCE}`
