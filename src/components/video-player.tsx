// The app's video player: a timeline that can carry marks, such as review comments, with sound, speed and full screen, and
// a compact and a wide view where the page has both. Keys as on YouTube: Space or K, ← and →, J and L, M, F, and T.
import { useCallback, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { useI18n } from '#/i18n/react'
import { clock } from '#/lib/format'

const EVENTS = ['timeupdate', 'seeking', 'seeked', 'play', 'pause', 'ended', 'waiting', 'playing', 'loadedmetadata', 'loadeddata', 'durationchange', 'volumechange', 'ratechange', 'error']

function listen(video: RefObject<HTMLVideoElement | null>, onChange: () => void) {
  const el = video.current
  for (const event of EVENTS) el?.addEventListener(event, onChange)
  return () => {
    for (const event of EVENTS) el?.removeEventListener(event, onChange)
  }
}

/** What `read` finds on the video, kept current, or `otherwise` while there is none. `read` rounds what changes by itself, such as the time. */
export function useVideo<T extends string | number | boolean | null>(video: RefObject<HTMLVideoElement | null>, read: (video: HTMLVideoElement) => T, otherwise: T) {
  const subscribe = useCallback((onChange: () => void) => listen(video, onChange), [video])
  return useSyncExternalStore(subscribe, () => (video.current ? read(video.current) : otherwise), () => otherwise)
}

function onFullScreenChange(onChange: () => void) {
  document.addEventListener('fullscreenchange', onChange)
  return () => document.removeEventListener('fullscreenchange', onChange)
}

/** The time on the player's clock: "0:04" from 4.0 to 4.99 seconds. */
export const moment = (ms: number) => clock(Math.floor(ms / 1000) * 1000)

const SPEEDS = [1, 1.5, 2, 0.5]
/** How long the controls stay after the pointer last moved. */
const AWAKE_MS = 2500

const CONTROL = 'grid h-11 min-w-11 flex-none cursor-pointer place-items-center rounded-full transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white sm:h-9 sm:min-w-9'

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
      {children}
    </svg>
  )
}

export type VideoMark = { id: string; timeMs: number; label: string }

export function VideoPlayer({
  src,
  poster,
  label,
  durationMs = null,
  marks = [],
  onMark,
  wide,
  onWide,
  download,
  player,
  className = '',
}: {
  src: string
  poster?: string
  label: string
  /** Its length, if it's known before the browser has read the file. */
  durationMs?: number | null
  /** Moments on the timeline. The page lists them too: they are for the pointer only. */
  marks?: VideoMark[]
  onMark?: (mark: VideoMark) => void
  /** Whether the page shows it wide. Without `onWide` there is no such choice. */
  wide?: boolean
  onWide?: () => void
  /** The file to save, from a button in the top right corner. */
  download?: { href: string; label: string }
  /** For a page that reads or moves the video itself. */
  player?: RefObject<HTMLVideoElement | null>
  /** Its size and shape. Without a height, the video gives it one. */
  className?: string
}) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const own = useRef<HTMLVideoElement>(null)
  const video = player ?? own
  const [awake, setAwake] = useState(false)
  const sleep = useRef<number>(undefined)

  const known = (durationMs ?? 0) / 1000
  const paused = useVideo(video, (v) => v.paused, true)
  const time = useVideo(video, (v) => Math.round(v.currentTime * 10) / 10, 0)
  const duration = useVideo(video, (v) => (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : known), known)
  const volume = useVideo(video, (v) => (v.muted ? 0 : v.volume), 1)
  const speed = useVideo(video, (v) => v.playbackRate, 1)
  const waiting = useVideo(video, (v) => !v.paused && v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA, false)
  const broken = useVideo(video, (v) => v.error !== null, false)
  const full = useSyncExternalStore(onFullScreenChange, () => root.current !== null && document.fullscreenElement === root.current, () => false)
  const shown = paused || awake

  function wake() {
    setAwake(true)
    window.clearTimeout(sleep.current)
    sleep.current = window.setTimeout(() => setAwake(false), AWAKE_MS)
  }
  const change = (act: (v: HTMLVideoElement) => void) => {
    if (video.current) act(video.current)
  }
  // Playing is refused when the file can't be read, which `broken` says.
  const toggle = () => change((v) => (v.paused ? void v.play().catch(() => {}) : v.pause()))
  const seek = (to: number) => change((v) => (v.currentTime = Math.min(Math.max(to, 0), duration || Infinity)))
  const skip = (by: number) => change((v) => seek(v.currentTime + by))
  const mute = () => change((v) => (v.muted = !v.muted))
  function toggleFull() {
    if (full) return void document.exitFullscreen()
    if (root.current?.requestFullscreen) return void root.current.requestFullscreen().catch(() => {})
    // An iPhone gives full screen only to the video itself, with its own controls.
    change((v) => (v as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.())
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || broken) return
    const keys: Record<string, (() => void) | undefined> = {
      ' ': toggle,
      k: toggle,
      ArrowLeft: () => skip(-5),
      ArrowRight: () => skip(5),
      j: () => skip(-10),
      l: () => skip(10),
      m: mute,
      f: toggleFull,
      t: onWide,
    }
    const act = keys[e.key]
    // Space presses the button it is on.
    if (!act || (e.key === ' ' && e.target instanceof HTMLButtonElement)) return
    e.preventDefault()
    // A viewer around it has its own use for the arrows.
    e.stopPropagation()
    wake()
    act()
  }

  return (
    <div
      ref={root}
      dir="ltr"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerMove={(e) => e.pointerType === 'mouse' && wake()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setAwake(false)}
      className={`relative flex flex-col overflow-hidden bg-zinc-950 text-white outline-none [&:fullscreen]:rounded-none ${shown ? '' : 'cursor-none'} ${className}`}
    >
      <video
        ref={video}
        playsInline
        preload="metadata"
        src={src}
        poster={poster}
        aria-label={label}
        // A tap brings the controls first; a click has them already.
        onClick={(e) => {
          const touch = (e.nativeEvent as PointerEvent).pointerType === 'touch'
          if (touch) wake()
          if (!touch || shown) toggle()
        }}
        onDoubleClick={toggleFull}
        className={`min-h-0 w-full flex-auto object-contain ${broken ? 'invisible' : ''}`}
      />
      {/* Also over a video this browser can't play: then the file is all there is. */}
      {download && (
        <a
          href={download.href}
          download
          aria-label={download.label}
          title={download.label}
          onPointerMove={wake}
          className={`absolute end-2 top-2 z-10 bg-black/60 transition-[background-color,opacity] hover:pointer-events-auto hover:bg-black/80 hover:opacity-100 focus-visible:opacity-100 sm:end-3 sm:top-3 ${CONTROL} ${shown || broken ? '' : 'pointer-events-none opacity-0'}`}
        >
          <Glyph>
            <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />
          </Glyph>
        </a>
      )}
      {broken ? (
        <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-zinc-300">{t('media.cantPlay')}</p>
      ) : (
        <>
          {waiting && <span aria-hidden className="pointer-events-none absolute inset-0 m-auto size-10 rounded-full border-4 border-white/30 border-t-white motion-safe:animate-spin" />}
          <div
            onPointerDown={wake}
            onPointerMove={wake}
            // Under the pointer they stay, however long it rests there.
            className={`absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-2 pt-8 pb-1 transition-opacity duration-200 hover:pointer-events-auto hover:opacity-100 has-focus-visible:opacity-100 sm:px-3 ${shown ? '' : 'pointer-events-none opacity-0'}`}
          >
            <div className="relative mx-1 h-5">
              <input
                type="range"
                min={0}
                max={duration}
                step="any"
                value={Math.min(time, duration)}
                onChange={(e) => {
                  wake()
                  seek(Number(e.target.value))
                }}
                aria-label={t('media.seek')}
                aria-valuetext={t('media.position', { time: moment(time * 1000), total: clock(duration * 1000) })}
                // Without a width of its own, the thumb is where the pointer is.
                className="peer absolute inset-0 size-full cursor-pointer appearance-none opacity-0 [&::-moz-range-thumb]:size-px [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-px [&::-webkit-slider-thumb]:appearance-none"
              />
              <span aria-hidden className="pointer-events-none absolute inset-x-0 top-2 h-1 overflow-hidden rounded-full bg-white/30 outline-offset-4 peer-focus-visible:outline-2 peer-focus-visible:outline-white">
                <span className="block h-full bg-brand-500" style={{ width: `${duration ? (time / duration) * 100 : 0}%` }} />
              </span>
              {duration > 0 &&
                marks.map((mark) => (
                  <button
                    key={mark.id}
                    type="button"
                    tabIndex={-1}
                    aria-hidden
                    title={mark.label}
                    onClick={() => onMark?.(mark)}
                    style={{ insetInlineStart: `${Math.min(mark.timeMs / 1000 / duration, 1) * 100}%` }}
                    className="absolute top-1 size-3 -translate-x-1/2 cursor-pointer rounded-full border-2 border-white bg-brand-500 transition-transform after:absolute after:-inset-1.5 hover:scale-125"
                  />
                ))}
            </div>
            <div className="@container flex items-center gap-1 text-sm">
              <button type="button" aria-label={t(paused ? 'media.play' : 'media.pause')} onClick={toggle} className={CONTROL}>
                <Glyph>{paused ? <path d="M7 4.5v15l12-7.5Z" className="fill-current" /> : <path d="M8 5v14M16 5v14" strokeWidth={4} />}</Glyph>
              </button>
              <button type="button" aria-label={t(volume ? 'media.mute' : 'media.unmute')} onClick={mute} className={CONTROL}>
                <Glyph>
                  <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5Z" />
                  {volume ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" /> : <path d="m16 9.5 5 5M21 9.5l-5 5" />}
                </Glyph>
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                aria-label={t('media.volume')}
                onChange={(e) =>
                  change((v) => {
                    const to = Number(e.target.value)
                    v.muted = to === 0
                    // At 0 it keeps its volume, for Unmute to bring back.
                    if (to) v.volume = to
                  })
                }
                onKeyDown={(e) => e.key.startsWith('Arrow') && e.stopPropagation()}
                className="hidden w-16 cursor-pointer accent-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white @md:block"
              />
              <span aria-hidden className="ms-1 flex-1 truncate tabular-nums">
                {moment(time * 1000)} / {clock(duration * 1000)}
              </span>
              <button
                type="button"
                aria-label={t('media.speed', { rate: speed })}
                title={t('media.speed', { rate: speed })}
                onClick={() => change((v) => (v.playbackRate = SPEEDS[(SPEEDS.indexOf(v.playbackRate) + 1) % SPEEDS.length]))}
                className={`${CONTROL} px-2 font-medium tabular-nums`}
              >
                {speed}×
              </button>
              {onWide && (
                <button type="button" aria-label={t(wide ? 'media.compactView' : 'media.wideView')} title={t(wide ? 'media.compactView' : 'media.wideView')} onClick={onWide} className={`${CONTROL} max-lg:hidden`}>
                  <Glyph>
                    {wide ? (
                      <>
                        <rect x="2" y="6" width="13" height="12" rx="2" />
                        <path d="M19 7v10M22 7v10" />
                      </>
                    ) : (
                      <rect x="2" y="7" width="20" height="10" rx="2" />
                    )}
                  </Glyph>
                </button>
              )}
              <button type="button" aria-label={t(full ? 'media.exitFullScreen' : 'media.fullScreen')} title={t(full ? 'media.exitFullScreen' : 'media.fullScreen')} onClick={toggleFull} className={CONTROL}>
                <Glyph>{full ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}</Glyph>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
