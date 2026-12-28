// Original post (docs/design/carousel-editor.md, "Layout"): a top-bar button opens the source video in a popover, and Pop
// out moves it to the browser's picture-in-picture window, so it plays anywhere while the creator edits. Playing it never
// changes a slide; picking a slide's moment stays with the frame timeline.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CARD, buttonClass } from '#/components/ui'
import { VideoPlayer } from '#/components/video-player'
import { useI18n } from '#/i18n/react'
import { useSource } from './shared'

export function SourceVideo() {
  const { t } = useI18n()
  const { videoUrl } = useSource()
  const video = useRef<HTMLVideoElement>(null)
  const [open, setOpen] = useState(false)
  const [popped, setPopped] = useState(false)
  // Firefox has its own picture-in-picture toggle but no API for a page's button, so there it has no Pop out.
  const canPop = useSyncExternalStore(
    () => () => {},
    () => document.pictureInPictureEnabled,
    () => false,
  )

  useEffect(() => {
    const v = video.current
    if (!v) return
    const leave = () => setPopped(false)
    v.addEventListener('leavepictureinpicture', leave)
    return () => v.removeEventListener('leavepictureinpicture', leave)
  }, [videoUrl])

  if (!videoUrl) return null

  function close() {
    setOpen(false)
    video.current?.pause()
  }
  async function popOut() {
    try {
      await video.current?.requestPictureInPicture()
      setPopped(true)
      setOpen(false)
    } catch {
      // The browser refused (a policy or no frame yet); the popover stays as it was.
    }
  }
  function toggle() {
    if (popped) {
      void document.exitPictureInPicture().catch(() => undefined)
      setOpen(true)
    } else if (open) close()
    else setOpen(true)
  }

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        close()
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="source-video"
        onClick={toggle}
        data-on={open || popped}
        className={`${buttonClass('secondary', 'sm')} whitespace-nowrap data-[on=true]:bg-brand-50 data-[on=true]:text-brand-700`}
      >
        <span aria-hidden className="text-brand-600">
          ▶
        </span>
        {t('editor.sourceTitle')}
      </button>
      {/* Always mounted, so the video keeps its place between opens and keeps playing once popped out. */}
      <section id="source-video" aria-label={t('editor.sourceTitle')} hidden={!open} className={`absolute top-full start-0 z-40 mt-2 w-72 p-3 sm:end-0 sm:start-auto sm:w-75 ${CARD}`}>
        <div className="flex items-center gap-1 pb-2 ps-1.5">
          <h2 className="flex-1 text-sm font-semibold">{t('editor.sourceTitle')}</h2>
          {canPop && (
            <button type="button" onClick={popOut} className={buttonClass('secondary', 'sm')}>
              {t('editor.sourcePopOut')}
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label={t('editor.sourceClose')}
            className="flex size-11 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
          >
            ×
          </button>
        </div>
        <VideoPlayer player={video} src={videoUrl} label={t('editor.sourceTitle')} className="max-h-[60dvh] rounded-2xl" />
        {canPop && <p className="mt-2 px-1 text-xs text-zinc-500">{t('editor.sourcePopHint')}</p>}
      </section>
    </div>
  )
}
