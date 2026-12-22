// Live actor identity and visual presentation for board pointers (built-in Glendy agent vs MCP clients).
// Uses Tailwind tokens only (no hardcoded hex values, no third-party logo assets) with legible contrast on light & dark slides.
import { siteConfig } from './site'

export type McpClientInfo = {
  name: string
  version?: string
  model?: string
}

export type LiveActor =
  | { kind: 'glendy' }
  | { kind: 'web' }
  | { kind: 'mcp'; clientName: string; clientVersion?: string; model?: string }

export const GLENDY_ACTOR: LiveActor = { kind: 'glendy' }

export type ActorStyle = {
  /** Stable lowercase key for tests and DOM attributes (e.g. 'glendy', 'claude', 'chatgpt', 'cursor', 'mcp:foo'). */
  id: string
  /** Display label shown in the pointer pill. */
  label: string
  /** True only for the built-in Glendy agent, which renders Glendy's own distinct mascot pointer style. */
  isGlendy: boolean
  fill: string
  bg: string
  stroke: string
  border: string
  tint: string
  ring: string
  scan: string
}

type Palette = Omit<ActorStyle, 'id' | 'label' | 'isGlendy'>

const GLENDY_PALETTE: Palette = {
  fill: 'fill-brand-600',
  bg: 'bg-brand-600',
  stroke: 'stroke-brand-600',
  border: 'border-brand-600',
  tint: 'bg-brand-500/10',
  ring: 'ring-brand-500',
  scan: 'to-brand-500/40',
}

const WEB_PALETTE: Palette = {
  fill: 'fill-zinc-800',
  bg: 'bg-zinc-800',
  stroke: 'stroke-zinc-800',
  border: 'border-zinc-800',
  tint: 'bg-zinc-500/10',
  ring: 'ring-zinc-600',
  scan: 'to-zinc-500/40',
}

const KNOWN_CLIENTS = [
  {
    id: 'claude',
    label: 'Claude',
    match: /claude|anthropic/i,
    palette: {
      fill: 'fill-orange-700',
      bg: 'bg-orange-700',
      stroke: 'stroke-orange-700',
      border: 'border-orange-700',
      tint: 'bg-orange-500/10',
      ring: 'ring-orange-600',
      scan: 'to-orange-500/40',
    },
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    match: /chatgpt|openai/i,
    palette: {
      fill: 'fill-emerald-700',
      bg: 'bg-emerald-700',
      stroke: 'stroke-emerald-700',
      border: 'border-emerald-700',
      tint: 'bg-emerald-500/10',
      ring: 'ring-emerald-600',
      scan: 'to-emerald-500/40',
    },
  },
  {
    id: 'cursor',
    label: 'Cursor',
    match: /\bcursor\b/i,
    palette: {
      fill: 'fill-violet-700',
      bg: 'bg-violet-700',
      stroke: 'stroke-violet-700',
      border: 'border-violet-700',
      tint: 'bg-violet-500/10',
      ring: 'ring-violet-600',
      scan: 'to-violet-500/40',
    },
  },
  {
    id: 'codex',
    label: 'Codex',
    match: /\bcodex\b/i,
    palette: {
      fill: 'fill-teal-700',
      bg: 'bg-teal-700',
      stroke: 'stroke-teal-700',
      border: 'border-teal-700',
      tint: 'bg-teal-500/10',
      ring: 'ring-teal-600',
      scan: 'to-teal-500/40',
    },
  },
  {
    id: 'gemini',
    label: 'Gemini',
    match: /gemini/i,
    palette: {
      fill: 'fill-sky-700',
      bg: 'bg-sky-700',
      stroke: 'stroke-sky-700',
      border: 'border-sky-700',
      tint: 'bg-sky-500/10',
      ring: 'ring-sky-600',
      scan: 'to-sky-500/40',
    },
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    match: /windsurf|codeium/i,
    palette: {
      fill: 'fill-cyan-700',
      bg: 'bg-cyan-700',
      stroke: 'stroke-cyan-700',
      border: 'border-cyan-700',
      tint: 'bg-cyan-500/10',
      ring: 'ring-cyan-600',
      scan: 'to-cyan-500/40',
    },
  },
  {
    id: 'vscode',
    label: 'VS Code',
    match: /vs\s*code|copilot/i,
    palette: {
      fill: 'fill-indigo-700',
      bg: 'bg-indigo-700',
      stroke: 'stroke-indigo-700',
      border: 'border-indigo-700',
      tint: 'bg-indigo-500/10',
      ring: 'ring-indigo-600',
      scan: 'to-indigo-500/40',
    },
  },
  {
    id: 'cline',
    label: 'Cline',
    match: /\b(cline|roo)\b/i,
    palette: {
      fill: 'fill-fuchsia-700',
      bg: 'bg-fuchsia-700',
      stroke: 'stroke-fuchsia-700',
      border: 'border-fuchsia-700',
      tint: 'bg-fuchsia-500/10',
      ring: 'ring-fuchsia-600',
      scan: 'to-fuchsia-500/40',
    },
  },
  {
    id: 'zed',
    label: 'Zed',
    match: /\bzed\b/i,
    palette: {
      fill: 'fill-slate-700',
      bg: 'bg-slate-700',
      stroke: 'stroke-slate-700',
      border: 'border-slate-700',
      tint: 'bg-slate-500/10',
      ring: 'ring-slate-600',
      scan: 'to-slate-500/40',
    },
  },
] as const satisfies { id: string; label: string; match: RegExp; palette: Palette }[]
export type KnownClientId = (typeof KNOWN_CLIENTS)[number]['id']

/** The AI app a client's own name says it is, or undefined. */
export const knownClient = (name: string) => KNOWN_CLIENTS.find((c) => c.match.test(name))

const FALLBACK_PALETTES: Palette[] = [
  { fill: 'fill-rose-700', bg: 'bg-rose-700', stroke: 'stroke-rose-700', border: 'border-rose-700', tint: 'bg-rose-500/10', ring: 'ring-rose-600', scan: 'to-rose-500/40' },
  { fill: 'fill-purple-700', bg: 'bg-purple-700', stroke: 'stroke-purple-700', border: 'border-purple-700', tint: 'bg-purple-500/10', ring: 'ring-purple-600', scan: 'to-purple-500/40' },
  { fill: 'fill-amber-700', bg: 'bg-amber-700', stroke: 'stroke-amber-700', border: 'border-amber-700', tint: 'bg-amber-500/10', ring: 'ring-amber-600', scan: 'to-amber-500/40' },
  { fill: 'fill-pink-700', bg: 'bg-pink-700', stroke: 'stroke-pink-700', border: 'border-pink-700', tint: 'bg-pink-500/10', ring: 'ring-pink-600', scan: 'to-pink-500/40' },
  { fill: 'fill-teal-700', bg: 'bg-teal-700', stroke: 'stroke-teal-700', border: 'border-teal-700', tint: 'bg-teal-500/10', ring: 'ring-teal-600', scan: 'to-teal-500/40' },
  { fill: 'fill-indigo-700', bg: 'bg-indigo-700', stroke: 'stroke-indigo-700', border: 'border-indigo-700', tint: 'bg-indigo-500/10', ring: 'ring-indigo-600', scan: 'to-indigo-500/40' },
  { fill: 'fill-cyan-700', bg: 'bg-cyan-700', stroke: 'stroke-cyan-700', border: 'border-cyan-700', tint: 'bg-cyan-500/10', ring: 'ring-cyan-600', scan: 'to-cyan-500/40' },
  { fill: 'fill-lime-700', bg: 'bg-lime-700', stroke: 'stroke-lime-700', border: 'border-lime-700', tint: 'bg-lime-500/10', ring: 'ring-lime-600', scan: 'to-lime-500/40' },
]

/** FNV-1a 32-bit hash for deterministic fallback color assignment. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

const MAX_LABEL_CHARS = 24

function cleanClientLabel(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ')
  if (!trimmed) return 'Agent'
  return trimmed.length > MAX_LABEL_CHARS ? `${trimmed.slice(0, MAX_LABEL_CHARS - 1)}…` : trimmed
}

/** Resolves a LiveActor to its display label and color tokens. */
export function actorPresentation(actor?: LiveActor): ActorStyle {
  if (!actor || actor.kind === 'glendy') {
    return { id: 'glendy', label: siteConfig.name, isGlendy: true, ...GLENDY_PALETTE }
  }
  if (actor.kind === 'web') {
    return { id: 'web', label: 'You', isGlendy: false, ...WEB_PALETTE }
  }
  const rawName = actor.clientName.trim()
  const known = knownClient(rawName)
  if (known) {
    return { id: known.id, label: known.label, isGlendy: false, ...known.palette }
  }
  const label = cleanClientLabel(rawName)
  const palette = FALLBACK_PALETTES[fnv1a(label.toLowerCase()) % FALLBACK_PALETTES.length]
  return { id: `mcp:${label.toLowerCase()}`, label, isGlendy: false, ...palette }
}

const bounded = (value: unknown, max = 120): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

/** Parses an untrusted wire payload into a valid LiveActor, or undefined. */
export function parseLiveActor(raw: unknown): LiveActor | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (obj.kind === 'glendy') return GLENDY_ACTOR
  if (obj.kind === 'web') return { kind: 'web' }
  if (obj.kind === 'mcp') {
    const clientName = bounded(obj.clientName)
    if (!clientName) return undefined
    const clientVersion = bounded(obj.clientVersion, 60)
    const model = bounded(obj.model, 80)
    return {
      kind: 'mcp',
      clientName,
      ...(clientVersion && { clientVersion }),
      ...(model && { model }),
    }
  }
  return undefined
}
