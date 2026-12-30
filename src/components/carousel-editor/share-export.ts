// The export Share starts for both its tabs (docs/design/carousel-editor.md, "Export and download"): the saved revision
// rendered to JPEGs, and polled until it is ready.
import type { PlainKey } from '#/i18n/translate'
import type { ExportError } from '#/lib/carousel'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { ExportView } from '#/server/carousel/exports'
import { fetchExport, startExport } from '#/server/carousel/functions'

export type Failure = ExportError | 'not_found' | 'conversion_id' | 'not_draft' | 'bad_slides' | 'invalid_schedule' | 'unreachable'

export const FAILURE_KEYS = {
  render_failed: 'editorPanels.shareErrorRender',
  unknown: 'editorPanels.shareErrorUnknown',
  not_found: 'editorPanels.shareErrorGone',
  conversion_id: 'editorPanels.shareErrorGone',
  not_draft: 'editorPanels.shareErrorNotDraft',
  bad_slides: 'editorPanels.shareErrorBadSlides',
  invalid_schedule: 'editorPanels.shareErrorSchedule',
  unreachable: 'editorPanels.shareErrorUnreachable',
} as const satisfies Record<Failure, PlainKey>

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Renders what the server has, so an open editor's last edit is saved first. Returns the ready export, or why it isn't. */
export async function renderExport(carouselId: string, sync?: CarouselSync): Promise<{ ok: true; export: ExportView } | { ok: false; error: Failure }> {
  try {
    await sync?.whenSaved()
    const started = await startExport({ data: { carouselId, revision: sync?.getState().revision } })
    if (!started.ok) return started
    let current = started.export
    while (current.status === 'rendering') {
      await wait(1000)
      const polled = await fetchExport({ data: { exportId: current.id } })
      if (!polled.ok) return polled
      current = polled.export
    }
    if (current.status === 'failed' || !current.zipUrl) return { ok: false, error: current.errorCode ?? 'unknown' }
    return { ok: true, export: current }
  } catch {
    return { ok: false, error: 'unreachable' }
  }
}
