// The welcome story's agent scene (docs/onboarding-story.md): a desktop AI app's window on a job, the chat on one side
// and a browser on the other where the carousel fills glendy's editor as the agent's tool calls finish. The window is
// dressed in turn as each agent a creator can pair. Their colors and wording are AGENT_SKINS in src/lib/welcome-story.ts,
// set here as CSS variables, so the markup below names no color of theirs.
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import { MOVE, StorySlide, arrive, useBeat } from '#/components/welcome-scenes'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { siteConfig } from '#/lib/site'
import { AGENT_SKINS, DEMO_AGENT, agentJob, type AgentSkin } from '#/lib/welcome-story'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

// Each product's own mark, so the window can be told apart at a glance. Claude Code and Codex CLI show their maker's.
const MARKS: Record<AgentSkin['mark'], string> = {
  claude:
    'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.4449-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.3861-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
  openai:
    'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
}

function AgentMark({ mark, className }: { mark: AgentSkin['mark']; className: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`flex-none fill-current ${className}`}>
      <path d={MARKS[mark]} />
    </svg>
  )
}

const STROKE = 'fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round]'
const Icon = ({ d, className = 'size-3.5', width = 1.6 }: { d: string; className?: string; width?: number }) => (
  <svg aria-hidden viewBox="0 0 16 16" className={`flex-none ${STROKE} ${className}`} strokeWidth={width}>
    <path d={d} />
  </svg>
)
const BACK = 'M9.5 3.5 5 8l4.5 4.5M5 8h7'
const UP = 'M8 12.5v-9M4.5 7 8 3.5 11.5 7'
const CHECK = 'm3.5 8.5 3 3 6-7'
const PLUS = 'M8 3.5v9M3.5 8h9'

/** The job at the beat the scene is on, with the words of its request and answer. */
export function useAgentJob(carousel: ShowcaseCarousel) {
  const { t } = useI18n()
  const count = carousel.doc.slides.length
  const job = useMemo(() => agentJob(count), [count])
  return { ...job.at(useBeat(job.ms)), request: carousel.styleTitle ? t('welcome.agentRequestStyled', { style: carousel.styleTitle }) : t('welcome.agentRequest'), reply: t('welcome.agentReply', { number: count }) }
}
type Job = ReturnType<typeof useAgentJob>

/** The skin's colors as the CSS variables the window's classes read. */
export const skinVars = ({ colors: c, font }: AgentSkin) =>
  ({ '--a-window': c.window, '--a-bar': c.bar, '--a-line': c.line, '--a-text': c.text, '--a-muted': c.muted, '--a-bubble': c.bubble, '--a-field': c.field, '--a-accent': c.accent, '--a-on-accent': c.onAccent, '--a-mark': c.mark, '--a-ok': c.ok, fontFamily: font }) as CSSProperties

const TINT = 'motion-safe:transition-colors motion-safe:duration-500'
/** Classes for a line of the thread. The phone's thread keeps to its newest lines, so a line to come takes no room there. */
const line = (on: boolean, compact: boolean) => (compact ? (on ? 'motion-safe:animate-drop-in' : 'hidden') : arrive(on))

/** The four agents by name and mark, the one the window is dressed as filled in. `className` places the row. */
export function AgentSwitcher({ skin, className, zoom }: { skin: AgentSkin; className: string; zoom?: number }) {
  return (
    <div className={`absolute flex justify-center gap-1.5 ${className}`} style={{ zoom }}>
      {AGENT_SKINS.map((s) => (
        <span key={s.id} className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium whitespace-nowrap ${TINT} ${s === skin ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-600'}`}>
          <AgentMark mark={s.mark} className="size-3" />
          {s.label}
        </span>
      ))}
    </div>
  )
}

/** The window's title bar: the traffic lights, then the app's mark and name, or a terminal's title in the middle. */
function TitleBar({ skin }: { skin: AgentSkin }) {
  return (
    <div className={`relative flex h-9 flex-none items-center gap-1.5 border-b border-(--a-line) bg-(--a-bar) px-3 ${TINT}`}>
      <span className="size-2.5 rounded-full bg-red-400" />
      <span className="size-2.5 rounded-full bg-amber-400" />
      <span className="size-2.5 rounded-full bg-green-500" />
      {skin.kind === 'terminal' ? (
        <span className="absolute inset-x-0 text-center text-[11px] text-(--a-muted)">{skin.title}</span>
      ) : (
        <span className="ml-2 flex items-center gap-1.5 text-xs font-semibold">
          <AgentMark mark={skin.mark} className="size-3.5 text-(--a-mark)" />
          {skin.title}
        </span>
      )}
    </div>
  )
}

const Spinner = () => <span className="size-3 flex-none rounded-full border-[1.5px] border-current border-t-transparent motion-safe:animate-spin" />

/** A chat app's thread: the creator's message in a bubble, each call as the app lists one, and the answer. */
function AppThread({ job: { skin, request, asked, calls, reply, replied }, compact }: { job: Job; compact: boolean }) {
  const { t } = useI18n()
  const claude = skin.id === 'claude'
  return (
    <>
      <p className={`ml-auto max-w-[88%] bg-(--a-bubble) px-3 py-2 text-[13px] leading-snug ${claude ? 'rounded-xl' : 'rounded-[1.1rem]'} ${line(asked, compact)}`}>{request}</p>
      <div className={`flex flex-col ${claude ? 'gap-1' : 'gap-1.5 py-0.5'}`}>
        {calls.map((call, i) => (
          <p
            key={i}
            className={`flex items-center gap-1.5 text-xs text-(--a-muted) ${claude ? 'h-[30px] rounded-lg border border-(--a-line) px-2' : ''} ${line(call.state !== 'waiting', compact)}`}
          >
            {call.state === 'running' ? <Spinner /> : <Icon d={CHECK} className="size-3" width={2} />}
            {claude && <span className="font-medium text-(--a-text)">{siteConfig.name}</span>}
            <span className={`truncate ${claude ? 'font-mono text-[11px]' : ''}`}>{skin.tool(call.name, t)}</span>
            <Icon d="m6 3.5 4.5 4.5L6 12.5" className={`size-2.5 ${claude ? 'ml-auto' : ''}`} />
          </p>
        ))}
      </div>
      <div className={line(replied, compact)}>
        <p className="text-[13.5px] leading-relaxed" style={{ fontFamily: skin.voice }}>
          {reply}
        </p>
        {claude && <AgentMark mark={skin.mark} className="mt-2 size-4 text-(--a-mark)" />}
      </div>
    </>
  )
}

/** A chat app's composer: the placeholder, an attach button and send. */
function AppComposer({ skin, compact }: { skin: AgentSkin; compact: boolean }) {
  const { t } = useI18n()
  const claude = skin.id === 'claude'
  return (
    <div className={`flex-none border border-(--a-line) bg-(--a-field) shadow-sm ${TINT} ${compact ? 'm-2 flex items-center gap-2 px-2.5 py-1.5' : 'm-3 space-y-3 p-2.5'} ${claude ? 'rounded-2xl' : 'rounded-[1.4rem]'}`}>
      <p className="flex-1 px-0.5 text-xs text-(--a-muted)">{skin.placeholder(t)}</p>
      <div className="flex items-center justify-between text-(--a-muted)">
        {!compact && <Icon d={PLUS} className="size-4" />}
        <span className={`grid size-6 place-items-center bg-(--a-accent) text-(--a-on-accent) ${claude ? 'rounded-lg' : 'rounded-full'}`}>
          <Icon d={UP} className="size-3.5" width={2} />
        </span>
      </div>
    </div>
  )
}

const Dot = ({ className }: { className: string }) => <span className={`mt-[0.45em] size-1.5 flex-none rounded-full ${className}`} />

/** A terminal agent's session: its banner, the creator's prompt, each call on a line, and the answer. */
function TerminalThread({ job: { skin, request, asked, calls, reply, replied }, compact }: { job: Job; compact: boolean }) {
  const { t } = useI18n()
  const codex = skin.id === 'codex'
  return (
    <>
      {!compact && (
        <p className={`flex w-fit items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-semibold ${codex ? 'border-(--a-line)' : 'border-(--a-accent)'}`}>
          {codex ? <span className="text-(--a-muted)">&gt;_</span> : <AgentMark mark={skin.mark} className="size-3 text-(--a-mark)" />}
          {skin.banner}
        </p>
      )}
      <p className={`flex gap-1.5 ${codex ? 'rounded-sm bg-(--a-bubble) px-2 py-1.5' : 'text-(--a-muted)'} ${line(asked, compact)}`}>
        <span className="flex-none">{skin.prompt}</span>
        {request}
      </p>
      <div className="flex flex-col gap-1">
        {calls.map((call, i) => (
          <p key={i} className={`flex gap-1.5 ${line(call.state !== 'waiting', compact)}`}>
            <Dot className={call.state === 'done' ? 'bg-(--a-ok)' : 'bg-(--a-muted) motion-safe:animate-pulse'} />
            <span className="truncate">{skin.tool(call.name, t)}</span>
          </p>
        ))}
      </div>
      <p className={`flex gap-1.5 ${line(replied, compact)}`}>
        <Dot className="bg-(--a-text)" />
        {reply}
      </p>
    </>
  )
}

/** A terminal agent's prompt: Claude Code's ruled box, or Codex's shaded line, over a hint. */
function TerminalPrompt({ skin, compact }: { skin: AgentSkin; compact: boolean }) {
  const { t } = useI18n()
  return (
    <div className={`flex-none ${compact ? 'p-2' : 'p-3'}`}>
      <p className={`flex items-center gap-1.5 px-2 py-1.5 ${skin.id === 'codex' ? 'rounded-sm bg-(--a-field)' : 'rounded-md border border-(--a-line)'}`}>
        {skin.prompt}
        <span className="h-3.5 w-[7px] bg-(--a-text) motion-safe:animate-pulse" />
        <span className="text-(--a-muted)">{skin.placeholder(t)}</span>
      </p>
      {!compact && <p className="mt-1.5 px-2 text-(--a-muted)">{skin.hint}</p>}
    </div>
  )
}

/**
 * The chat side of the window, in the job's skin. `compact` is the phone's: a shorter composer, no banner, and the
 * thread kept to its newest lines, as a chat scrolls.
 */
export function AgentChat({ job, compact = false }: { job: Job; compact?: boolean }) {
  const { skin } = job
  const terminal = skin.kind === 'terminal'
  return (
    <div className={`flex size-full flex-col bg-(--a-window) text-(--a-text) ${TINT}`}>
      <TitleBar skin={skin} />
      <div className={`flex min-h-0 flex-1 flex-col overflow-hidden *:flex-none ${compact ? 'justify-end' : ''} ${terminal ? 'gap-3 px-3 py-3 text-[11px] leading-normal' : 'gap-3 p-3'}`}>
        {terminal ? <TerminalThread job={job} compact={compact} /> : <AppThread job={job} compact={compact} />}
      </div>
      <div className={terminal ? 'text-[11px]' : ''}>{terminal ? <TerminalPrompt skin={skin} compact={compact} /> : <AppComposer skin={skin} compact={compact} />}</div>
    </div>
  )
}

const TOOLS: [label: PlainKey, icon: string][] = [
  ['welcome.editorText', 'M3.5 4V3h9v1M8 3v10M6.5 13h3'],
  ['welcome.editorElements', 'M2.5 2.5h4.5v4.5H2.5zM11.5 7a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM4.75 9.5 7 13.5H2.5zM9.5 9.5h4v4h-4z'],
  ['common.navUploads', 'M5 12.5H4.5a3 3 0 0 1-.4-5.97 4 4 0 0 1 7.8 0 3 3 0 0 1-.4 5.97H11M8 13.5V8m-2 2 2-2 2 2'],
  ['common.navCarousels', 'M5.5 3h5v10h-5zM2.5 5v6M13.5 5v6'],
]

/** A slide on the editor's canvas under its numbered label, as the board draws a frame. */
function Frame({ carousel, index, width, on, label }: { carousel: ShowcaseCarousel; index: number; width: number; on: boolean; label: boolean }) {
  const { t } = useI18n()
  return (
    <li className={`relative ${arrive(on)}`}>
      <StorySlide slide={carousel.doc.slides[index]} aspect={carousel.doc.aspect} width={width} className="rounded-lg!" />
      <span className="absolute -bottom-2.5 left-1/2 flex h-5 -translate-x-1/2 items-center gap-1 rounded-full bg-zinc-900 px-0.5 text-[9px] font-semibold whitespace-nowrap text-white ring-2 ring-white">
        <span className="grid size-4 place-items-center rounded-full bg-white text-zinc-900 tabular-nums">{index + 1}</span>
        {label && <span className="pr-2">{t('welcome.slide', { number: index + 1 })}</span>}
      </span>
    </li>
  )
}

const DOTS = 'bg-zinc-50 bg-[radial-gradient(var(--color-zinc-300)_1px,transparent_1px)] bg-size-[14px_14px]'

/**
 * The browser side of the window: a tab and an address bar in the skin's chrome, and in the page the Carousels page,
 * then the carousel editor, which opens once the agent has created the carousel and where a slide lands for each frame
 * it adds. `compact` is the phone's: no tab or tool rail, and the slides in one row.
 */
export function AgentBrowser({ job, carousel, compact = false }: { job: Job; carousel: ShowcaseCarousel; compact?: boolean }) {
  const { t } = useI18n()
  const { opened, landed } = job
  const count = carousel.doc.slides.length
  const nav = (d: string): ReactNode => <Icon d={d} className="size-3 text-(--a-muted)" />
  const chip = 'flex h-6 flex-none items-center gap-1 rounded-full bg-zinc-100 px-2.5 text-[10px] font-medium text-zinc-700'
  return (
    <div className={`flex size-full flex-col bg-(--a-bar) font-sans text-(--a-text) ${TINT}`}>
      {!compact && (
        <div className="flex h-9 flex-none items-end gap-2 px-2.5">
          <p className={`flex h-7 w-36 items-center gap-1.5 rounded-t-lg bg-(--a-window) px-2.5 text-[11px] ${TINT}`}>
            <GlendyMark size={13} mood={landed === count ? 'happy' : 'idle'} className="flex-none" />
            <span className="truncate">{opened ? carousel.title : t('common.navCarousels')}</span>
          </p>
          <Icon d={PLUS} className="mb-2 size-3 text-(--a-muted)" />
        </div>
      )}
      <div className={`flex h-9 flex-none items-center gap-2.5 px-3 ${compact ? '' : 'bg-(--a-window)'} ${TINT}`}>
        {nav(BACK)}
        {!compact && nav('M6.5 3.5 11 8l-4.5 4.5M11 8H4')}
        {nav('M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.5H10')}
        <p className={`h-6 min-w-0 flex-1 truncate rounded-full px-3 text-[11px] leading-6 ${compact ? 'bg-(--a-window)' : 'bg-(--a-bar)'} ${TINT}`}>{opened ? DEMO_AGENT.address : DEMO_AGENT.address.split('/').slice(0, 2).join('/')}</p>
      </div>
      <div className="relative min-h-0 flex-1 bg-white text-zinc-900">
        <div className={`absolute inset-0 flex flex-col gap-3 ${compact ? 'p-3' : 'p-5'} ${MOVE} ${opened ? 'opacity-0' : ''}`}>
          <p className={`flex items-center justify-between font-semibold tracking-tight ${compact ? 'text-sm' : 'text-lg'}`}>
            {t('common.navCarousels')}
            <span className={buttonClass('primary', 'sm')} style={{ zoom: compact ? 0.7 : 0.8 }}>
              {t('welcome.createFromScratch')}
            </span>
          </p>
          <p className="grid flex-1 place-items-center rounded-2xl border-2 border-dashed border-zinc-200 text-xs text-zinc-500">{t('welcome.noCarousels')}</p>
        </div>
        <div className={`absolute inset-0 flex ${MOVE} ${opened ? '' : 'opacity-0'}`}>
          {!compact && (
            <div className="flex w-[54px] flex-none flex-col items-center gap-4 border-r border-zinc-100 pt-3.5 text-zinc-700">
              <Icon d={BACK} className="size-4" />
              {TOOLS.map(([label, icon]) => (
                <p key={label} className="flex flex-col items-center gap-1 text-[9px] font-medium text-zinc-600">
                  <Icon d={icon} className="size-[18px] text-zinc-800" width={1.3} />
                  {t(label)}
                </p>
              ))}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {!compact && (
              <div className="flex h-12 flex-none items-center gap-2 border-b border-zinc-100 px-3">
                <Icon d={BACK} className="size-4 text-zinc-700" />
                <p className="min-w-0 truncate text-[13px] font-semibold">{carousel.title}</p>
                <span className="flex-none text-[10px] text-zinc-400">{t('welcome.saved')}</span>
                <span className={`${buttonClass('primary', 'sm')} ml-auto flex-none`} style={{ zoom: 0.8 }}>
                  {t('welcome.share')}
                </span>
              </div>
            )}
            <p className={`flex flex-none items-center gap-2 border-b border-zinc-100 px-3 text-xs font-semibold ${compact ? 'h-8' : 'h-10'}`}>
              <Icon d="m6 3.5 4.5 4.5L6 12.5" className="size-3 text-zinc-500" />
              {t('welcome.finalCarousel')}
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 tabular-nums">
                {landed} / {count}
              </span>
              {!compact && (
                <>
                  <span className={`${chip} ml-auto`}>{t('common.preview')}</span>
                  <span className={chip}>
                    <Icon d={PLUS} className="size-2.5" />
                    {t('welcome.addSlide')}
                  </span>
                </>
              )}
            </p>
            <ol className={`relative flex min-h-0 flex-1 flex-wrap place-content-center justify-center ${DOTS} ${compact ? 'gap-2 px-2 pb-2' : 'gap-x-3.5 gap-y-8 px-2 pb-4'}`}>
              {carousel.doc.slides.map((slide, i) => (
                <Frame key={slide.id} carousel={carousel} index={i} width={compact ? 56 : 102} on={i < landed} label={!compact} />
              ))}
              {!compact && (
                <li className="absolute right-2.5 bottom-2.5 flex h-7 items-center gap-2.5 rounded-full bg-white px-3 text-[10px] font-medium text-zinc-700 shadow-soft ring-1 ring-zinc-900/5">
                  <span>−</span>
                  <span className="tabular-nums">33%</span>
                  <span>+</span>
                  <span className="font-semibold text-zinc-900">{t('welcome.fit')}</span>
                </li>
              )}
            </ol>
          </div>
        </div>
      </div>
    </div>
  )
}
