// The export Share starts for both its tabs (docs/design/carousel-editor.md, "Export and download"): the saved revision
// rendered to JPEGs, and polled until it is ready.
import type { ExportError } from '#/lib/carousel'
import type { CarouselSync } from '#/lib/carousel-sync'
import { siteConfig } from '#/lib/site'
import type { ExportView } from '#/server/carousel/exports'
import { fetchExport, startExport } from '#/server/carousel/functions'

export type Failure = ExportError | 'not_found' | 'not_draft' | 'bad_slides' | 'invalid_schedule' | 'unreachable'

export const FAILURE_COPY: Record<Failure, string> = {
  render_failed: "A slide didn't finish drawing.",
  unknown: `Something went wrong on ${siteConfig.name}'s side.`,
  not_found: 'This carousel is gone. It may have been deleted.',
  not_draft: "This carousel can't be exported right now.",
  bad_slides: 'A slide you picked is gone. Pick the slides again.',
  invalid_schedule: 'Pick a date and time in the future.',
  unreachable: `${siteConfig.name} couldn't reach the server.`,
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Renders what the server has, so the last edit is saved first. Returns the ready export, or why it isn't. */
export async function renderExport(carouselId: string, sync: CarouselSync): Promise<{ ok: true; export: ExportView } | { ok: false; error: Failure }> {
  try {
    await sync.whenSaved()
    const started = await startExport({ data: { carouselId, revision: sync.getState().revision } })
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
