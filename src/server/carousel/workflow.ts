// ConversionWorkflow (docs/design/video-to-carousel.md): finds the post's files, downloads them into R2, and
// saves each stage on the conversion row. One step per external call, so a resumed run skips finished work.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { MAX_VIDEO_MS, type ConversionError } from '#/lib/carousel'
import { getRun, runFinished, startRun, type ApifyRun } from './apify'
import { conversionForRun, updateConversion, type ConversionForRun } from './conversions'
import { downloadItem, findAsset } from './download'
import { APIFY_ACTORS, apifyResult, ConversionFailure, graphPageVideo, usesApify, type ScrapedPost } from './scrape'

export type ConversionParams = { conversionId: string; attempt: number }

const RETRY = { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' } } as const
const POLL_INTERVAL = '10 seconds'
/** 12 checks, 10 seconds apart. A single-post scrape takes well under a minute. */
const POLLS = 12
/** Signed URLs can expire between the scrape and the download; scrape once more for fresh ones. */
const SCRAPE_ROUNDS = 2

type Outcome<T> = { ok: true; value: T } | { ok: false; code: ConversionError; detail: string | null }

/** Returns a known failure instead of throwing it, so Workflows doesn't retry what can't pass. */
async function outcome<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (error) {
    if (error instanceof ConversionFailure) return { ok: false, code: error.code, detail: error.detail }
    throw error
  }
}

function unwrap<T>(result: Outcome<T>): T {
  if (!result.ok) throw new ConversionFailure(result.code, result.detail)
  return result.value
}

export class ConversionWorkflow extends WorkflowEntrypoint<Env, ConversionParams> {
  async run(event: WorkflowEvent<ConversionParams>, step: WorkflowStep) {
    const { conversionId, attempt } = event.payload
    const conversion = await step.do('load', () => conversionForRun(conversionId, attempt))
    if (!conversion) return { status: 'skipped' }
    // What a step that ran out of retries means, by stage.
    let stageError: ConversionError = 'scrape_failed'

    try {
      await step.do('status:downloading', () => updateConversion(conversionId, attempt, { status: 'downloading' }))
      const video = await step.do('find-video', async () => (await findAsset(conversion.postId, 'video', 0)) ?? null)
      if (!video) {
        stageError = 'download_failed'
        await this.fetchSource(step, conversion)
      }
      await step.do('ready', () => updateConversion(conversionId, attempt, { status: 'ready' }))
      return { status: 'ready' }
    } catch (error) {
      const failure = error instanceof ConversionFailure ? error : new ConversionFailure(stageError, String(error).slice(0, 500))
      await step.do('finished', () =>
        updateConversion(conversionId, attempt, { status: 'failed', errorCode: failure.code, errorDetail: failure.detail }),
      )
      return { status: 'failed', errorCode: failure.code }
    }
  }

  /** Scrapes the post and downloads its files, scraping again when the URLs went stale. */
  private async fetchSource(step: WorkflowStep, c: ConversionForRun) {
    const source = usesApify(c.platform) ? 'apify' : 'graph'
    let costUsd = 0
    for (let round = 0; round < SCRAPE_ROUNDS; round++) {
      const scraped = await this.scrape(step, c, round, (cost) => (costUsd += cost))
      if (scraped.kind !== 'video') throw new ConversionFailure('not_a_video', `scraped a ${scraped.kind}`)
      const durationMs = scraped.durationMs ?? c.durationMs
      if (durationMs !== null && durationMs > MAX_VIDEO_MS) throw new ConversionFailure('too_long', `${durationMs} ms`)

      let expired = false
      for (const item of scraped.items) {
        const name = `download:${round}:${item.role}:${item.ordinal}`
        const download = () =>
          step.do(name, RETRY, () => outcome(() => downloadItem({ accountId: c.accountId, postId: c.postId, source }, scraped, item)))
        if (item.role === 'cover' || item.role === 'audio') {
          // Nice to have: a cover or music track that won't download never fails the conversion.
          await download().catch((error: unknown) => console.warn('Skipped an asset', { name, error: String(error) }))
          continue
        }
        const result = unwrap(await download())
        if ('expired' in result) {
          expired = true
          break
        }
      }
      if (!expired) return
    }
    throw new ConversionFailure('download_failed', 'the file URLs kept expiring')
  }

  private async scrape(step: WorkflowStep, c: ConversionForRun, round: number, addCost: (usd: number) => number): Promise<ScrapedPost> {
    if (!usesApify(c.platform)) {
      return unwrap(await step.do(`scrape:${round}:graph`, RETRY, () => outcome(() => graphPageVideo(c.accountId, c.platformAccountId, c.platformPostId))))
    }
    const { actor, input } = APIFY_ACTORS[c.platform]
    const started = await step.do(`scrape:${round}:start`, RETRY, async () => {
      const run = await startRun(actor, input(c.permalink))
      await updateConversion(c.id, c.attempt, { scrapeRunId: run.id })
      return run
    })
    let run: ApifyRun = started
    for (let n = 0; n < POLLS && !runFinished(run.status); n++) {
      await step.sleep(`scrape:${round}:wait:${n}`, POLL_INTERVAL)
      run = await step.do(`scrape:${round}:poll:${n}`, RETRY, () => getRun(started.id))
    }
    if (!runFinished(run.status)) throw new ConversionFailure('scrape_failed', `run ${run.id} still ${run.status}`)
    const total = addCost(run.costUsd ?? 0)
    await step.do(`scrape:${round}:cost`, () => updateConversion(c.id, c.attempt, { scrapeRunId: run.id, scrapeCostUsd: total }))
    if (run.status !== 'SUCCEEDED') throw new ConversionFailure('scrape_failed', `run ${run.id} ended ${run.status}`)
    const platform = c.platform
    return unwrap(await step.do(`scrape:${round}:result`, RETRY, () => outcome(() => apifyResult(platform, run.datasetId))))
  }
}
