import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { ANIMATIONS, BLEND_MS, BLINK_EVERY, BROWS, BROW_WIDTH, EYE, EYES, MOUTH, ease, mixPose, poseAt, poseAttrs, type Mood, type Pose } from '#/lib/mascot'

const TONES = { brand: 'text-brand-500', muted: 'text-zinc-300' } as const

type GlendyMarkProps = {
  size?: number
  mood?: Mood
  /** Moves the mascot. Ignored under prefers-reduced-motion, where each mood holds a still pose. */
  animated?: boolean
  tone?: keyof typeof TONES
  /** Empty for a decorative mascot. */
  alt?: string
  className?: string
}

const REDUCED = '(prefers-reduced-motion: reduce)'
const subscribe = (onChange: () => void) => {
  const query = matchMedia(REDUCED)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
/** Whether the viewer asks for reduced motion: true on the server, so nothing moves before hydration. */
export const useReducedMotion = () => useSyncExternalStore(subscribe, () => matchMedia(REDUCED).matches, () => true)

/** The glendy mascot, drawn from src/lib/mascot.ts. Wiggles on hover of itself or of the nearest `group` ancestor. */
export function GlendyMark({ size = 32, mood = 'idle', animated = true, tone = 'brand', alt = '', className = '' }: GlendyMarkProps) {
  const reduced = useReducedMotion()
  const live = animated && !reduced
  const body = useRef<SVGPathElement>(null)
  const face = useRef<SVGGElement>(null)
  const eyes = useRef<SVGGElement>(null)
  const mouth = useRef<SVGPathElement>(null)
  const brows = useRef<SVGGElement>(null)
  const shown = useRef<Pose | null>(null)

  // A layout effect paints the first frame before the browser does, so a mood change never flashes the still pose.
  useLayoutEffect(() => {
    if (!live) {
      shown.current = null
      return
    }
    const from = shown.current ?? ANIMATIONS[mood].still
    const blinkAt = Math.random() * BLINK_EVERY
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const ms = now - start
      const pose = mixPose(from, poseAt(mood, ms, blinkAt), ease(Math.min(ms / BLEND_MS, 1)))
      const a = poseAttrs(pose)
      body.current?.setAttribute('d', a.body)
      face.current?.setAttribute('transform', a.face)
      eyes.current?.setAttribute('transform', a.eyes)
      eyes.current?.querySelectorAll('ellipse').forEach((e) => e.setAttribute('ry', String(a.ry)))
      mouth.current?.setAttribute('d', a.mouth)
      brows.current?.setAttribute('opacity', String(a.brows))
      brows.current?.querySelectorAll('path').forEach((brow, i) => brow.setAttribute('transform', a.brow[i]))
      shown.current = pose
      frame = requestAnimationFrame(tick)
    }
    tick(start)
    return () => cancelAnimationFrame(frame)
  }, [mood, live])

  const a = poseAttrs(ANIMATIONS[mood].still)
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      data-mood={mood}
      className={`shrink-0 overflow-visible select-none motion-safe:hover:animate-wiggle motion-safe:group-hover:animate-wiggle ${TONES[tone]} ${className}`}
    >
      <path ref={body} d={a.body} fill="currentColor" />
      <g ref={face} transform={a.face}>
        <g ref={eyes} transform={a.eyes} className="fill-zinc-950">
          {EYES.map(([cx, cy]) => (
            <ellipse key={cx} cx={cx} cy={cy} rx={EYE.rx} ry={a.ry} />
          ))}
        </g>
        <path ref={mouth} d={a.mouth} fill="none" strokeWidth={MOUTH.width} strokeLinecap="round" className="stroke-zinc-950" />
        <g ref={brows} opacity={a.brows} fill="none" strokeWidth={BROW_WIDTH} strokeLinecap="round" className="stroke-zinc-950">
          {BROWS.map(({ d }, i) => (
            <path key={d} d={d} transform={a.brow[i]} />
          ))}
        </g>
      </g>
    </svg>
  )
}
