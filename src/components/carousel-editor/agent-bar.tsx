// The editor's remix bar, in the place of Glendy's chat while Glendy's own agent is off: a few presets or a line of
// the creator's own, and the prompt that sends it to their agent (docs: mockups/mcp-only-flow/b-handoff-sheet.html).
import { useState, type ReactNode } from 'react'
import { PromptCard, useHandoffAgent } from '#/components/agent-handoff'
import { ERROR_COPY, useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { StylePicker } from '#/components/style-picker'
import { buttonClass, CopyButton, INPUT, Picker } from '#/components/ui'
import { agentCommand, HANDOFF_AGENT_IDS, HANDOFF_AGENTS, remixPrompt } from '#/lib/agent-handoff'
import { isFinal, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import type { StyleListItem } from '#/server/styles/styles'

const PRESETS = {
  punchier: { label: 'Make it punchier', ask: 'Make it punchier: headlines of 8 words or fewer, lead each slide with a verb.' },
  style: { label: 'Swap the style', ask: '' },
  cta: { label: 'Add a CTA slide', ask: 'Add a last slide that asks viewers to follow for part 2, in the same look.' },
  shorter: { label: 'Shorter', ask: 'Cut it to 5 slides. Keep the hook and the closer.' },
} as const
type Preset = keyof typeof PRESETS

// Docked under the board, not over it, so the board fits above it and nothing it shows is hidden.
const BAR = 'flex-none border-t border-zinc-200 bg-white p-3 lg:px-6'

function Bar({ children }: { children: ReactNode }) {
  return (
    <div className={BAR}>
      <div className="mx-auto max-w-2xl">{children}</div>
    </div>
  )
}

export function AgentBar({
  carouselId,
  title,
  brandId,
  conversion,
}: {
  carouselId: string
  title: string
  brandId: string
  conversion: { status: ConversionStatus; errorCode: ConversionError | null }
}) {
  const agent = useHandoffAgent(false)
  const info = HANDOFF_AGENTS[agent.agent]
  const name = agent.agent === 'other' ? 'your agent' : info.label
  const [preset, setPreset] = useState<Preset>('punchier')
  const [typed, setTyped] = useState('')
  const [full, setFull] = useState(false)
  const [styleId, setStyleId] = useState('')
  const [styles, setStyles] = useState<StyleListItem[]>([])
  const [copied, setCopied] = useState(false)
  // The video's prep is on the page's loader data, so read it again until it is ready.
  useRefreshWhile(!isFinal(conversion.status), 3000)

  if (conversion.status !== 'ready') {
    return (
      <Bar>
        <p role="status" className="flex items-center gap-3 text-sm text-zinc-700">
          <GlendyMark size={28} mood={conversion.status === 'failed' ? 'error' : 'thinking'} />
          {conversion.status === 'failed' ? ERROR_COPY[conversion.errorCode ?? 'unknown'] : 'Getting your video ready…'}
        </p>
      </Bar>
    )
  }

  const style = styles.find((s) => s.id === styleId)
  const presetAsk = preset === 'style' ? (style ? `Redo it in my style “${style.title}” (get_style ${JSON.stringify({ styleId: style.id })}). Keep my words.` : '') : PRESETS[preset].ask
  const ask = typed.trim() || presetAsk
  const prompt = remixPrompt({ carouselId, title: title || 'Untitled carousel', ask })
  const { open } = info
  const copy = () => {
    void navigator.clipboard.writeText(open.kind === 'command' ? agentCommand(open.bin, prompt) : prompt)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  const main = buttonClass('primary', 'sm')

  return (
    <Bar>
      <div role="group" aria-label="Ask for a change" className="flex gap-2 overflow-x-auto pb-2">
        {(Object.keys(PRESETS) as Preset[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={preset === id && !typed.trim()}
            onClick={() => (setPreset(id), setTyped(''))}
            className="h-9 shrink-0 cursor-pointer rounded-full border border-zinc-200 px-3.5 text-sm text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-500 aria-pressed:bg-brand-50 aria-pressed:text-brand-700"
          >
            {PRESETS[id].label}
          </button>
        ))}
      </div>
      {preset === 'style' && !typed.trim() && (
        <div className="mb-2">
          <StylePicker brandId={brandId} value={styleId} onChange={setStyleId} onStylesChange={setStyles} noneOption={{ label: 'None', detail: 'Keep the look' }} />
        </div>
      )}
      <div className="max-h-40 overflow-y-auto">
        <PromptCard prompt={prompt} full={full} onFull={setFull} compact />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-label={`Tell ${name} what to change`}
          placeholder={`tell ${name} what to change…`}
          className={`${INPUT} min-w-0 flex-1 basis-48`}
        />
        <Picker
          compact
          hideLabel
          label="Agent"
          value={agent.agent}
          onChange={(id) => agent.setAgent(id as (typeof HANDOFF_AGENT_IDS)[number])}
          options={HANDOFF_AGENT_IDS.map((id) => ({ value: id, label: HANDOFF_AGENTS[id].label, detail: agent.connected.includes(id) ? 'Connected' : undefined }))}
        />
        {!ask ? (
          <button type="button" disabled className={main}>
            {open.kind === 'link' ? `Open in ${info.label} ↗` : 'Copy'}
          </button>
        ) : open.kind === 'link' ? (
          <a href={open.url(prompt)} target="_blank" rel="noreferrer" className={main}>
            Open in {info.label} ↗
          </a>
        ) : (
          <button type="button" onClick={copy} className={main}>
            {copied ? 'Copied' : open.kind === 'command' ? 'Copy command' : 'Copy prompt'}
          </button>
        )}
        <CopyButton text={prompt} label="Copy prompt" />
      </div>
    </Bar>
  )
}
