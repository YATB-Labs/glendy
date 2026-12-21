// The welcome story's shell (docs/onboarding-story.md): one screen at a time, like a phone app's first run, with the
// headline, the scene, progress bars, Back, Skip and Continue. The scenes are in welcome-scenes.tsx.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSize } from '#/components/carousel-editor/shared'
import { Button } from '#/components/ui'
import { pickerPosts } from '#/components/landing-demo'
import { SCENES, STAGE } from '#/components/welcome-scenes'
import { WELCOME_SCREENS } from '#/lib/welcome-story'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'
import type { ShowcasePost } from '#/server/showcase/posts'

/** Lays a scene out on its fixed canvas and scales it to the room there is, so it looks the same on a phone and a desktop. */
function Stage({ label, children }: { label: string; children: ReactNode }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>()
  const scale = Math.min(width / STAGE.width, height / STAGE.height)
  return (
    <div ref={ref} role="img" aria-label={label} className="relative my-4 min-h-0 flex-1">
      {/* Nothing draws until the room is measured, so the server's still frame never flashes before the scene plays. */}
      {scale > 0 && (
        <div inert className="absolute top-1/2 left-1/2 select-none" style={{ ...STAGE, transform: `translate(-50%, -50%) scale(${scale})` }}>
          {children}
        </div>
      )}
    </div>
  )
}

/**
 * The story, start to finish, on the showcase's posts and carousel (made-up posts without enough real ones, as the
 * landing page's picker does). `onDone` runs on Skip and after the last screen.
 */
export function WelcomeStory({ showcase, carousel, onDone }: { showcase: ShowcasePost[]; carousel: ShowcaseCarousel; onDone: () => void }) {
  const posts = useMemo(() => pickerPosts(showcase), [showcase])
  const [at, setAt] = useState(0)
  const last = WELCOME_SCREENS.length - 1
  const screen = WELCOME_SCREENS[at]
  const Scene = SCENES[screen.id]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setAt((i) => Math.min(last, i + 1))
      if (e.key === 'ArrowLeft') setAt((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [last])

  return (
    <div className="grid min-h-dvh place-items-center">
      <main className="flex h-dvh max-h-[54rem] w-full max-w-lg flex-col px-5 pt-3 pb-6">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Back"
            onClick={() => setAt(at - 1)}
            className={`-ml-3 grid size-11 cursor-pointer place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 ${at === 0 ? 'invisible' : ''}`}
          >
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
              <path d="m10 3-5 5 5 5" />
            </svg>
          </button>
          <div aria-hidden className="flex flex-1 gap-1.5">
            {WELCOME_SCREENS.map((s, i) => (
              <span key={s.id} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= at ? 'bg-brand-600' : 'bg-zinc-200'}`} />
            ))}
          </div>
          <button
            type="button"
            onClick={onDone}
            className="-mr-3 h-11 cursor-pointer rounded-full px-3 text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            Skip
          </button>
        </div>
        <div aria-live="polite">
          <p className="sr-only">
            Screen {at + 1} of {WELCOME_SCREENS.length}
          </p>
          <h1 className="mt-3 flex min-h-[2.2em] items-end text-3xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-4xl">{screen.headline}</h1>
          {'line' in screen && <p className="mt-2 text-lg text-zinc-600">{screen.line}</p>}
        </div>
        <Stage key={screen.id} label={screen.shows}>
          <Scene posts={posts} carousel={carousel} />
        </Stage>
        <Button onClick={() => (at === last ? onDone() : setAt(at + 1))}>{at === last ? 'Get started' : 'Continue'}</Button>
      </main>
    </div>
  )
}
