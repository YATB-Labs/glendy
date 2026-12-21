// Handing a video to the creator's own agent: which agents we know how to open, how each connects, and the prompts.
// Which clients have a live grant comes from the server.
import { shellQuote } from './format'
import { siteConfig } from './site'

type Open =
  /** A deep link that opens a new chat with the prompt filled in. */
  | { kind: 'link'; url: (prompt: string) => string }
  /** A terminal agent that starts with the prompt as its first message. */
  | { kind: 'command'; bin: 'claude' | 'codex' }
  /** Nothing to open: the creator pastes the prompt. */
  | { kind: 'copy' }

type ConnectStep = {
  /** Instruction text. `**x**` renders bold (a UI label in the other app), `` `x` `` renders as inline code. */
  text: string
  copy?: { text: (endpoint: string) => string; label: string }
  link?: { url: (endpoint: string) => string; label: string }
}
export type Connect = { steps: ConnectStep[]; note?: string }

const name = siteConfig.name
const prompted = (base: string) => (prompt: string) => `${base}${encodeURIComponent(prompt)}`

export const HANDOFF_AGENTS = {
  claude: {
    label: 'Claude',
    match: /claude|anthropic/i,
    open: { kind: 'link', url: prompted('https://claude.ai/new?q=') },
    connect: {
      steps: [
        { text: 'Copy the URL', copy: { text: (e) => e, label: 'Copy URL' } },
        { text: 'In Claude, open **Customize → Connectors**, then **+ Add → Add custom connector**' },
        { text: 'Paste the URL, click **Continue**, leave sign-in on **OAuth**, then **Add**' },
        { text: `Click **Connect** and sign in to ${name}` },
      ],
      note: 'Free plans can add one custom connector. On Team or Enterprise, an owner adds it in Organization settings → Connectors.',
    },
  },
  chatgpt: {
    label: 'ChatGPT',
    match: /chatgpt|openai/i,
    open: { kind: 'link', url: prompted('https://chatgpt.com/?q=') },
    connect: {
      steps: [
        { text: 'Copy the URL', copy: { text: (e) => e, label: 'Copy URL' } },
        { text: 'In ChatGPT on the web, open **Plugins**, then **+ → Add custom MCP server**' },
        { text: `Name it ${name}, paste the URL as **Server URL**, choose **OAuth**` },
        { text: `Click **Create as a plugin**, then sign in to ${name}` },
      ],
      note: 'Needs a ChatGPT Business, Enterprise, or Edu workspace.',
    },
  },
  cursor: {
    label: 'Cursor',
    match: /\bcursor\b/i,
    open: { kind: 'link', url: prompted('https://cursor.com/link/prompt?text=') },
    connect: {
      steps: [
        {
          text: `Add ${name} to Cursor, then sign in`,
          link: { url: (e) => `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${btoa(JSON.stringify({ url: e }))}`, label: 'Add to Cursor' },
        },
      ],
    },
  },
  claudeCode: {
    label: 'Claude Code',
    match: /claude[\s_-]?code/i,
    open: { kind: 'command', bin: 'claude' },
    connect: {
      steps: [
        { text: 'Run this in your terminal', copy: { text: (e) => `claude mcp add --transport http ${name} ${e}`, label: 'Copy command' } },
        { text: `Start \`claude\`, run \`/mcp\`, pick ${name}, and sign in` },
      ],
    },
  },
  codex: {
    label: 'Codex CLI',
    match: /\bcodex\b/i,
    open: { kind: 'command', bin: 'codex' },
    connect: {
      steps: [
        { text: 'Add the server', copy: { text: (e) => `codex mcp add ${name} --url ${e}`, label: 'Copy command' } },
        { text: 'Sign in', copy: { text: () => `codex mcp login ${name}`, label: 'Copy command' } },
      ],
    },
  },
  other: {
    label: 'Manual',
    match: null,
    open: { kind: 'copy' },
    connect: {
      steps: [
        { text: 'Server URL (Streamable HTTP)', copy: { text: (e) => e, label: 'Copy URL' } },
        { text: 'Sign-in is OAuth. Your client finds it from the URL.' },
        { text: 'For clients configured with JSON', copy: { text: (e) => `{\n  "mcpServers": {\n    "${name}": { "url": "${e}" }\n  }\n}`, label: 'Copy JSON' } },
      ],
    },
  },
} as const satisfies Record<string, { label: string; match: RegExp | null; open: Open; connect: Connect }>

export type HandoffAgentId = keyof typeof HANDOFF_AGENTS
/** The tabs on the MCP page. Cursor is only in the hand-off sheet. */
export const MCP_PAGE_AGENTS = ['claude', 'chatgpt', 'claudeCode', 'codex', 'other'] as const satisfies readonly HandoffAgentId[]
export const HANDOFF_AGENT_IDS = Object.keys(HANDOFF_AGENTS) as HandoffAgentId[]

// Claude Code first: its client name also matches Claude's pattern.
const MATCH_ORDER = ['claudeCode', 'claude', 'chatgpt', 'cursor', 'codex'] as const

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

export function carouselPrompt(p: { video: string; carouselId: string; style: { id: string; title: string } | null }): string {
  const look = p.style
    ? `in my style “${p.style.title}”. get_style ${JSON.stringify({ styleId: p.style.id })} and copy its fonts, colors and layouts.`
    : 'in a look that fits the video. list_styles shows my styles if one fits.'
  return `Make an Instagram carousel in ${name} from my video “${oneLine(p.video, 80)}”, ${look}

Use the ${name} tools:
1. get_carousel ${JSON.stringify({ carouselId: p.carouselId })}: the blank board I made for it. If videoStatus isn't "ready", wait 10 seconds and read it again.
2. get_transcript with its videoId. Find the hook and the ideas.
3. Make a hook slide, one slide per idea and a closer with create_frame and update_frame. cut_frame grabs moments worth showing.
4. update_carousel to put them in order as the Final Carousel: slide.link each frame with swap false at toIndex 0, 1, 2…, then slide.remove the empty slide that was already there.
5. get_frame each slide and fix any text that overflows.
Write the slides yourself. Don't call generate_carousel.
When you're done, send me the url from get_carousel.`
}

/** What a terminal agent runs to start with the prompt. */
export const agentCommand = (bin: 'claude' | 'codex', prompt: string) => `${bin} ${shellQuote(prompt)}`
