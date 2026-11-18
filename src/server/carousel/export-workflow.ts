// ExportWorkflow (docs/design/carousel-editor.md, "One renderer"): one Browser Run session screenshots every slide on
// the render route, then the JPEGs go into a zip. Each step is safe to rerun: it rewrites the same R2 keys.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { ExportError } from '#/lib/carousel'
import { EXPORT_SIZE } from '#/lib/carousel-doc'
import { screenshotPages } from './browser'
import { exportForRun, failExport, finishExport, imageKey, renderToken, renderUrl, zipKey, type ExportImage, type ExportParams } from './exports'
import { zip } from './zip'

const RETRY = { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' } } as const

export class ExportWorkflow extends WorkflowEntrypoint<Env, ExportParams> {
  async run(event: WorkflowEvent<ExportParams>, step: WorkflowStep) {
    const { exportId } = event.payload
    const stage: { error: ExportError } = { error: 'unknown' }
    try {
      const run = await step.do('load', RETRY, () => exportForRun(exportId))
      if (!run) return { status: 'skipped' }
      const [width, height] = EXPORT_SIZE[run.aspect]

      stage.error = 'render_failed'
      const images = await step.do('render', RETRY, async (): Promise<ExportImage[]> => {
        const token = await renderToken(run.carouselId, run.revision)
        const urls = Array.from({ length: run.slideCount }, (_, i) => renderUrl(run.carouselId, run.revision, i, token))
        const shots = await screenshotPages(urls, { width, height })
        return Promise.all(
          shots.map(async (jpeg, ordinal) => {
            const key = imageKey(run, ordinal)
            await env.MEDIA.put(key, jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
            return { ordinal, key, width, height }
          }),
        )
      })

      stage.error = 'unknown'
      await step.do('zip', RETRY, async () => {
        const files = await Promise.all(
          images.map(async (image) => {
            const object = await env.MEDIA.get(image.key)
            if (!object) throw new Error(`${image.key} is missing from R2`)
            return { name: image.key.slice(image.key.lastIndexOf('/') + 1), data: new Uint8Array(await object.arrayBuffer()) }
          }),
        )
        await env.MEDIA.put(zipKey(run), zip(files), { httpMetadata: { contentType: 'application/zip' } })
      })

      await step.do('finish', () => finishExport(run, images))
      return { status: 'ready' }
    } catch (error) {
      console.error('Export failed', { exportId, error: String(error).slice(0, 500) })
      await step.do('failed', () => failExport(exportId, stage.error))
      return { status: 'failed', errorCode: stage.error }
    }
  }
}
