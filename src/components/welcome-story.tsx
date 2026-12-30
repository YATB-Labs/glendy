// The welcome story's shell (docs/onboarding-story.md): one screen at a time, with the headline, the scene, progress
// bars, Back and Continue. On a phone it is one column, like a phone app's first run. From `lg` up it is two
// panels: the words and controls on the left, the scene on the right. The scenes are in welcome-scenes.tsx and
// welcome-scenes-desktop.tsx, and the agent scene's window in welcome-agent.tsx.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useSize } from '#/components/carousel-editor/shared'
import { Button, FormError, GlendyLogo } from '#/components/ui'
import { pickerPosts } from '#/components/welcome-demo'
import { SCENES, STAGE } from '#/components/welcome-scenes'
import { DESKTOP_SCENES, DESKTOP_STAGE, DESKTOP_STAGE_OF } from '#/components/welcome-scenes-desktop'
import { useI18n } from '#/i18n/react'
import { rowStep } from '#/lib/direction'
import { posthog } from '#/lib/posthog'
import { WELCOME_SCREENS, type WelcomeScreenId } from '#/lib/welcome-story'
import { finishStory, saveStoryScreen } from '#/server/onboarding'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'
import type { ShowcasePost } from '#/server/showcase/posts'

// Tailwind's `lg`, where the shell's classes switch to two panels.
const DESKTOP = '(min-width: 64rem)'
const subscribe = (onChange: () => void) => {
  const query = matchMedia(DESKTOP)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
/** Whether the desktop scenes show. False on the server: the stage draws nothing there, so no phone scene flashes first. */
const useDesktop = () => useSyncExternalStore(subscribe, () => matchMedia(DESKTOP).matches, () => false)

/** Lays a scene out on its fixed canvas and scales it to the room there is. A scene is a picture unless it is `live`. */
function Stage({ label, canvas, live, children }: { label: string; canvas: { width: number; height: number }; live: boolean; children: ReactNode }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>()
  const scale = Math.min(width / canvas.width, height / canvas.height)
  return (
    <div ref={ref} role={live ? 'group' : 'img'} aria-label={label} className="relative my-4 min-h-0 flex-1 lg:col-start-2 lg:row-span-full lg:row-start-1 lg:my-0 lg:rounded-[2.5rem] lg:bg-brand-50 lg:p-6">
      {/* Nothing draws until the room is measured, so the server's still frame never flashes before the scene plays. */}
      {scale > 0 && (
        <div inert={!live} dir="ltr" className="absolute top-1/2 left-1/2 select-none" style={{ ...canvas, transform: `translate(-50%, -50%) scale(${scale})` }}>
          {children}
        </div>
      )}
    </div>
  )
}

/**
 * The story, start to finish, on the showcase's posts and carousel (the snapshot's posts without enough live ones, as
 * the landing page's picker does). It opens on the screen `from`, or else the first, and saves each screen it shows.
 * `onDone` runs once the finished story is saved.
 */
export function WelcomeStory({ showcase, carousel, from, onDone }: { showcase: ShowcasePost[]; carousel: ShowcaseCarousel; from: WelcomeScreenId | null; onDone: () => Promise<void> }) {
  const { t } = useI18n()
  const posts = useMemo(() => pickerPosts(showcase), [showcase])
  const [at, setAt] = useState(() => Math.max(0, WELCOME_SCREENS.findIndex((s) => s.id === from)))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shown = useRef<WelcomeScreenId>(null)
  const saves = useRef<Promise<unknown>>(Promise.resolve())
  const desktop = useDesktop()
  const last = WELCOME_SCREENS.length - 1
  const screen = WELCOME_SCREENS[at]
  async function finish() {
    setPending(true)
    setError(null)
    try {
      await finishStory()
      await onDone()
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }
  const Scene = (desktop ? DESKTOP_SCENES : SCENES)[screen.id]

  useEffect(() => {
    const { id } = WELCOME_SCREENS[at]
    posthog.capture('welcome_screen_viewed', { screen: id, screen_number: at + 1 })
    shown.current = id
    // One save at a time, so a slow one never replaces a newer screen. Losing one only costs the place to come back to.
    saves.current = saves.current.then(() => (shown.current === id ? saveStoryScreen({ data: { screen: id } }) : null)).catch(() => null)
  }, [at])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A live scene's carousel takes the arrow keys while it has focus.
      if (e.defaultPrevented) return
      const by = rowStep(e.key, document.documentElement)
      if (by) setAt((i) => Math.max(0, Math.min(last, i + by)))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [last])

  return (
    <div className="grid min-h-dvh place-items-center">
      {/* From lg: the left column holds the logo, then the progress, words and buttons between two spacer rows; the stage fills the right. */}
      <main className="flex h-dvh max-h-[54rem] w-full max-w-lg flex-col px-5 pt-3 pb-6 lg:grid lg:max-h-none lg:max-w-none lg:grid-cols-[26rem_1fr] xl:grid-cols-[30rem_1fr] lg:grid-rows-[auto_1fr_auto_auto_auto_1.3fr] lg:gap-x-4 lg:p-4">
        <div className="hidden lg:col-start-1 lg:row-start-1 lg:mx-10 lg:block lg:justify-self-start lg:pt-5">
          <GlendyLogo />
        </div>
        <div className="flex items-center gap-1 lg:contents">
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={() => setAt(at - 1)}
            className={`-ms-3 grid size-11 cursor-pointer place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 lg:hidden ${at === 0 ? 'invisible' : ''}`}
          >
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] rtl:-scale-x-100">
              <path d="m10 3-5 5 5 5" />
            </svg>
          </button>
          <div aria-hidden className="flex flex-1 gap-1.5 lg:col-start-1 lg:row-start-3 lg:mx-10 lg:w-56 lg:flex-none">
            {WELCOME_SCREENS.map((s, i) => (
              <span key={s.id} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= at ? 'bg-brand-600' : 'bg-zinc-200'}`} />
            ))}
          </div>
        </div>
        {/* A fixed height from lg, so Continue stays put as the headline's length changes. */}
        <div aria-live="polite" className="lg:col-start-1 lg:row-start-4 lg:mx-10 lg:min-h-[23.5rem] lg:pb-6 xl:min-h-[19rem]">
          <p className="sr-only">
            {t('welcome.screenOf', { screen: at + 1, total: WELCOME_SCREENS.length })}
          </p>
          <h1 className="mt-3 flex min-h-[2.2em] items-end text-3xl leading-[calc(var(--leading-tight)*0.88)] font-semibold tracking-tight text-balance sm:text-4xl lg:mt-7 lg:block lg:min-h-0 lg:text-5xl">{t(screen.headline)}</h1>
          {'line' in screen && <p className="mt-2 text-lg text-zinc-600 lg:mt-5 lg:text-xl">{t(screen.line)}</p>}
        </div>
        <Stage key={`${screen.id}-${desktop}`} label={t(screen.shows)} canvas={desktop ? (DESKTOP_STAGE_OF[screen.id] ?? DESKTOP_STAGE) : STAGE} live={'live' in screen}>
          <Scene posts={posts} carousel={carousel} />
        </Stage>
        <div className="lg:col-start-1 lg:row-start-5 lg:mx-10 lg:flex lg:flex-wrap lg:gap-2">
          <Button className="lg:w-auto lg:min-w-40" disabled={pending} onClick={() => (at === last ? finish() : setAt(at + 1))}>
            {t(at === last ? 'welcome.getStarted' : 'common.continue')}
          </Button>
          {at > 0 && (
            <Button variant="secondary" className="max-lg:hidden lg:w-auto" onClick={() => setAt(at - 1)}>
              {t('common.back')}
            </Button>
          )}
          <FormError message={error} />
        </div>
      </main>
    </div>
  )
}
