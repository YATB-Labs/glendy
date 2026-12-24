// Handing a video to the creator's own agent: the prompt that connects any agent, and the prompt that has it make a carousel.
import { siteConfig } from './site'

const name = siteConfig.name

/** Connects any agent and proves it: the page moves on once the agent has called `verify_connection`. It names no app, since each agent knows its own commands and settings best. */
export function setupPrompt(endpoint: string): string {
  return `Connect yourself to ${name}, my carousel studio, and prove that it works. It is a remote MCP server (Streamable HTTP, sign-in with OAuth) at ${endpoint}

1. If you already have ${name}'s verify_connection tool, go to step 4.
2. Add the server for all my projects, with the name ${name}. If you can run commands, do it yourself with your own app's MCP commands (check their --help). If you can't, tell me exactly where to add a custom MCP server or connector in this app, and wait for me.
3. Sign in, unless adding it already did. It opens my browser, where I click Allow. Wait for me, up to five minutes, and don't start it twice.
4. Call verify_connection. A chat that was open before step 2 may not have the tool yet. Then call it from a new non-interactive session of your own app if you can run commands, and allow it to use that one tool. If you can't, ask me to paste this prompt into a new chat.
5. Tell me what verify_connection answered. If anything failed, show me the error. Don't say it works unless the tool answered.`
}

/** The first paragraph when it is short enough, else the text cut at a word. */
export function previewOf(text: string, max = 220): string {
  const first = text.split('\n\n')[0]
  if (first.length <= max * 1.3 && first.length < text.length) return first
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).trimEnd()} …`
}

const oneLine = (s: string, max: number) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

/** The whole job: the app starts nothing. A second paste finds the same board, since `requestId` names it. */
export function carouselPrompt(p: {
  brandId: string
  post: { id: string; caption: string | null; permalink: string }
  requestId: string
  style: { id: string; title: string } | null
}): string {
  const look = p.style
    ? `in my style “${p.style.title}”. get_style ${JSON.stringify({ styleId: p.style.id })} and copy its fonts, colors and layouts.`
    : 'in a look that fits the video. list_styles shows my styles if one fits.'
  return `Make an Instagram carousel in ${name} from my video “${oneLine(p.post.caption || 'Untitled', 80)}”, ${look}

The video: ${p.post.permalink}

Use the ${name} tools:
1. First, convert_post ${JSON.stringify({ brandId: p.brandId, postId: p.post.id, requestId: p.requestId })}. It makes a blank board and starts to download and transcribe the video.
2. Show me the board before you do anything else, so I can watch you work. If you can open a browser, open the url from convert_post there. If you can't, send me the url as a link now. Then go on without waiting for my answer.
3. get_carousel with its carouselId every 10 seconds until videoStatus is "ready". If it is "failed", repeat step 1 once. If it fails again, stop and tell me why.
4. get_transcript with the videoId from get_carousel. Find the hook and the ideas.
5. Make a hook slide, one slide per idea and a closer with create_frame and update_frame. cut_frame grabs moments worth showing.
6. update_carousel to put them in order as the Final Carousel: slide.link each frame with swap false at toIndex 0, 1, 2…, then slide.remove the empty slide that was already there.
7. get_frame each slide and fix any text that overflows.
Write the slides yourself. Don't call generate_carousel.
When you're done, send me the url again.`
}
