// Handing a video to the creator's own agent: how each agent connects, and the prompt to paste into it.
// Which clients have a live grant comes from the server.
import type { PlainKey } from '#/i18n/translate'
import { siteConfig } from './site'

type ConnectStep = {
  /** Instruction text. `**x**` renders bold (a UI label in the other app), `` `x` `` renders as inline code. */
  text: PlainKey
  copy?: { text: (endpoint: string) => string; label: PlainKey }
}
export type Connect = { steps: ConnectStep[]; note?: PlainKey }

const name = siteConfig.name

export const HANDOFF_AGENTS = {
  claude: {
    label: 'Claude',
    match: /claude|anthropic/i,
    connect: {
      steps: [
        { text: 'mcp.stepCopyUrl', copy: { text: (e) => e, label: 'mcp.copyUrl' } },
        { text: 'mcp.claudeOpen' },
        { text: 'mcp.claudePaste' },
        { text: 'mcp.claudeSignIn' },
      ],
      note: 'mcp.claudeNote',
    },
  },
  chatgpt: {
    label: 'ChatGPT',
    match: /chatgpt|openai/i,
    connect: {
      steps: [
        { text: 'mcp.stepCopyUrl', copy: { text: (e) => e, label: 'mcp.copyUrl' } },
        { text: 'mcp.chatgptOpen' },
        { text: 'mcp.chatgptName' },
        { text: 'mcp.chatgptCreate' },
      ],
      note: 'mcp.chatgptNote',
    },
  },
  claudeCode: {
    label: 'Claude Code',
    match: /claude[\s_-]?code/i,
    connect: {
      steps: [
        { text: 'mcp.terminalRun', copy: { text: (e) => `claude mcp add --transport http ${name} ${e}`, label: 'mcp.handoffCopyCommand' } },
        { text: 'mcp.claudeCodeSignIn' },
      ],
    },
  },
  codex: {
    label: 'Codex CLI',
    match: /\bcodex\b/i,
    connect: {
      steps: [
        { text: 'mcp.codexAdd', copy: { text: (e) => `codex mcp add ${name} --url ${e}`, label: 'mcp.handoffCopyCommand' } },
        { text: 'mcp.codexSignIn', copy: { text: () => `codex mcp login ${name}`, label: 'mcp.handoffCopyCommand' } },
      ],
    },
  },
  other: {
    label: 'Manual',
    match: null,
    connect: {
      steps: [
        { text: 'mcp.otherUrl', copy: { text: (e) => e, label: 'mcp.copyUrl' } },
        { text: 'mcp.otherOauth' },
        { text: 'mcp.otherJson', copy: { text: (e) => `{\n  "mcpServers": {\n    "${name}": { "url": "${e}" }\n  }\n}`, label: 'mcp.copyJson' } },
      ],
    },
  },
} as const satisfies Record<string, { label: string; match: RegExp | null; connect: Connect }>

export type HandoffAgentId = keyof typeof HANDOFF_AGENTS
export const HANDOFF_AGENT_IDS = Object.keys(HANDOFF_AGENTS) as HandoffAgentId[]

// Claude Code first: its client name also matches Claude's pattern.
const MATCH_ORDER = ['claudeCode', 'claude', 'chatgpt', 'codex'] as const

/** The agents among `clientNames` (the clients of live grants), in tab order. */
export function agentFor(clientNames: string[]): HandoffAgentId[] {
  const found = new Set<HandoffAgentId>(clientNames.flatMap((n) => MATCH_ORDER.find((id) => HANDOFF_AGENTS[id].match.test(n)) ?? []))
  return HANDOFF_AGENT_IDS.filter((id) => found.has(id))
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
