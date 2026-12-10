import type { CSSProperties } from 'react'

// Brand colors and neutrals only, as classes, so the palette stays in styles.css.
const CONFETTI = ['bg-brand-500', 'bg-brand-100', 'bg-amber-300', 'bg-pink-400', 'bg-emerald-400', 'bg-brand-600']

/** A one-time burst from behind the mascot, for the brand's first export or first live carousel. Hidden when motion is reduced. */
export function Confetti() {
  return (
    <div aria-hidden className="pointer-events-none absolute top-16 left-1/2 hidden motion-safe:block">
      {Array.from({ length: 18 }, (_, i) => {
        const angle = Math.PI * (0.1 + (0.8 * i) / 17)
        const reach = 110 + (i % 3) * 40
        const style = { '--to-x': `${Math.cos(angle) * reach * -1}px`, '--to-y': `${Math.sin(angle) * -reach + 90}px`, '--spin': `${(i % 2 ? 1 : -1) * (180 + i * 25)}deg` } as CSSProperties
        return <span key={i} className={`absolute size-2 animate-confetti rounded-[2px] ${CONFETTI[i % CONFETTI.length]}`} style={style} />
      })}
    </div>
  )
}
